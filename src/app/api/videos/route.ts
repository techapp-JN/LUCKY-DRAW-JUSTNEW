import { NextResponse } from 'next/server';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { del, list } from '@vercel/blob';
import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UPLOAD_DIR = path.join(process.cwd(), 'public', 'uploads', 'videos');
const BLOB_PREFIX = 'backgrounds/';
const SAFE_FILENAME_RE = /^[a-zA-Z0-9._-]+$/;
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|ogg)$/i;

function isVercelBlobConfigured(): boolean {
    return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

function isVercelServerless(): boolean {
    return process.env.VERCEL === '1';
}

function sanitizeStoredFilename(originalName: string): string {
    const extMatch = originalName.match(VIDEO_EXT_RE);
    const ext = extMatch ? extMatch[0].toLowerCase() : '.mp4';
    const base = originalName
        .replace(/\.[a-zA-Z0-9]+$/, '')
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 48);
    return `${Date.now()}_${base || 'background'}${ext}`;
}

async function listLocalServerVideos() {
    try {
        await fs.mkdir(UPLOAD_DIR, { recursive: true });
        const entries = await fs.readdir(UPLOAD_DIR, { withFileTypes: true });
        const items = [];
        for (const entry of entries) {
            if (!entry.isFile()) continue;
            if (!SAFE_FILENAME_RE.test(entry.name) || !VIDEO_EXT_RE.test(entry.name)) continue;
            const fullPath = path.join(UPLOAD_DIR, entry.name);
            const stat = await fs.stat(fullPath);
            items.push({
                id: `srv_${entry.name}`,
                name: entry.name.replace(/^\d+_/, ''),
                url: `/api/videos/${encodeURIComponent(entry.name)}`,
                size: stat.size,
                source: 'server' as const,
                storagePath: entry.name,
                createdAt: stat.birthtime.toISOString(),
            });
        }
        return items;
    } catch {
        return [];
    }
}

export async function GET() {
    const hasVercelBlob = isVercelBlobConfigured();
    const vercelServerless = isVercelServerless();
    const canLocalFsUpload = !vercelServerless;

    const videos: Array<{
        id: string;
        name: string;
        url: string;
        size: number;
        source: 'server' | 'cloud';
        storagePath: string;
        createdAt: string;
    }> = [];

    if (hasVercelBlob) {
        try {
            const { blobs } = await list({ prefix: BLOB_PREFIX, limit: 100 });
            for (const blob of blobs) {
                const rawName = blob.pathname.startsWith(BLOB_PREFIX)
                    ? blob.pathname.slice(BLOB_PREFIX.length)
                    : blob.pathname;
                if (!rawName || !VIDEO_EXT_RE.test(rawName)) continue;
                videos.push({
                    id: `blob_${blob.pathname}`,
                    name: rawName.replace(/^\d+_/, ''),
                    url: blob.url,
                    size: blob.size,
                    source: 'cloud',
                    storagePath: blob.url,
                    createdAt: blob.uploadedAt.toISOString(),
                });
            }
        } catch (err) {
            console.warn('Vercel Blob list error:', err);
        }
    }

    if (canLocalFsUpload) {
        const localVideos = await listLocalServerVideos();
        videos.push(...localVideos);
    }

    videos.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    return NextResponse.json({
        hasVercelBlob,
        canLocalFsUpload,
        isVercelServerless: vercelServerless,
        videos,
    });
}

