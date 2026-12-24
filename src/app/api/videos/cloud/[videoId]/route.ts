import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import {
    DB_VIDEO_CHUNK_SIZE,
    isValidDbVideoId,
    makeVideoChunkRowName,
    makeVideoMetaRowName,
    type DbVideoMeta,
} from '@/lib/dbVideoStorage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Cap each 206 Partial Content response to ~1.5 MB (2 chunks) so responses are fast
// and always stay safely below Vercel's 4.5 MB serverless response payload limit.
const MAX_RANGE_CHUNK_SPAN = 2;

const metaCache = new Map<string, DbVideoMeta>();

async function loadVideoMeta(videoId: string): Promise<DbVideoMeta | null> {
    if (!isSupabaseConfigured || !isValidDbVideoId(videoId)) return null;
    const cached = metaCache.get(videoId);
    if (cached) return cached;

    const { data, error } = await supabase
        .from('prizes')
        .select('description')
        .eq('name', makeVideoMetaRowName(videoId))
        .maybeSingle();

    if (error || !data || typeof data.description !== 'string') {
        return null;
    }

    try {
        const parsed = JSON.parse(data.description) as Partial<DbVideoMeta>;
        if (
            !parsed ||
            typeof parsed.id !== 'string' ||
            typeof parsed.size !== 'number' ||
            typeof parsed.chunkCount !== 'number'
        ) {
            return null;
        }
        const meta: DbVideoMeta = {
            id: parsed.id,
            name: typeof parsed.name === 'string' ? parsed.name : 'background.mp4',
            mimeType: typeof parsed.mimeType === 'string' ? parsed.mimeType : 'video/mp4',
            size: parsed.size,
            chunkSize:
                typeof parsed.chunkSize === 'number' && parsed.chunkSize > 0
                    ? parsed.chunkSize
                    : DB_VIDEO_CHUNK_SIZE,
            chunkCount: parsed.chunkCount,
            createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : '',
        };
        metaCache.set(videoId, meta);
        return meta;
    } catch {
        return null;
    }
}

async function fetchChunks(videoId: string, indices: number[]): Promise<Map<number, Buffer>> {
    const names = indices.map((idx) => makeVideoChunkRowName(videoId, idx));
    const { data, error } = await supabase
        .from('prizes')
        .select('name, description')
        .in('name', names);

    if (error || !Array.isArray(data)) {
        throw new Error(error?.message || 'โหลดข้อมูลวิดีโอจากฐานข้อมูลไม่สำเร็จ');
    }

    const prefix = `__SYS_VID_CHUNK__:${videoId}:`;
    const map = new Map<number, Buffer>();
    for (const row of data) {
        if (typeof row.name !== 'string' || typeof row.description !== 'string') continue;
        if (!row.name.startsWith(prefix)) continue;
        const idx = parseInt(row.name.slice(prefix.length), 10);
        if (Number.isFinite(idx)) {
            map.set(idx, Buffer.from(row.description, 'base64'));
        }
    }
    return map;
}

export async function HEAD(
    _request: Request,
    { params }: { params: Promise<{ videoId: string }> }
) {
    const { videoId } = await params;
    const meta = await loadVideoMeta(videoId);
    if (!meta) {
        return new Response('Not Found', { status: 404 });
    }
    return new Response(null, {
        status: 200,
        headers: {
            'Content-Type': meta.mimeType,
            'Content-Length': String(meta.size),
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'public, max-age=31536000, immutable',
            ETag: `"${meta.id}"`,
        },
    });
}

export async function GET(
    request: Request,
    { params }: { params: Promise<{ videoId: string }> }
) {
    const { videoId } = await params;
    const meta = await loadVideoMeta(videoId);
    if (!meta) {
        return new Response('Not Found', { status: 404 });
    }

    const totalSize = meta.size;
    const chunkSize = meta.chunkSize;
    const rangeHeader = request.headers.get('range');

    if (rangeHeader) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (!match) {
            return new Response('Invalid Range', {
                status: 416,
                headers: { 'Content-Range': `bytes */${totalSize}` },
            });
        }

        const maxResponseBytes = chunkSize * MAX_RANGE_CHUNK_SPAN;
        let start = 0;
        let end = totalSize - 1;

        if (match[1] === '' && match[2] !== '') {
            // Suffix byte range: bytes=-500
            const suffix = parseInt(match[2], 10);
            start = Math.max(0, totalSize - suffix);
            end = totalSize - 1;
        } else {
            start = match[1] ? parseInt(match[1], 10) : 0;
            const requestedEnd = match[2]
                ? Math.min(parseInt(match[2], 10), totalSize - 1)
                : totalSize - 1;
            end = Math.min(requestedEnd, start + maxResponseBytes - 1, totalSize - 1);
        }

        if (
            Number.isNaN(start) ||
            Number.isNaN(end) ||
            start < 0 ||
            start > end ||
            start >= totalSize
        ) {
            return new Response('Range Not Satisfiable', {
                status: 416,
                headers: { 'Content-Range': `bytes */${totalSize}` },
            });
        }

        const firstChunk = Math.floor(start / chunkSize);
        const lastChunk = Math.floor(end / chunkSize);
        const neededIndices: number[] = [];
        for (let idx = firstChunk; idx <= lastChunk; idx++) {
            neededIndices.push(idx);
        }

        try {
            const chunkMap = await fetchChunks(videoId, neededIndices);
            const slices: Buffer[] = [];
            for (const idx of neededIndices) {
                const buf = chunkMap.get(idx);
                if (!buf) {
                    return new Response('Video chunk missing', { status: 404 });
                }
                const chunkStartByte = idx * chunkSize;
                const sliceFrom = Math.max(0, start - chunkStartByte);
                const sliceTo = Math.min(buf.length, end - chunkStartByte + 1);
                slices.push(buf.subarray(sliceFrom, sliceTo));
            }

            const body = Buffer.concat(slices);
            const actualEnd = start + body.length - 1;

            return new Response(body, {
                status: 206,
                headers: {
                    'Content-Type': meta.mimeType,
                    'Content-Range': `bytes ${start}-${actualEnd}/${totalSize}`,
                    'Accept-Ranges': 'bytes',
                    'Content-Length': String(body.length),
                    'Cache-Control': 'public, max-age=31536000, immutable',
                    ETag: `"${meta.id}"`,
                },
            });
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'Streaming failed';
            return new Response(msg, { status: 500 });
        }
    }

    // Full streaming response for non-Range clients
    let currentIdx = 0;
    const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
            if (currentIdx >= meta.chunkCount) {
                controller.close();
                return;
            }
            try {
                const chunkMap = await fetchChunks(videoId, [currentIdx]);
                const buf = chunkMap.get(currentIdx);
                if (!buf) {
                    controller.error(new Error(`Missing chunk ${currentIdx}`));
                    return;
                }
                controller.enqueue(new Uint8Array(buf));
                currentIdx += 1;
            } catch (err) {
                controller.error(err);
            }
        },
    });

    return new Response(stream, {
        status: 200,
        headers: {
            'Content-Type': meta.mimeType,
            'Content-Length': String(totalSize),
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'public, max-age=31536000, immutable',
            ETag: `"${meta.id}"`,
        },
    });
}
