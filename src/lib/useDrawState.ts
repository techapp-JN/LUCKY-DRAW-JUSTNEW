'use client';
import { useState, useEffect, useRef } from 'react';
import { supabase } from './supabase';

export type DrawState = {
    phase: 'READY' | 'COUNTDOWN' | 'SHUFFLE' | 'SUSPENSE' | 'WINNER';
    currentPrizeId: string | null;
    winnerId: string | null;
    countdownValue: number;
};

const DEFAULT_STATE: DrawState = {
    phase: 'READY',
    currentPrizeId: null,
    winnerId: null,
    countdownValue: 3
};

const isSupabaseConfigured = process.env.NEXT_PUBLIC_LUCKYDRAW_SUPABASE_URL && process.env.NEXT_PUBLIC_LUCKYDRAW_SUPABASE_URL !== 'https://mock.supabase.co';

export function useDrawState() {
    const [drawState, setDrawState] = useState<DrawState>(DEFAULT_STATE);
    const channelRef = useRef<any>(null);
    const isMaster = typeof window !== 'undefined' && window.location.pathname.includes('/admin');

    useEffect(() => {
        // Load initial from localStorage as a fallback
        const stored = localStorage.getItem('drawState');
        if (stored) {
            try {
                setDrawState(JSON.parse(stored));
            } catch (e) { }
        }

        // 1. Native Storage Event for same-machine multi-tab
        const handleStorage = (e: StorageEvent) => {
            if (e.key === 'drawState' && e.newValue) {
                setDrawState(JSON.parse(e.newValue));
            }
        };
        window.addEventListener('storage', handleStorage);

        // 2. Supabase Realtime Broadcast for cross-machine
        if (isSupabaseConfigured) {
            const channel = supabase.channel('draw-state-channel');
            channelRef.current = channel;

            channel
                .on(
                    'broadcast',
                    { event: 'sync-state' },
                    (payload) => {
                        console.log('Received sync-state:', payload);
                        if (payload.payload) {
                            setDrawState(payload.payload);
                            localStorage.setItem('drawState', JSON.stringify(payload.payload));
                        }
                    }
                )
                .on(
                    'broadcast',
                    { event: 'request-sync' },
                    () => {
                        // If this is the admin (master), send current state to the display that just connected
                        if (isMaster) {
                            const currentStateAttr = localStorage.getItem('drawState');
                            if (currentStateAttr) {
                                channel.send({
                                    type: 'broadcast',
                                    event: 'sync-state',
                                    payload: JSON.parse(currentStateAttr)
                                }).catch(console.error);
                            }
                        }
                    }
                )
                .subscribe((status) => {
                    if (status === 'SUBSCRIBED' && !isMaster) {
                        // Display connected, ask Admin for current state
                        channel.send({
                            type: 'broadcast',
                            event: 'request-sync',
                            payload: {}
                        }).catch(console.error);
                    }
                });
        }

        return () => {
            window.removeEventListener('storage', handleStorage);
            if (channelRef.current) {
                channelRef.current.unsubscribe();
            }
        };
    }, [isMaster]);

    const updateState = (newState: Partial<DrawState>) => {
        setDrawState(prev => {
            const updated = { ...prev, ...newState };

            // Local tab sync
            localStorage.setItem('drawState', JSON.stringify(updated));

            // Cross-device sync
            if (isSupabaseConfigured && channelRef.current) {
                channelRef.current.send({
                    type: 'broadcast',
                    event: 'sync-state',
                    payload: updated
                }).catch(console.error);
            }

            return updated;
        });
    };

    return { drawState, updateState };
}