export async function POST(request: Request) {
    const contentType = request.headers.get('content-type') || '';

    // 1. Vercel Blob client-direct token exchange (supports huge 500MB+ videos without Serverless 4.5MB limit)
    if (contentType.includes('application/json')) {
        if (!isVercelBlobConfigured()) {
            return NextResponse.json(
                { error: 'Vercel Blob is not configured on this server.' },
                { status: 400 }
            );
        }
        try {
            const body = (await request.json()) as HandleUploadBody;
            const jsonResponse = await handleUpload({
                body,
                request,
                onBeforeGenerateToken: async (pathname) => {
                    if (!pathname.startsWith(BLOB_PREFIX) || !VIDEO_EXT_RE.test(pathname)) {
                        throw new Error('อนุญาตเฉพาะไฟล์วิดีโอ (.mp4, .webm, .mov, .m4v, .ogg)');
                    }
                    return {
                        allowedContentTypes: [
                            'video/mp4',
                            'video/webm',
                            'video/quicktime',
                            'video/ogg',
                            'video/x-m4v',
                        ],
                        maximumSizeInBytes: 500 * 1024 * 1024, // 500 MB
                        addRandomSuffix: false,
                    };
                },
                onUploadCompleted: async () => {
                    // No additional webhook processing needed
                },
            });
            return NextResponse.json(jsonResponse);
        } catch (error) {
            const msg = error instanceof Error ? error.message : 'Blob upload token error';
            return NextResponse.json({ error: msg }, { status: 400 });
        }
    }

    // 2. Direct multipart upload onto self-hosted / local server disk (public/uploads/videos/)
    if (isVercelServerless()) {
        return NextResponse.json(
            {
                error: 'Vercel Serverless ไม่รองรับการเขียนไฟล์ลงดิสก์โดยตรง กรุณาใช้ Supabase Storage หรือ Vercel Blob',
            },
            { status: 400 }
        );
    }

    try {
        const formData = await request.formData();
        const fileEntry = formData.get('file');
        if (!fileEntry || !(fileEntry instanceof File)) {
            return NextResponse.json({ error: 'ไม่พบไฟล์วิดีโอที่อัปโหลด' }, { status: 400 });
        }

        const isVideo =
            fileEntry.type.startsWith('video/') || VIDEO_EXT_RE.test(fileEntry.name);
        if (!isVideo) {
            return NextResponse.json(
                { error: 'กรุณาเลือกไฟล์วิดีโอ (.mp4, .webm, .mov)' },
                { status: 400 }
            );
        }

        const storedFilename = sanitizeStoredFilename(fileEntry.name);
        await fs.mkdir(UPLOAD_DIR, { recursive: true });
        const targetPath = path.join(UPLOAD_DIR, storedFilename);

        const arrayBuffer = await fileEntry.arrayBuffer();
        await fs.writeFile(targetPath, Buffer.from(arrayBuffer));

        const createdAt = new Date().toISOString();
        return NextResponse.json({
            video: {
                id: `srv_${storedFilename}`,
                name: fileEntry.name,
                url: `/api/videos/${encodeURIComponent(storedFilename)}`,
                size: fileEntry.size,
                source: 'server',
                storagePath: storedFilename,
                createdAt,
            },
        });
    } catch (error) {
        const msg = error instanceof Error ? error.message : 'บันทึกวิดีโอบนเซิร์ฟเวอร์ไม่สำเร็จ';
        return NextResponse.json({ error: msg }, { status: 500 });
    }
}

export async function DELETE(request: Request) {
    const { searchParams } = new URL(request.url);
    const blobUrl = searchParams.get('blobUrl');
    const filename = searchParams.get('filename');

    if (blobUrl) {
        if (!isVercelBlobConfigured()) {
            return NextResponse.json({ error: 'Vercel Blob is not configured' }, { status: 400 });
        }
        try {
            await del(blobUrl);
            return NextResponse.json({ ok: true });
        } catch (error) {
            const msg = error instanceof Error ? error.message : 'ลบวิดีโอบน Vercel Blob ไม่สำเร็จ';
            return NextResponse.json({ error: msg }, { status: 500 });
        }
    }

    if (filename) {
        if (isVercelServerless()) {
            return NextResponse.json({ error: 'Local filesystem delete unavailable on Vercel' }, { status: 400 });
        }
        const safeName = path.basename(filename);
        if (!SAFE_FILENAME_RE.test(safeName) || safeName !== filename) {
            return NextResponse.json({ error: 'ชื่อไฟล์ไม่ถูกต้อง' }, { status: 400 });
        }
        try {
            const targetPath = path.join(UPLOAD_DIR, safeName);
            await fs.unlink(targetPath);
            return NextResponse.json({ ok: true });
        } catch (error) {
            const msg = error instanceof Error ? error.message : 'ลบไฟล์วิดีโอบนเซิร์ฟเวอร์ไม่สำเร็จ';
            return NextResponse.json({ error: msg }, { status: 500 });
        }
    }

    return NextResponse.json({ error: 'กรุณาระบุไฟล์ที่ต้องการลบ' }, { status: 400 });
}
