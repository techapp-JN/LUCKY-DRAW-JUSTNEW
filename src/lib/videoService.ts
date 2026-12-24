import { upload as uploadToVercelBlob } from '@vercel/blob/client';
import { supabase, isSupabaseConfigured } from './supabase';
import {
    deleteDbVideo,
    listDbVideos,
    uploadVideoToSupabaseDb,
} from './dbVideoStorage';

export const DEFAULT_VIDEO_URL = '/HNY.mp4';
export const DEFAULT_VIDEO_NAME = 'HNY.mp4 (ค่าเริ่มต้น)';

const STORAGE_BUCKET = 'backgrounds';
const IDB_NAME = 'luckydraw_media_db';
const IDB_VERSION = 1;
const IDB_STORE = 'videos';
const IDB_PREFIX = 'idb://';
const CLOUD_DB_URL_PREFIX = '/api/videos/cloud/';

export const SUPABASE_STORAGE_SETUP_SQL = `-- (ตัวเลือกเสริมสำหรับไฟล์ > 50MB) รันใน Supabase Dashboard > SQL Editor เพื่อเปิดใช้ Storage Bucket 'backgrounds'
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  version BIGINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

INSERT INTO storage.buckets (id, name, public)
VALUES ('backgrounds', 'backgrounds', true)
ON CONFLICT (id) DO UPDATE SET public = true;

DROP POLICY IF EXISTS "Public read backgrounds" ON storage.objects;
CREATE POLICY "Public read backgrounds"
ON storage.objects FOR SELECT
USING (bucket_id = 'backgrounds');

DROP POLICY IF EXISTS "Allow upload backgrounds" ON storage.objects;
CREATE POLICY "Allow upload backgrounds"
ON storage.objects FOR INSERT
WITH CHECK (bucket_id = 'backgrounds');

DROP POLICY IF EXISTS "Allow update backgrounds" ON storage.objects;
CREATE POLICY "Allow update backgrounds"
ON storage.objects FOR UPDATE
USING (bucket_id = 'backgrounds')
WITH CHECK (bucket_id = 'backgrounds');

DROP POLICY IF EXISTS "Allow delete backgrounds" ON storage.objects;
CREATE POLICY "Allow delete backgrounds"
ON storage.objects FOR DELETE
USING (bucket_id = 'backgrounds');`;

export type StoredVideoItem = {
    id: string;
    name: string;
    url: string;
    size: number;
    source: 'server' | 'cloud' | 'local';
    provider?: 'vercel-blob' | 'supabase' | 'supabase-db' | 'local-fs' | 'indexeddb';
    storagePath?: string;
    createdAt: string;
    fallbackReason?: string;
};

export type VideoStorageCapabilities = {
    hasVercelBlob: boolean;
    hasSupabaseBucket: boolean;
    hasSupabaseDbStorage: boolean;
    canLocalFsUpload: boolean;
    isVercelServerless: boolean;
    serverReady: boolean;
    supabaseError: string | null;
};

type IndexedDbVideoRecord = {
    id: string;
    name: string;
    size: number;
    type: string;
    blob: Blob;
    createdAt: string;
};

type ServerVideosApiResponse = {
    hasVercelBlob: boolean;
    canLocalFsUpload: boolean;
    isVercelServerless: boolean;
    videos: Array<{
        id: string;
        name: string;
        url: string;
        size: number;
        source: 'server' | 'cloud';
        storagePath: string;
        createdAt: string;
    }>;
};

