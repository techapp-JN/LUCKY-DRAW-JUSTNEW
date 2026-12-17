'use client';

import { useEffect, useRef, useCallback, useSyncExternalStore } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase, isSupabaseConfigured } from './supabase';
import type { DrawMode, RoundType } from './dataService';
import { DEFAULT_VIDEO_NAME, DEFAULT_VIDEO_URL } from './videoService';

export type WinnerSnapshot = {
    id: string;
    name: string;
    department?: string;
};

export type DrawState = {
    phase: 'READY' | 'COUNTDOWN' | 'SHUFFLE' | 'SUSPENSE' | 'WINNER';
    hideOverlay: boolean;
    backgroundVideoUrl: string | null;
    backgroundVideoName: string | null;
    drawMode: DrawMode;
    roundType: RoundType;
    roundNumber: number;
    drawCount: number;
    currentPrizeId: string | null;
    prizeName: string | null;
    prizeDescription: string | null;
    winners: WinnerSnapshot[];
    shufflePool: string[];
    countdownValue: number;
};

export const DEFAULT_DRAW_STATE: DrawState = {
    phase: 'READY',
    hideOverlay: false,
    backgroundVideoUrl: DEFAULT_VIDEO_URL,
    backgroundVideoName: DEFAULT_VIDEO_NAME,
    drawMode: 'COUNT',
    roundType: 'NORMAL',
    roundNumber: 1,
    drawCount: 10,
    currentPrizeId: null,
    prizeName: null,
    prizeDescription: null,
    winners: [],
    shufflePool: [],
    countdownValue: 3,
};

const DRAW_STATE_STORAGE_KEY = 'luckydraw_state_v2';

let currentState: DrawState = DEFAULT_DRAW_STATE;
let initializedFromStorage = false;
const listeners = new Set<() => void>();

function notifyListeners(): void {
    for (const listener of listeners) {
        listener();
    }
}

function normalizeDrawState(raw: unknown): DrawState {
    if (!raw || typeof raw !== 'object') {
        return DEFAULT_DRAW_STATE;
    }
    const obj = raw as Partial<DrawState>;
    const validPhases: DrawState['phase'][] = ['READY', 'COUNTDOWN', 'SHUFFLE', 'SUSPENSE', 'WINNER'];
    const phase = obj.phase && validPhases.includes(obj.phase) ? obj.phase : 'READY';
    const hideOverlay = typeof obj.hideOverlay === 'boolean' ? obj.hideOverlay : false;
    const backgroundVideoUrl =
        obj.backgroundVideoUrl === null
            ? null
            : typeof obj.backgroundVideoUrl === 'string' && obj.backgroundVideoUrl.length > 0
            ? obj.backgroundVideoUrl
            : DEFAULT_VIDEO_URL;
    const backgroundVideoName =
        obj.backgroundVideoUrl === null
            ? null
            : typeof obj.backgroundVideoName === 'string' && obj.backgroundVideoName.length > 0
            ? obj.backgroundVideoName
            : backgroundVideoUrl === DEFAULT_VIDEO_URL
            ? DEFAULT_VIDEO_NAME
            : 'Custom Video';
    const drawMode: DrawMode = obj.drawMode === 'PRIZE' ? 'PRIZE' : 'COUNT';
    const roundType: RoundType = obj.roundType === 'SPECIAL' ? 'SPECIAL' : 'NORMAL';
    const roundNumber = typeof obj.roundNumber === 'number' && obj.roundNumber >= 1 ? obj.roundNumber : 1;
    const drawCount = typeof obj.drawCount === 'number' && obj.drawCount >= 1 ? obj.drawCount : 1;
    const countdownValue = typeof obj.countdownValue === 'number' ? obj.countdownValue : 3;
    const winners = Array.isArray(obj.winners) ? obj.winners : [];
    const shufflePool = Array.isArray(obj.shufflePool) ? obj.shufflePool : [];

    return {
        phase,
        hideOverlay,
        backgroundVideoUrl,
        backgroundVideoName,
        drawMode,
        roundType,
        roundNumber,
        drawCount,
        currentPrizeId: typeof obj.currentPrizeId === 'string' ? obj.currentPrizeId : null,
        prizeName: typeof obj.prizeName === 'string' ? obj.prizeName : null,
        prizeDescription: typeof obj.prizeDescription === 'string' ? obj.prizeDescription : null,
        winners,
        shufflePool,
        countdownValue,
    };
}

function parseStoredState(rawString: string): DrawState {
    try {
        return normalizeDrawState(JSON.parse(rawString));
    } catch {
        return DEFAULT_DRAW_STATE;
    }
}

function setStoreState(next: DrawState, persistLocal = false): void {
    currentState = next;
    if (persistLocal && typeof window !== 'undefined') {
        try {
            window.localStorage.setItem(DRAW_STATE_STORAGE_KEY, JSON.stringify(next));
        } catch (error) {
            console.error('Failed to persist drawState:', error);
        }
    }
    notifyListeners();
}

function subscribeStore(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

function getClientSnapshot(): DrawState {
    if (!initializedFromStorage && typeof window !== 'undefined') {
        initializedFromStorage = true;
        const stored = window.localStorage.getItem(DRAW_STATE_STORAGE_KEY);
        if (stored) {
            currentState = parseStoredState(stored);
        }
    }
    return currentState;
}

function getServerSnapshot(): DrawState {
    return DEFAULT_DRAW_STATE;
}

export function useDrawState() {
    const drawState = useSyncExternalStore(subscribeStore, getClientSnapshot, getServerSnapshot);
    const channelRef = useRef<RealtimeChannel | null>(null);

    useEffect(() => {
        const isMaster = window.location.pathname.includes('/admin');

        // 1. Native Storage Event for same-machine multi-tab sync
        const handleStorage = (e: StorageEvent) => {
            if (e.key === DRAW_STATE_STORAGE_KEY && e.newValue) {
                setStoreState(parseStoredState(e.newValue), false);
            }
        };
        window.addEventListener('storage', handleStorage);

        // 2. Supabase Realtime Broadcast for cross-device sync
        if (isSupabaseConfigured) {
            const channel = supabase.channel('draw-state-channel');
            channelRef.current = channel;

            channel
                .on('broadcast', { event: 'sync-state' }, (payload) => {
                    if (payload.payload) {
                        const normalized = normalizeDrawState(payload.payload);
                        setStoreState(normalized, true);
                    }
                })
                .on('broadcast', { event: 'request-sync' }, () => {
                    if (isMaster) {
                        channel
                            .send({
                                type: 'broadcast',
                                event: 'sync-state',
                                payload: getClientSnapshot(),
                            })
                            .catch(console.error);
                    }
                })
                .subscribe((status) => {
                    if (status === 'SUBSCRIBED' && !isMaster) {
                        channel
                            .send({
                                type: 'broadcast',
                                event: 'request-sync',
                                payload: {},
                            })
                            .catch(console.error);
                    }
                });
        }

        return () => {
            window.removeEventListener('storage', handleStorage);
            if (channelRef.current) {
                channelRef.current.unsubscribe();
                channelRef.current = null;
            }
        };
    }, []);

    const updateState = useCallback((partial: Partial<DrawState>) => {
        const updated: DrawState = { ...getClientSnapshot(), ...partial };
        setStoreState(updated, true);

        if (isSupabaseConfigured && channelRef.current) {
            channelRef.current
                .send({
                    type: 'broadcast',
                    event: 'sync-state',
                    payload: updated,
                })
                .catch(console.error);
        }
    }, []);

    return { drawState, updateState };
}
