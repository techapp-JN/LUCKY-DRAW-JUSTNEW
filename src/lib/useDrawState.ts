'use client';
import { useState, useEffect } from 'react';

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

export function useDrawState() {
    const [drawState, setDrawState] = useState<DrawState>(DEFAULT_STATE);

    useEffect(() => {
        // Load initial
        const stored = localStorage.getItem('drawState');
        if (stored) {
            try {
                setDrawState(JSON.parse(stored));
            } catch (e) { }
        }

        // Listen to changes across tabs
        const handleStorage = (e: StorageEvent) => {
            if (e.key === 'drawState' && e.newValue) {
                setDrawState(JSON.parse(e.newValue));
            }
        };
        window.addEventListener('storage', handleStorage);
        return () => window.removeEventListener('storage', handleStorage);
    }, []);

    const updateState = (newState: Partial<DrawState>) => {
        setDrawState(prev => {
            const updated = { ...prev, ...newState };

            // We write to localStorage, and this will natively fire 'storage' events to OTHER tabs
            // which is all we need for Admin (Tab 1) -> Presentation (Tab 2) communication.
            localStorage.setItem('drawState', JSON.stringify(updated));

            return updated;
        });
    };

    return { drawState, updateState };
}
