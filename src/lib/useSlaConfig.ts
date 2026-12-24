'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase, isSupabaseConfigured } from './supabase';
import {
    DEFAULT_SLA_CONFIG,
    SLA_STORAGE_KEY,
    normalizeSlaConfig,
    type SlaConfig,
} from './slaEngine';
import {
    fetchRemoteSlaEnvelope,
    saveRemoteSlaEnvelope,
    type RemoteSlaEnvelope,
} from './remoteConfigService';

export type SlaSyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

type SlaStoreSnapshot = {
    config: SlaConfig;
    version: number;
    updatedAt: string | null;
    updatedBy: string | null;
    syncStatus: SlaSyncStatus;
    lastSyncedAt: string | null;
};

const SERVER_SNAPSHOT: SlaStoreSnapshot = {
    config: DEFAULT_SLA_CONFIG,
    version: 0,
    updatedAt: null,
    updatedBy: null,
    syncStatus: 'idle',
    lastSyncedAt: null,
};

function generateDeviceId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return `dev_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

const DEVICE_ID = generateDeviceId();

let storeSnapshot: SlaStoreSnapshot = SERVER_SNAPSHOT;
let initializedFromStorage = false;
const listeners = new Set<() => void>();

// Shared Realtime channel & serialized remote write queue
let activeChannel: RealtimeChannel | null = null;
let subscriberCount = 0;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let queuedEnvelope: RemoteSlaEnvelope | null = null;
let inFlightWritePromise: Promise<void> | null = null;
let activeRemoteFetchPromise: Promise<RemoteSlaEnvelope | null> | null = null;

function notify(): void {
    for (const listener of listeners) {
        listener();
    }
}

function readLocalEnvelope(): RemoteSlaEnvelope | null {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
        return null;
    }
    try {
        const raw = window.localStorage.getItem(SLA_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as unknown;
        if (
            parsed &&
            typeof parsed === 'object' &&
            'config' in parsed &&
            typeof (parsed as { config?: unknown }).config === 'object'
        ) {
            const env = parsed as Partial<RemoteSlaEnvelope>;
            return {
                version:
                    typeof env.version === 'number' && Number.isFinite(env.version)
                        ? env.version
                        : 0,
                updatedAt:
                    typeof env.updatedAt === 'string' ? env.updatedAt : new Date().toISOString(),
                updatedBy: typeof env.updatedBy === 'string' ? env.updatedBy : DEVICE_ID,
                config: normalizeSlaConfig(env.config),
            };
        }
        return {
            version: 0,
            updatedAt: new Date().toISOString(),
            updatedBy: DEVICE_ID,
            config: normalizeSlaConfig(parsed),
        };
    } catch {
        return null;
    }
}

function persistLocalEnvelope(envelope: RemoteSlaEnvelope): void {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
        return;
    }
    try {
        window.localStorage.setItem(SLA_STORAGE_KEY, JSON.stringify(envelope));
    } catch (error) {
        console.error('Failed to persist SLA config locally:', error);
    }
}

function getClientSnapshot(): SlaStoreSnapshot {
    if (!initializedFromStorage && typeof window !== 'undefined') {
        initializedFromStorage = true;
        const local = readLocalEnvelope();
        if (local) {
            storeSnapshot = {
                config: local.config,
                version: local.version,
                updatedAt: local.updatedAt,
                updatedBy: local.updatedBy,
                syncStatus: isSupabaseConfigured ? 'idle' : 'offline',
                lastSyncedAt: null,
            };
        } else {
            storeSnapshot = {
                ...SERVER_SNAPSHOT,
                syncStatus: isSupabaseConfigured ? 'idle' : 'offline',
            };
        }
    }
    return storeSnapshot;
}

function getServerSnapshot(): SlaStoreSnapshot {
    return SERVER_SNAPSHOT;
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

function applyIncomingEnvelope(
    incoming: RemoteSlaEnvelope,
    options: { fromRemoteDb?: boolean; forceIfDifferentDevice?: boolean } = {}
): boolean {
    const current = getClientSnapshot();
    const hasPendingLocalEdit = Boolean(debounceTimer || queuedEnvelope || inFlightWritePromise);
    if (hasPendingLocalEdit && incoming.version <= current.version) {
        return false;
    }

    const isNewer = incoming.version > current.version;
    const isRemoteAuthoritative =
        Boolean(options.fromRemoteDb) &&
        !hasPendingLocalEdit &&
        incoming.version >= current.version &&
        (options.forceIfDifferentDevice ? incoming.updatedBy !== DEVICE_ID : isNewer);

    if (!isNewer && !isRemoteAuthoritative) {
        if (options.fromRemoteDb && current.syncStatus !== 'syncing') {
            storeSnapshot = {
                ...current,
                syncStatus: 'synced',
                lastSyncedAt: new Date().toISOString(),
            };
            notify();
        }
        return false;
    }

    const normalized: RemoteSlaEnvelope = {
        version: incoming.version,
        updatedAt: incoming.updatedAt,
        updatedBy: incoming.updatedBy,
        config: normalizeSlaConfig(incoming.config),
    };

    persistLocalEnvelope(normalized);
    storeSnapshot = {
        config: normalized.config,
        version: normalized.version,
        updatedAt: normalized.updatedAt,
        updatedBy: normalized.updatedBy,
        syncStatus: isSupabaseConfigured ? 'synced' : 'offline',
        lastSyncedAt: new Date().toISOString(),
    };
    notify();
    return true;
}

function broadcastEnvelope(envelope: RemoteSlaEnvelope): void {
    if (!isSupabaseConfigured || !activeChannel) return;
    activeChannel
        .send({
            type: 'broadcast',
            event: 'sla-sync',
            payload: envelope,
        })
        .catch((err) => console.warn('SLA broadcast warning:', err));
}

async function drainRemoteWriteQueue(): Promise<void> {
    if (inFlightWritePromise) {
        return inFlightWritePromise;
    }

    inFlightWritePromise = (async () => {
        try {
            while (queuedEnvelope) {
                const toWrite = queuedEnvelope;
                queuedEnvelope = null;

                const ok = await saveRemoteSlaEnvelope(toWrite);
                if (!queuedEnvelope) {
                    const current = getClientSnapshot();
                    storeSnapshot = {
                        ...current,
                        syncStatus: ok ? 'synced' : 'error',
                        lastSyncedAt: ok ? new Date().toISOString() : current.lastSyncedAt,
                    };
                    notify();
                }
            }
        } finally {
            inFlightWritePromise = null;
        }
    })();

    return inFlightWritePromise;
}

function scheduleRemoteWrite(envelope: RemoteSlaEnvelope, immediate: boolean): void {
    if (!isSupabaseConfigured) return;

    queuedEnvelope = envelope;

    if (debounceTimer !== null) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
    }

    if (immediate) {
        void drainRemoteWriteQueue();
    } else {
        debounceTimer = setTimeout(() => {
            debounceTimer = null;
            void drainRemoteWriteQueue();
        }, 180);
    }
}

export async function flushPendingSlaWrites(): Promise<void> {
    if (debounceTimer !== null) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
    }
    if (queuedEnvelope) {
        await drainRemoteWriteQueue();
    } else if (inFlightWritePromise) {
        await inFlightWritePromise;
    }
}

export async function pullRemoteSlaConfig(): Promise<RemoteSlaEnvelope | null> {
    if (!isSupabaseConfigured) return null;
    if (activeRemoteFetchPromise) {
        return activeRemoteFetchPromise;
    }

    activeRemoteFetchPromise = (async () => {
        try {
            const remote = await fetchRemoteSlaEnvelope();
            if (remote) {
                applyIncomingEnvelope(remote, {
                    fromRemoteDb: true,
                    forceIfDifferentDevice: true,
                });
            } else {
                const current = getClientSnapshot();
                if (current.syncStatus === 'idle') {
                    storeSnapshot = {
                        ...current,
                        syncStatus: 'synced',
                        lastSyncedAt: new Date().toISOString(),
                    };
                    notify();
                }
            }
            return remote;
        } catch (err) {
            console.warn('Pull remote SLA config failed:', err);
            const current = getClientSnapshot();
            storeSnapshot = { ...current, syncStatus: 'error' };
            notify();
            return null;
        } finally {
            activeRemoteFetchPromise = null;
        }
    })();

    return activeRemoteFetchPromise;
}

/**
 * Authoritative pre-spin fetch:
 * Guarantees the spinning device ALWAYS uses the exact latest SLA config saved on any other device
 * (even if cellular/Wi-Fi WebSockets lagged or went to sleep).
 */
export async function fetchLatestAuthoritativeSlaConfig(): Promise<{
    config: SlaConfig;
    version: number;
}> {
    await flushPendingSlaWrites();

    if (isSupabaseConfigured) {
        try {
            const remote = await fetchRemoteSlaEnvelope();
            if (remote) {
                applyIncomingEnvelope(remote, {
                    fromRemoteDb: true,
                    forceIfDifferentDevice: true,
                });
            }
        } catch (err) {
            console.warn('Pre-spin SLA fetch failed, falling back to latest cached config:', err);
        }
    }

    const snap = getClientSnapshot();
    return { config: snap.config, version: snap.version };
}

/**
 * Conflict-free post-spin SLA update:
 * Checks whether another device (e.g., Super Admin's phone) modified SLA while this spin was animating.
 * If modified during spin, passes `modifiedDuringSpin = true` so the caller will NOT overwrite
 * Super Admin's brand-new mode/settings for the next round!
 */
export async function applyPostSpinSlaUpdate(
    spinSnapshotVersion: number,
    updater: (latestConfig: SlaConfig, modifiedDuringSpin: boolean) => SlaConfig | null
): Promise<void> {
    await flushPendingSlaWrites();

    let latestConfig = getClientSnapshot().config;
    let latestVersion = getClientSnapshot().version;

    if (isSupabaseConfigured) {
        try {
            const remote = await fetchRemoteSlaEnvelope();
            if (remote && remote.version >= latestVersion) {
                latestConfig = remote.config;
                latestVersion = remote.version;
                applyIncomingEnvelope(remote, {
                    fromRemoteDb: true,
                    forceIfDifferentDevice: true,
                });
            }
        } catch (err) {
            console.warn('Post-spin SLA conflict check failed:', err);
        }
    }

    const modifiedDuringSpin = latestVersion > spinSnapshotVersion;
    const nextConfig = updater(latestConfig, modifiedDuringSpin);
    if (!nextConfig) return;

    const nextVersion = Math.max(Date.now(), latestVersion + 1);
    const envelope: RemoteSlaEnvelope = {
        version: nextVersion,
        updatedAt: new Date().toISOString(),
        updatedBy: DEVICE_ID,
        config: normalizeSlaConfig(nextConfig),
    };

    persistLocalEnvelope(envelope);
    storeSnapshot = {
        config: envelope.config,
        version: envelope.version,
        updatedAt: envelope.updatedAt,
        updatedBy: envelope.updatedBy,
        syncStatus: isSupabaseConfigured ? 'syncing' : 'offline',
        lastSyncedAt: storeSnapshot.lastSyncedAt,
    };
    notify();

    broadcastEnvelope(envelope);
    scheduleRemoteWrite(envelope, true);
    await flushPendingSlaWrites();
}

function ensureChannelMounted(): () => void {
    subscriberCount += 1;

    if (subscriberCount === 1 && typeof window !== 'undefined') {
        // Initial authoritative pull on mount
        void pullRemoteSlaConfig();

        // Cross-tab sync on same device
        const handleStorage = (e: StorageEvent) => {
            if (e.key === SLA_STORAGE_KEY) {
                const local = readLocalEnvelope();
                if (local) {
                    applyIncomingEnvelope(local);
                }
            }
        };
        window.addEventListener('storage', handleStorage);

        // Mobile Safari/Chrome wakes up from background -> immediately re-pull latest SLA config!
        const handleWake = () => {
            if (document.visibilityState === 'visible') {
                void pullRemoteSlaConfig();
            }
        };
        window.addEventListener('focus', handleWake);
        document.addEventListener('visibilitychange', handleWake);

        // Supabase Realtime channel for sub-100ms cross-device SLA sync
        if (isSupabaseConfigured) {
            const channel = supabase.channel('sla-sync-channel');
            activeChannel = channel;

            channel
                .on('broadcast', { event: 'sla-sync' }, (payload) => {
                    const data = payload.payload as Partial<RemoteSlaEnvelope> | undefined;
                    if (!data || typeof data.version !== 'number') return;
                    if (data.updatedBy === DEVICE_ID) return;
                    applyIncomingEnvelope({
                        version: data.version,
                        updatedAt:
                            typeof data.updatedAt === 'string'
                                ? data.updatedAt
                                : new Date().toISOString(),
                        updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : 'peer',
                        config: normalizeSlaConfig(data.config),
                    });
                })
                .on(
                    'postgres_changes',
                    {
                        event: '*',
                        schema: 'public',
                        table: 'app_settings',
                        filter: 'key=eq.sla_config_v1',
                    },
                    () => {
                        void pullRemoteSlaConfig();
                    }
                )
                .subscribe((status) => {
                    if (status === 'SUBSCRIBED') {
                        void pullRemoteSlaConfig();
                    }
                });
        }

        // Cleanup handler stored on window cleanup closure
        return () => {
            subscriberCount = Math.max(0, subscriberCount - 1);
            if (subscriberCount === 0) {
                window.removeEventListener('storage', handleStorage);
                window.removeEventListener('focus', handleWake);
                document.removeEventListener('visibilitychange', handleWake);
                if (activeChannel) {
                    void activeChannel.unsubscribe();
                    activeChannel = null;
                }
            }
        };
    }

    return () => {
        subscriberCount = Math.max(0, subscriberCount - 1);
    };
}

export function useSlaConfig() {
    const snapshot = useSyncExternalStore(subscribe, getClientSnapshot, getServerSnapshot);

    useEffect(() => {
        return ensureChannelMounted();
    }, []);

    const updateSlaConfig = useCallback(
        (updater: (prev: SlaConfig) => SlaConfig, options?: { immediate?: boolean }) => {
            const current = getClientSnapshot();
            const nextConfig = normalizeSlaConfig(updater(current.config));
            const nextVersion = Math.max(Date.now(), current.version + 1);
            const nowIso = new Date().toISOString();

            const envelope: RemoteSlaEnvelope = {
                version: nextVersion,
                updatedAt: nowIso,
                updatedBy: DEVICE_ID,
                config: nextConfig,
            };

            persistLocalEnvelope(envelope);
            storeSnapshot = {
                config: nextConfig,
                version: nextVersion,
                updatedAt: nowIso,
                updatedBy: DEVICE_ID,
                syncStatus: isSupabaseConfigured ? 'syncing' : 'offline',
                lastSyncedAt: current.lastSyncedAt,
            };
            notify();

            // 1. Instant realtime push to all other open admin devices
            broadcastEnvelope(envelope);
            // 2. Persistent DB save (immediate for clicks, 180ms debounce for sliders)
            scheduleRemoteWrite(envelope, options?.immediate !== false);
        },
        []
    );

    const forcePullSlaConfig = useCallback(async () => {
        await pullRemoteSlaConfig();
    }, []);

    return {
        slaConfig: snapshot.config,
        slaVersion: snapshot.version,
        slaSyncStatus: snapshot.syncStatus,
        slaLastSyncedAt: snapshot.lastSyncedAt,
        updateSlaConfig,
        forcePullSlaConfig,
    };
}
