'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import {
    DEFAULT_SLA_CONFIG,
    SLA_STORAGE_KEY,
    loadSlaConfig,
    saveSlaConfig,
    type SlaConfig,
} from './slaEngine';

let cachedConfig: SlaConfig = DEFAULT_SLA_CONFIG;
let initialized = false;
const listeners = new Set<() => void>();

function notify(): void {
    for (const listener of listeners) {
        listener();
    }
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

function getClientSnapshot(): SlaConfig {
    if (!initialized && typeof window !== 'undefined') {
        initialized = true;
        cachedConfig = loadSlaConfig();
    }
    return cachedConfig;
}

function getServerSnapshot(): SlaConfig {
    return DEFAULT_SLA_CONFIG;
}

export function useSlaConfig() {
    const slaConfig = useSyncExternalStore(subscribe, getClientSnapshot, getServerSnapshot);

    useEffect(() => {
        const handleStorage = (e: StorageEvent) => {
            if (e.key === SLA_STORAGE_KEY) {
                cachedConfig = loadSlaConfig();
                notify();
            }
        };
        window.addEventListener('storage', handleStorage);
        return () => window.removeEventListener('storage', handleStorage);
    }, []);

    const updateSlaConfig = useCallback((updater: (prev: SlaConfig) => SlaConfig) => {
        const current = getClientSnapshot();
        const next = updater(current);
        cachedConfig = next;
        saveSlaConfig(next);
        notify();
    }, []);

    return { slaConfig, updateSlaConfig };
}