function generateVideoId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return `vid_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function sanitizeFileName(name: string): string {
    const extMatch = name.match(/\.[a-zA-Z0-9]+$/);
    const ext = extMatch ? extMatch[0].toLowerCase() : '.mp4';
    const base = name
        .replace(/\.[a-zA-Z0-9]+$/, '')
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 48);
    return `${Date.now()}_${base || 'background'}${ext}`;
}

function openMediaDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') {
            reject(new Error('IndexedDB is not available in this environment'));
            return;
        }
        const request = indexedDB.open(IDB_NAME, IDB_VERSION);
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(IDB_STORE)) {
                db.createObjectStore(IDB_STORE, { keyPath: 'id' });
            }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('Failed to open media database'));
    });
}

async function saveLocalVideoRecord(record: IndexedDbVideoRecord): Promise<void> {
    const db = await openMediaDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(record);
        tx.oncomplete = () => {
            db.close();
            resolve();
        };
        tx.onerror = () => {
            db.close();
            reject(tx.error || new Error('Failed to save video locally'));
        };
    });
}

async function getLocalVideoRecord(id: string): Promise<IndexedDbVideoRecord | null> {
    const db = await openMediaDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(id);
        req.onsuccess = () => {
            db.close();
            resolve((req.result as IndexedDbVideoRecord | undefined) ?? null);
        };
        req.onerror = () => {
            db.close();
            reject(req.error || new Error('Failed to load local video'));
        };
    });
}

async function listLocalVideoRecords(): Promise<IndexedDbVideoRecord[]> {
    if (typeof indexedDB === 'undefined') return [];
    try {
        const db = await openMediaDb();
        return await new Promise((resolve, reject) => {
            const tx = db.transaction(IDB_STORE, 'readonly');
            const req = tx.objectStore(IDB_STORE).getAll();
            req.onsuccess = () => {
                db.close();
                resolve((req.result as IndexedDbVideoRecord[]) || []);
            };
            req.onerror = () => {
                db.close();
                reject(req.error || new Error('Failed to list local videos'));
            };
        });
    } catch {
        return [];
    }
}

async function deleteLocalVideoRecord(id: string): Promise<void> {
    const db = await openMediaDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(id);
        tx.oncomplete = () => {
            db.close();
            resolve();
        };
        tx.onerror = () => {
            db.close();
            reject(tx.error || new Error('Failed to delete local video'));
        };
    });
}

async function fetchServerVideosApi(): Promise<ServerVideosApiResponse | null> {
    if (typeof window === 'undefined') return null;
    try {
        const res = await fetch('/api/videos', { cache: 'no-store' });
        if (!res.ok) return null;
        return (await res.json()) as ServerVideosApiResponse;
    } catch {
        return null;
    }
}

export function formatFileSize(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    let size = bytes;
    let idx = 0;
    while (size >= 1024 && idx < units.length - 1) {
        size /= 1024;
        idx += 1;
    }
    return `${size.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export const videoService = {
    getCapabilities: async (): Promise<VideoStorageCapabilities> => {
        const serverMeta = await fetchServerVideosApi();
        const hasVercelBlob = Boolean(serverMeta?.hasVercelBlob);
        const canLocalFsUpload = Boolean(serverMeta?.canLocalFsUpload);
        const isVercelServerless = Boolean(serverMeta?.isVercelServerless);
        const hasSupabaseDbStorage = isSupabaseConfigured;

        let hasSupabaseBucket = false;
        let supabaseError: string | null = null;

        if (isSupabaseConfigured) {
            try {
                const { error } = await supabase.storage
                    .from(STORAGE_BUCKET)
                    .list('', { limit: 1 });
                if (!error) {
                    hasSupabaseBucket = true;
                } else {
                    supabaseError = error.message;
                }
            } catch (err) {
                supabaseError =
                    err instanceof Error ? err.message : 'ตรวจสอบ Supabase Storage ไม่สำเร็จ';
            }
        }

        return {
            hasVercelBlob,
            hasSupabaseBucket,
            hasSupabaseDbStorage,
            canLocalFsUpload,
            isVercelServerless,
            serverReady:
                hasVercelBlob || hasSupabaseBucket || hasSupabaseDbStorage || canLocalFsUpload,
            supabaseError,
        };
    },

    listVideos: async (): Promise<StoredVideoItem[]> => {
        const items: StoredVideoItem[] = [];
        const seenUrls = new Set<string>();

        // 1. Server API videos (Vercel Blob CDN and/or Local/Self-hosted Server disk)
        const serverMeta = await fetchServerVideosApi();
        if (serverMeta && Array.isArray(serverMeta.videos)) {
            for (const v of serverMeta.videos) {
                if (seenUrls.has(v.url)) continue;
                seenUrls.add(v.url);
                items.push({
                    id: v.id,
                    name: v.name,
                    url: v.url,
                    size: v.size,
                    source: v.source,
                    provider: v.source === 'cloud' ? 'vercel-blob' : 'local-fs',
                    storagePath: v.storagePath,
                    createdAt: v.createdAt,
                });
            }
        }

        // 2. Cloud videos from Supabase Storage (`backgrounds` bucket)
        if (isSupabaseConfigured) {
            try {
                const { data, error } = await supabase.storage
                    .from(STORAGE_BUCKET)
                    .list('', { limit: 50, sortBy: { column: 'created_at', order: 'desc' } });

                if (!error && Array.isArray(data)) {
                    for (const file of data) {
                        if (!file.name || file.name === '.emptyFolderPlaceholder') continue;
                        const { data: pub } = supabase.storage
                            .from(STORAGE_BUCKET)
                            .getPublicUrl(file.name);
                        if (seenUrls.has(pub.publicUrl)) continue;
                        seenUrls.add(pub.publicUrl);
                        const metaSize =
                            file.metadata && typeof file.metadata.size === 'number'
                                ? file.metadata.size
                                : 0;
                        items.push({
                            id: `cloud_${file.name}`,
                            name: file.name.replace(/^\d+_/, ''),
                            url: pub.publicUrl,
                            size: metaSize,
                            source: 'cloud',
                            provider: 'supabase',
                            storagePath: file.name,
                            createdAt: file.created_at || new Date().toISOString(),
                        });
                    }
                }
            } catch {
                // Ignore if storage bucket is not configured
            }

            // 3. Zero-setup Cloud Server videos stored chunked in Supabase DB (`/api/videos/cloud/[id]`)
            try {
                const dbVideos = await listDbVideos();
                for (const v of dbVideos) {
                    const url = `${CLOUD_DB_URL_PREFIX}${encodeURIComponent(v.id)}`;
                    if (seenUrls.has(url)) continue;
                    seenUrls.add(url);
                    items.push({
                        id: `dbvid_${v.id}`,
                        name: v.name,
                        url,
                        size: v.size,
                        source: 'cloud',
                        provider: 'supabase-db',
                        storagePath: v.id,
                        createdAt: v.createdAt,
                    });
                }
            } catch {
                // Ignore DB video list error
            }
        }

        // 4. Local browser IndexedDB videos (offline fallback only)
        const localRecords = await listLocalVideoRecords();
        for (const rec of localRecords) {
            items.push({
                id: rec.id,
                name: rec.name,
                url: `${IDB_PREFIX}${rec.id}`,
                size: rec.size,
                source: 'local',
                provider: 'indexeddb',
                createdAt: rec.createdAt,
            });
        }

        return items.sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
    },

    uploadVideo: async (
        file: File,
        onProgress?: (percent: number, detail: string) => void
    ): Promise<StoredVideoItem> => {
        const isVideo =
            file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogg)$/i.test(file.name);
        if (!isVideo) {
            throw new Error('กรุณาเลือกไฟล์วิดีโอ (.mp4, .webm, .mov)');
        }

        const createdAt = new Date().toISOString();
        const serverMeta = await fetchServerVideosApi();
        let lastServerError: string | undefined;

        // Priority 1: Vercel Blob CDN (client-direct upload, up to 500MB, global CDN)
        if (serverMeta?.hasVercelBlob) {
            try {
                onProgress?.(10, 'กำลังอัปโหลดขึ้น Vercel Blob CDN...');
                const storagePath = `backgrounds/${sanitizeFileName(file.name)}`;
                const blob = await uploadToVercelBlob(storagePath, file, {
                    access: 'public',
                    handleUploadUrl: '/api/videos',
                    multipart: file.size > 10 * 1024 * 1024,
                });
                onProgress?.(100, 'อัปโหลดเสร็จสมบูรณ์!');
                return {
                    id: `blob_${blob.pathname}`,
                    name: file.name,
                    url: blob.url,
                    size: file.size,
                    source: 'cloud',
                    provider: 'vercel-blob',
                    storagePath: blob.url,
                    createdAt,
                };
            } catch (err) {
                lastServerError =
                    err instanceof Error ? err.message : 'Vercel Blob upload failed';
                console.warn('Vercel Blob upload failed, trying next backend:', err);
            }
        }

        // Priority 2: Supabase Storage (`backgrounds` public bucket — direct upload)
        if (isSupabaseConfigured) {
            try {
                onProgress?.(10, 'กำลังอัปโหลดขึ้น Supabase Cloud Storage...');
                const storagePath = sanitizeFileName(file.name);
                const { error } = await supabase.storage
                    .from(STORAGE_BUCKET)
                    .upload(storagePath, file, {
                        cacheControl: '3600',
                        upsert: false,
                        contentType: file.type || 'video/mp4',
                    });

                if (!error) {
                    const { data: pub } = supabase.storage
                        .from(STORAGE_BUCKET)
                        .getPublicUrl(storagePath);
                    onProgress?.(100, 'อัปโหลดขึ้น Cloud Storage เสร็จสมบูรณ์!');
                    return {
                        id: `cloud_${storagePath}`,
                        name: file.name,
                        url: pub.publicUrl,
                        size: file.size,
                        source: 'cloud',
                        provider: 'supabase',
                        storagePath,
                        createdAt,
                    };
                }
                lastServerError = error.message;
                console.warn('Supabase Storage bucket unavailable, using Server DB Storage:', error.message);
            } catch (err) {
                lastServerError =
                    err instanceof Error ? err.message : 'Supabase Storage error';
            }
        }

        // Priority 3: Local / Self-hosted Server Disk (`public/uploads/videos/` via `/api/videos`)
        if (serverMeta?.canLocalFsUpload) {
            try {
                onProgress?.(20, 'กำลังบันทึกลง Server Disk...');
                const formData = new FormData();
                formData.append('file', file);
                const res = await fetch('/api/videos', {
                    method: 'POST',
                    body: formData,
                });
                const payload = (await res.json()) as {
                    video?: {
                        id: string;
                        name: string;
                        url: string;
                        size: number;
                        storagePath: string;
                        createdAt: string;
                    };
                    error?: string;
                };
                if (res.ok && payload.video) {
                    onProgress?.(100, 'บันทึกบน Server เสร็จสมบูรณ์!');
                    return {
                        id: payload.video.id,
                        name: payload.video.name,
                        url: payload.video.url,
                        size: payload.video.size,
                        source: 'server',
                        provider: 'local-fs',
                        storagePath: payload.video.storagePath,
                        createdAt: payload.video.createdAt,
                    };
                }
                lastServerError = payload.error || lastServerError;
            } catch (err) {
                lastServerError =
                    err instanceof Error ? err.message : lastServerError;
            }
        }

        // Priority 4: Zero-setup Cloud Server Storage via chunked Supabase DB (`/api/videos/cloud/[id]`)
        // Works immediately on Vercel with existing Supabase DB credentials — ZERO manual SQL needed!
        if (isSupabaseConfigured) {
            const dbMeta = await uploadVideoToSupabaseDb(file, onProgress);
            return {
                id: `dbvid_${dbMeta.id}`,
                name: dbMeta.name,
                url: `${CLOUD_DB_URL_PREFIX}${encodeURIComponent(dbMeta.id)}`,
                size: dbMeta.size,
                source: 'cloud',
                provider: 'supabase-db',
                storagePath: dbMeta.id,
                createdAt: dbMeta.createdAt,
            };
        }

        // Priority 5: Offline-only IndexedDB fallback (when neither server nor Supabase is configured)
        const id = generateVideoId();
        await saveLocalVideoRecord({
            id,
            name: file.name,
            size: file.size,
            type: file.type || 'video/mp4',
            blob: file,
            createdAt,
        });

        return {
            id,
            name: file.name,
            url: `${IDB_PREFIX}${id}`,
            size: file.size,
            source: 'local',
            provider: 'indexeddb',
            createdAt,
            fallbackReason: lastServerError,
        };
    },

    deleteVideo: async (item: StoredVideoItem): Promise<void> => {
        if (
            item.provider === 'supabase-db' ||
            item.id.startsWith('dbvid_') ||
            item.url.startsWith(CLOUD_DB_URL_PREFIX)
        ) {
            const dbId =
                item.storagePath ||
                decodeURIComponent(item.url.slice(CLOUD_DB_URL_PREFIX.length));
            await deleteDbVideo(dbId);
            return;
        }

        if (item.provider === 'vercel-blob' || item.id.startsWith('blob_')) {
            const res = await fetch(
                `/api/videos?blobUrl=${encodeURIComponent(item.storagePath || item.url)}`,
                { method: 'DELETE' }
            );
            if (!res.ok) {
                const data = (await res.json().catch(() => ({}))) as { error?: string };
                throw new Error(data.error || 'ลบวิดีโอบน Vercel Blob ไม่สำเร็จ');
            }
            return;
        }

        if (item.source === 'server' || item.provider === 'local-fs') {
            const filename = item.storagePath || item.url.split('/').pop() || '';
            const res = await fetch(
                `/api/videos?filename=${encodeURIComponent(decodeURIComponent(filename))}`,
                { method: 'DELETE' }
            );
            if (!res.ok) {
                const data = (await res.json().catch(() => ({}))) as { error?: string };
                throw new Error(data.error || 'ลบวิดีโอบนเซิร์ฟเวอร์ไม่สำเร็จ');
            }
            return;
        }

        if (item.source === 'cloud' && item.storagePath) {
            const { error } = await supabase.storage
                .from(STORAGE_BUCKET)
                .remove([item.storagePath]);
            if (error) {
                throw new Error(`ลบวิดีโอบน Cloud ไม่สำเร็จ: ${error.message}`);
            }
            return;
        }

        const localId = item.url.startsWith(IDB_PREFIX)
            ? item.url.slice(IDB_PREFIX.length)
            : item.id;
        await deleteLocalVideoRecord(localId);
    },

    resolvePlayableUrl: async (
        url: string | null
    ): Promise<{ playableUrl: string | null; isObjectUrl: boolean; missingLocal?: boolean }> => {
        if (url === null) {
            return { playableUrl: null, isObjectUrl: false };
        }
        if (url.startsWith(IDB_PREFIX)) {
            const id = url.slice(IDB_PREFIX.length);
            try {
                const record = await getLocalVideoRecord(id);
                if (record && record.blob) {
                    return {
                        playableUrl: URL.createObjectURL(record.blob),
                        isObjectUrl: true,
                    };
                }
            } catch (err) {
                console.warn('Failed to resolve local IndexedDB video:', err);
            }
            // Fallback to default video if local blob doesn't exist on this device
            return {
                playableUrl: DEFAULT_VIDEO_URL,
                isObjectUrl: false,
                missingLocal: true,
            };
        }
        return { playableUrl: url, isObjectUrl: false };
    },
};
