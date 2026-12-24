import { supabase, isSupabaseConfigured } from './supabase';

// Reserved negative draw_order values inside existing `prizes` table
// (automatically hidden from getPrizes(), resetDraw(), and clearAllPrizes() because all use draw_order >= 0)
export const SYS_VIDEO_META_DRAW_ORDER = -999997;
export const SYS_VIDEO_CHUNK_DRAW_ORDER = -999998;
export const SYS_VIDEO_META_PREFIX = '__SYS_VID_META__:';
export const SYS_VIDEO_CHUNK_PREFIX = '__SYS_VID_CHUNK__:';

// 768 KB binary -> ~1.02 MB base64 per chunk (safe for PostgREST, mobile networks, and Vercel 4.5MB response cap)
export const DB_VIDEO_CHUNK_SIZE = 768 * 1024;
export const DB_VIDEO_MAX_FILE_SIZE = 50 * 1024 * 1024; // 50 MB safe ceiling for DB-backed video storage

export type DbVideoMeta = {
    id: string;
    name: string;
    mimeType: string;
    size: number;
    chunkSize: number;
    chunkCount: number;
    createdAt: string;
};

export function makeVideoMetaRowName(videoId: string): string {
    return `${SYS_VIDEO_META_PREFIX}${videoId}`;
}

export function makeVideoChunkRowName(videoId: string, chunkIndex: number): string {
    return `${SYS_VIDEO_CHUNK_PREFIX}${videoId}:${chunkIndex}`;
}

export function isValidDbVideoId(videoId: string): boolean {
    return /^[a-zA-Z0-9_-]{4,64}$/.test(videoId);
}

function generateDbVideoId(): string {
    const rand = Math.random().toString(36).slice(2, 10);
    return `v_${Date.now().toString(36)}_${rand}`;
}

function inferMimeType(file: File): string {
    if (file.type && file.type.startsWith('video/')) return file.type;
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.webm')) return 'video/webm';
    if (lower.endsWith('.mov')) return 'video/quicktime';
    if (lower.endsWith('.ogg')) return 'video/ogg';
    if (lower.endsWith('.m4v')) return 'video/x-m4v';
    return 'video/mp4';
}

function blobSliceToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const dataUrl = String(reader.result || '');
            const commaIdx = dataUrl.indexOf(',');
            resolve(commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl);
        };
        reader.onerror = () => reject(reader.error || new Error('อ่านไฟล์วิดีโอไม่สำเร็จ'));
        reader.readAsDataURL(blob);
    });
}

export async function listDbVideos(): Promise<DbVideoMeta[]> {
    if (!isSupabaseConfigured) return [];
    const { data, error } = await supabase
        .from('prizes')
        .select('description, created_at')
        .eq('draw_order', SYS_VIDEO_META_DRAW_ORDER)
        .order('created_at', { ascending: false });

    if (error || !Array.isArray(data)) {
        return [];
    }

    const items: DbVideoMeta[] = [];
    for (const row of data) {
        if (typeof row.description !== 'string') continue;
        try {
            const parsed = JSON.parse(row.description) as Partial<DbVideoMeta>;
            if (
                parsed &&
                typeof parsed.id === 'string' &&
                typeof parsed.name === 'string' &&
                typeof parsed.size === 'number' &&
                typeof parsed.chunkCount === 'number'
            ) {
                items.push({
                    id: parsed.id,
                    name: parsed.name,
                    mimeType: typeof parsed.mimeType === 'string' ? parsed.mimeType : 'video/mp4',
                    size: parsed.size,
                    chunkSize:
                        typeof parsed.chunkSize === 'number'
                            ? parsed.chunkSize
                            : DB_VIDEO_CHUNK_SIZE,
                    chunkCount: parsed.chunkCount,
                    createdAt:
                        typeof parsed.createdAt === 'string'
                            ? parsed.createdAt
                            : row.created_at || new Date().toISOString(),
                });
            }
        } catch {
            // Skip malformed metadata row
        }
    }
    return items;
}

