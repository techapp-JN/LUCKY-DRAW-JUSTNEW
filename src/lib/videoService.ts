import { supabase, isSupabaseConfigured } from './supabase';

export const DEFAULT_VIDEO_URL = '/HNY.mp4';
export const DEFAULT_VIDEO_NAME = 'HNY.mp4 (ค่าเริ่มต้น)';

const STORAGE_BUCKET = 'backgrounds';
const IDB_NAME = 'luckydraw_media_db';
const IDB_VERSION = 1;
const IDB_STORE = 'videos';
const IDB_PREFIX = 'idb://';

export type StoredVideoItem = {
    id: string;
    name: string;
    url: string;
    size: number;
    source: 'cloud' | 'local';
    storagePath?: string;
    createdAt: string;
};

type IndexedDbVideoRecord = {
    id: string;
    name: string;
    size: number;
    type: string;
    blob: Blob;
    createdAt: string;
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
    listVideos: async (): Promise<StoredVideoItem[]> => {
        const items: StoredVideoItem[] = [];

        // 1. Cloud videos from Supabase Storage (if configured and bucket exists)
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
                            storagePath: file.name,
                            createdAt: file.created_at || new Date().toISOString(),
                        });
                    }
                }
            } catch {
                // Ignore if storage bucket is not configured
            }
        }

        // 2. Local browser IndexedDB videos (works on any machine without size quota issues)
        const localRecords = await listLocalVideoRecords();
        for (const rec of localRecords) {
            items.push({
                id: rec.id,
                name: rec.name,
                url: `${IDB_PREFIX}${rec.id}`,
                size: rec.size,
                source: 'local',
                createdAt: rec.createdAt,
            });
        }

        return items.sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
    },

    uploadVideo: async (file: File): Promise<StoredVideoItem> => {
        const isVideo =
            file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogg)$/i.test(file.name);
        if (!isVideo) {
            throw new Error('กรุณาเลือกไฟล์วิดีโอ (.mp4, .webm, .mov)');
        }

        const createdAt = new Date().toISOString();

        // Try Supabase Storage first for cross-device sync
        if (isSupabaseConfigured) {
            try {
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

                    return {
                        id: `cloud_${storagePath}`,
                        name: file.name,
                        url: pub.publicUrl,
                        size: file.size,
                        source: 'cloud',
                        storagePath,
                        createdAt,
                    };
                }
                console.warn(
                    'Supabase Storage upload unavailable, falling back to IndexedDB:',
                    error.message
                );
            } catch (err) {
                console.warn('Supabase Storage upload error, falling back to IndexedDB:', err);
            }
        }

        // Seamless IndexedDB fallback (supports large 50MB+ videos & multi-tab sync)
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
            createdAt,
        };
    },

    deleteVideo: async (item: StoredVideoItem): Promise<void> => {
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
