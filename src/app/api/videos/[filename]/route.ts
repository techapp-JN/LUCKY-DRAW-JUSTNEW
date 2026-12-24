import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UPLOAD_DIR = path.join(process.cwd(), 'public', 'uploads', 'videos');
const SAFE_FILENAME_RE = /^[a-zA-Z0-9._-]+$/;

function getVideoMimeType(filename: string): string {
    const ext = path.extname(filename).toLowerCase();
    switch (ext) {
        case '.webm':
            return 'video/webm';
        case '.mov':
            return 'video/quicktime';
        case '.ogg':
            return 'video/ogg';
        case '.m4v':
            return 'video/x-m4v';
        default:
            return 'video/mp4';
    }
}

async function resolveSafeVideoFile(rawFilename: string) {
    const decoded = decodeURIComponent(rawFilename);
    const safeName = path.basename(decoded);
    if (!SAFE_FILENAME_RE.test(safeName) || safeName !== decoded) {
        return null;
    }
    const filePath = path.join(UPLOAD_DIR, safeName);
    try {
        const stat = await fs.stat(filePath);
        if (!stat.isFile()) return null;
        return { filePath, safeName, size: stat.size };
    } catch {
        return null;
    }
}

export async function HEAD(
    _request: Request,
    { params }: { params: Promise<{ filename: string }> }
) {
    const { filename } = await params;
    const file = await resolveSafeVideoFile(filename);
    if (!file) {
        return new Response('Not Found', { status: 404 });
    }
    return new Response(null, {
        status: 200,
        headers: {
            'Content-Type': getVideoMimeType(file.safeName),
            'Content-Length': String(file.size),
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'public, max-age=31536000, immutable',
        },
    });
}

export async function GET(
    request: Request,
    { params }: { params: Promise<{ filename: string }> }
) {
    const { filename } = await params;
    const file = await resolveSafeVideoFile(filename);
    if (!file) {
        return new Response('Not Found', { status: 404 });
    }

    const mimeType = getVideoMimeType(file.safeName);
    const rangeHeader = request.headers.get('range');

    if (rangeHeader) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (!match) {
            return new Response('Invalid Range', {
                status: 416,
                headers: { 'Content-Range': `bytes */${file.size}` },
            });
        }

        const start = match[1] ? parseInt(match[1], 10) : 0;
        const end = match[2] ? Math.min(parseInt(match[2], 10), file.size - 1) : file.size - 1;

        if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= file.size) {
            return new Response('Range Not Satisfiable', {
                status: 416,
                headers: { 'Content-Range': `bytes */${file.size}` },
            });
        }

        const chunkSize = end - start + 1;
        const nodeStream = createReadStream(/*turbopackIgnore: true*/ file.filePath, {
            start,
            end,
        });
        const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;

        return new Response(webStream, {
            status: 206,
            headers: {
                'Content-Type': mimeType,
                'Content-Range': `bytes ${start}-${end}/${file.size}`,
                'Accept-Ranges': 'bytes',
                'Content-Length': String(chunkSize),
                'Cache-Control': 'public, max-age=31536000, immutable',
            },
        });
    }

    const nodeStream = createReadStream(/*turbopackIgnore: true*/ file.filePath);
    const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;

    return new Response(webStream, {
        status: 200,
        headers: {
            'Content-Type': mimeType,
            'Content-Length': String(file.size),
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'public, max-age=31536000, immutable',
        },
    });
}
