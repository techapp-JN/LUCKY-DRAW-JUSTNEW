import { supabase, isSupabaseConfigured } from './supabase';
import { normalizeSlaConfig, type SlaConfig } from './slaEngine';

// Fixed UUIDs for zero-SQL fallback storage inside existing `prizes` table
// (used seamlessly if `app_settings` table migration 000003 hasn't been executed yet).
export const SYS_PRIZE_DRAW_ORDER = -999999;
const SYS_PRIZE_ID_PREFIX = '00000000-0000-4000-8000-0000000000';
const SYS_SLA_PRIZE_ID = '00000000-0000-4000-8000-000000000001';
const SYS_VIDEO_PRIZE_ID = '00000000-0000-4000-8000-000000000002';

const SETTINGS_KEYS = {
    SLA: 'sla_config_v1',
    ACTIVE_VIDEO: 'active_background_video_v1',
} as const;

export function isSystemConfigPrizeRow(row: {
    id?: string | null;
    draw_order?: number | null;
}): boolean {
    if (typeof row.draw_order === 'number' && row.draw_order < 0) return true;
    if (typeof row.id === 'string' && row.id.startsWith(SYS_PRIZE_ID_PREFIX)) return true;
    return false;
}

export type RemoteSlaEnvelope = {
    version: number;
    updatedAt: string;
    updatedBy: string;
    config: SlaConfig;
};

export type RemoteActiveVideoEnvelope = {
    version: number;
    updatedAt: string;
    url: string | null;
    name: string | null;
};

let appSettingsState: 'unknown' | 'available' | 'missing' = 'unknown';

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
    if (!error) return false;
    const code = error.code || '';
    const msg = (error.message || '').toLowerCase();
    return (
        code === '42P01' ||
        code === 'PGRST205' ||
        msg.includes('could not find the table') ||
        (msg.includes('relation') && msg.includes('app_settings') && msg.includes('does not exist'))
    );
}

async function readSettingJson<T>(
    key: string,
    fallbackPrizeId: string
): Promise<T | null> {
    if (!isSupabaseConfigured) return null;

    // 1. Try dedicated `app_settings` table first
    if (appSettingsState !== 'missing') {
        const { data, error } = await supabase
            .from('app_settings')
            .select('value, version, updated_at')
            .eq('key', key)
            .maybeSingle();

        if (!error) {
            appSettingsState = 'available';
            if (data && data.value && typeof data.value === 'object') {
                return data.value as T;
            }
            return null;
        }

        if (isMissingTableError(error)) {
            appSettingsState = 'missing';
        } else {
            console.warn(`app_settings read error (${key}):`, error.message);
        }
    }

    // 2. Seamless fallback: reserved hidden row inside `prizes` table (already exists in 000000_init.sql)
    const { data: fallbackRow, error: fallbackErr } = await supabase
        .from('prizes')
        .select('description')
        .eq('id', fallbackPrizeId)
        .maybeSingle();

    if (fallbackErr) {
        console.warn(`Fallback config read error (${key}):`, fallbackErr.message);
        return null;
    }
    if (!fallbackRow || typeof fallbackRow.description !== 'string') {
        return null;
    }

    try {
        return JSON.parse(fallbackRow.description) as T;
    } catch {
        return null;
    }
}

async function writeSettingJson(
    key: string,
    fallbackPrizeId: string,
    fallbackName: string,
    payload: { version: number; updatedAt: string } & Record<string, unknown>
): Promise<boolean> {
    if (!isSupabaseConfigured) return false;

    // 1. Try dedicated `app_settings` table first
    if (appSettingsState !== 'missing') {
        const { error } = await supabase.from('app_settings').upsert(
            {
                key,
                value: payload,
                version: payload.version,
                updated_at: payload.updatedAt,
            },
            { onConflict: 'key' }
        );

        if (!error) {
            appSettingsState = 'available';
            return true;
        }

        if (isMissingTableError(error)) {
            appSettingsState = 'missing';
        } else {
            console.warn(`app_settings write error (${key}):`, error.message);
        }
    }

    // 2. Seamless fallback: reserved hidden row inside `prizes` table
    const { error: fallbackErr } = await supabase.from('prizes').upsert(
        {
            id: fallbackPrizeId,
            name: fallbackName,
            description: JSON.stringify(payload),
            total_amount: 1,
            drawn_amount: 1,
            draw_order: SYS_PRIZE_DRAW_ORDER,
            status: 'Completed',
        },
        { onConflict: 'id' }
    );

    if (fallbackErr) {
        console.error(`Fallback config write error (${key}):`, fallbackErr.message);
        return false;
    }

    return true;
}

export async function fetchRemoteSlaEnvelope(): Promise<RemoteSlaEnvelope | null> {
    const raw = await readSettingJson<Partial<RemoteSlaEnvelope>>(
        SETTINGS_KEYS.SLA,
        SYS_SLA_PRIZE_ID
    );
    if (!raw || typeof raw !== 'object') return null;
    const version = typeof raw.version === 'number' && Number.isFinite(raw.version) ? raw.version : 0;
    return {
        version,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
        updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : 'remote',
        config: normalizeSlaConfig(raw.config ?? raw),
    };
}

export async function saveRemoteSlaEnvelope(envelope: RemoteSlaEnvelope): Promise<boolean> {
    return writeSettingJson(
        SETTINGS_KEYS.SLA,
        SYS_SLA_PRIZE_ID,
        '__SYS_CONFIG_SLA__',
        envelope
    );
}

export async function fetchRemoteActiveVideo(): Promise<RemoteActiveVideoEnvelope | null> {
    const raw = await readSettingJson<Partial<RemoteActiveVideoEnvelope>>(
        SETTINGS_KEYS.ACTIVE_VIDEO,
        SYS_VIDEO_PRIZE_ID
    );
    if (!raw || typeof raw !== 'object') return null;
    const url =
        raw.url === null
            ? null
            : typeof raw.url === 'string' && raw.url.length > 0
            ? raw.url
            : null;
    if (raw.url !== null && url === null) return null;

    return {
        version: typeof raw.version === 'number' && Number.isFinite(raw.version) ? raw.version : 1,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
        url,
        name: typeof raw.name === 'string' ? raw.name : null,
    };
}

export async function saveRemoteActiveVideo(
    url: string | null,
    name: string | null
): Promise<boolean> {
    // Never overwrite shared server video setting with a device-local IndexedDB link
    if (typeof url === 'string' && url.startsWith('idb://')) {
        return false;
    }
    const now = Date.now();
    return writeSettingJson(
        SETTINGS_KEYS.ACTIVE_VIDEO,
        SYS_VIDEO_PRIZE_ID,
        '__SYS_CONFIG_VIDEO__',
        {
            version: now,
            updatedAt: new Date(now).toISOString(),
            url,
            name,
        }
    );
}