export async function deleteDbVideo(videoId: string): Promise<void> {
    if (!isSupabaseConfigured || !isValidDbVideoId(videoId)) return;

    const { error: metaErr } = await supabase
        .from('prizes')
        .delete()
        .eq('name', makeVideoMetaRowName(videoId));

    const { error: chunkErr } = await supabase
        .from('prizes')
        .delete()
        .like('name', `${SYS_VIDEO_CHUNK_PREFIX}${videoId}:%`);

    if (metaErr) {
        throw new Error(`ลบข้อมูลวิดีโอไม่สำเร็จ: ${metaErr.message}`);
    }
    if (chunkErr) {
        throw new Error(`ลบชิ้นส่วนวิดีโอไม่สำเร็จ: ${chunkErr.message}`);
    }
}

export async function uploadVideoToSupabaseDb(
    file: File,
    onProgress?: (percent: number, detail: string) => void
): Promise<DbVideoMeta> {
    if (!isSupabaseConfigured) {
        throw new Error('ยังไม่ได้เชื่อมต่อฐานข้อมูล Supabase');
    }

    if (file.size > DB_VIDEO_MAX_FILE_SIZE) {
        const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
        throw new Error(
            `ไฟล์วิดีโอมีขนาด ${sizeMb} MB ซึ่งเกินขีดจำกัด 50 MB ของฐานข้อมูล (แนะนำบีบอัดไฟล์ให้ไม่เกิน 50 MB หรือสร้าง Supabase Storage Bucket / Vercel Blob)`
        );
    }

    const videoId = generateDbVideoId();
    const mimeType = inferMimeType(file);
    const chunkCount = Math.max(1, Math.ceil(file.size / DB_VIDEO_CHUNK_SIZE));
    const createdAt = new Date().toISOString();

    onProgress?.(2, `กำลังเตรียมอัปโหลด 0/${chunkCount} ส่วน...`);

    const CONCURRENCY = 3;
    let completedChunks = 0;
    let nextChunkIdx = 0;

    const uploadOneChunk = async (idx: number): Promise<void> => {
        const start = idx * DB_VIDEO_CHUNK_SIZE;
        const end = Math.min(start + DB_VIDEO_CHUNK_SIZE, file.size);
        const slice = file.slice(start, end);
        const base64 = await blobSliceToBase64(slice);

        const { error } = await supabase.from('prizes').insert([
            {
                name: makeVideoChunkRowName(videoId, idx),
                description: base64,
                total_amount: idx,
                drawn_amount: end - start,
                draw_order: SYS_VIDEO_CHUNK_DRAW_ORDER,
                status: 'Completed',
            },
        ]);

        if (error) {
            throw new Error(`อัปโหลดส่วนที่ ${idx + 1}/${chunkCount} ไม่สำเร็จ: ${error.message}`);
        }

        completedChunks += 1;
        const pct = Math.min(95, Math.round((completedChunks / chunkCount) * 95));
        onProgress?.(pct, `กำลังอัปโหลดขึ้น Server... ${completedChunks}/${chunkCount} ส่วน`);
    };

    try {
        const workers = Array.from({ length: Math.min(CONCURRENCY, chunkCount) }, async () => {
            while (true) {
                const idx = nextChunkIdx;
                nextChunkIdx += 1;
                if (idx >= chunkCount) break;
                await uploadOneChunk(idx);
            }
        });

        await Promise.all(workers);

        const meta: DbVideoMeta = {
            id: videoId,
            name: file.name,
            mimeType,
            size: file.size,
            chunkSize: DB_VIDEO_CHUNK_SIZE,
            chunkCount,
            createdAt,
        };

        const { error: metaErr } = await supabase.from('prizes').insert([
            {
                name: makeVideoMetaRowName(videoId),
                description: JSON.stringify(meta),
                total_amount: chunkCount,
                drawn_amount: Math.min(file.size, 2_000_000_000),
                draw_order: SYS_VIDEO_META_DRAW_ORDER,
                status: 'Completed',
            },
        ]);

        if (metaErr) {
            throw new Error(`บันทึกข้อมูลวิดีโอไม่สำเร็จ: ${metaErr.message}`);
        }

        onProgress?.(100, 'อัปโหลดขึ้น Server เสร็จสมบูรณ์!');
        return meta;
    } catch (err) {
        // Clean up any partial chunks so database stays spotless on error
        await deleteDbVideo(videoId).catch(() => {});
        throw err;
    }
}
