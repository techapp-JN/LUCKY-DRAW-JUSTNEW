'use client';

import { useEffect, useRef } from 'react';

type SeamlessVideoBackgroundProps = {
    src: string;
    /** Seconds to trim from the very start to avoid lead-in flash frames */
    startOffset?: number;
    /** Seconds to trim from the very end to avoid tail flash frames or seek stall */
    endTrim?: number;
    /** Crossfade duration in milliseconds */
    crossfadeMs?: number;
};

/**
 * Dual-layer crossfade background video player.
 * Eliminates the white flash and keyframe-seek stutter caused by native HTML5 `<video loop>`
 * by dissolving an already-decoded incoming video layer (opacity 0 -> 1 on top)
 * while the outgoing layer remains solid underneath (opacity 1).
 */
export function SeamlessVideoBackground({
    src,
    startOffset = 0.35,
    endTrim = 0.55,
    crossfadeMs = 1200,
}: SeamlessVideoBackgroundProps) {
    const videoARef = useRef<HTMLVideoElement | null>(null);
    const videoBRef = useRef<HTMLVideoElement | null>(null);

    useEffect(() => {
        const vA = videoARef.current;
        const vB = videoBRef.current;
        if (!vA || !vB) return;

        const videos: [HTMLVideoElement, HTMLVideoElement] = [vA, vB];
        let activeIdx: 0 | 1 = 0;
        let isFading = false;
        let disposed = false;
        let rafId: number | null = null;
        let finishTimer: ReturnType<typeof setTimeout> | null = null;
        let fadeRaf1: number | null = null;
        let fadeRaf2: number | null = null;

        const getSafeStart = (duration: number) => {
            if (!Number.isFinite(duration) || duration <= 0) return 0;
            return Math.min(startOffset, Math.max(0, duration * 0.05));
        };

        const getTriggerTime = (duration: number) => {
            if (!Number.isFinite(duration) || duration <= 0) return Infinity;
            const fadeSec = crossfadeMs / 1000;
            const safeTrim = Math.min(endTrim, duration * 0.1);
            const trigger = duration - safeTrim - fadeSec;
            return Math.max(getSafeStart(duration) + 0.5, trigger);
        };

        const applyLayerStyle = (
            el: HTMLVideoElement,
            zIndex: number,
            opacity: number,
            withTransition: boolean
        ) => {
            el.style.zIndex = String(zIndex);
            el.style.transition = withTransition ? `opacity ${crossfadeMs}ms ease-in-out` : 'none';
            el.style.opacity = String(opacity);
        };

        // Initialize A visible on top, B hidden and pre-positioned at safe start
        applyLayerStyle(vA, 2, 1, false);
        applyLayerStyle(vB, 1, 0, false);

        const primeVideo = (el: HTMLVideoElement, shouldPlay: boolean) => {
            const onReady = () => {
                if (disposed) return;
                const safeStart = getSafeStart(el.duration);
                if (safeStart > 0 && Math.abs(el.currentTime - safeStart) > 0.1) {
                    try {
                        el.currentTime = safeStart;
                    } catch {
                        // Ignore seek before ready
                    }
                }
                if (shouldPlay) {
                    el.play().catch(() => {});
                } else {
                    el.pause();
                }
            };

            if (el.readyState >= 1) {
                onReady();
            } else {
                el.addEventListener('loadedmetadata', onReady, { once: true });
            }
        };

        primeVideo(vA, true);
        primeVideo(vB, false);

        const startCrossfade = () => {
            if (isFading || disposed) return;
            isFading = true;

            const currentIdx = activeIdx;
            const nextIdx: 0 | 1 = currentIdx === 0 ? 1 : 0;
            const currentVid = videos[currentIdx];
            const nextVid = videos[nextIdx];

            const safeStart = getSafeStart(nextVid.duration || currentVid.duration);
            if (Math.abs(nextVid.currentTime - safeStart) > 0.15) {
                try {
                    nextVid.currentTime = safeStart;
                } catch {
                    // Ignore seek errors
                }
            }

            // Place outgoing underneath at opacity 1 (100% solid backdrop)
            // Place incoming on top at opacity 0 (no visual jump yet)
            applyLayerStyle(currentVid, 1, 1, false);
            applyLayerStyle(nextVid, 2, 0, false);

            nextVid.play().catch(() => {});

            // Double RAF ensures the browser commits opacity:0 before transitioning to opacity:1
            fadeRaf1 = requestAnimationFrame(() => {
                if (disposed) return;
                fadeRaf2 = requestAnimationFrame(() => {
                    if (disposed) return;
                    applyLayerStyle(nextVid, 2, 1, true);
                });
            });

            finishTimer = setTimeout(() => {
                if (disposed) return;
                // Incoming is now fully opaque at zIndex 2; silently reset outgoing underneath
                applyLayerStyle(currentVid, 1, 0, false);
                currentVid.pause();
                const resetPos = getSafeStart(currentVid.duration);
                try {
                    currentVid.currentTime = resetPos;
                } catch {
                    // Ignore seek errors
                }
                activeIdx = nextIdx;
                isFading = false;
            }, crossfadeMs + 120);
        };

        const monitorLoop = () => {
            if (disposed) return;
            const currentVid = videos[activeIdx];
            const duration = currentVid.duration;

            if (!isFading && Number.isFinite(duration) && duration > 0) {
                const triggerTime = getTriggerTime(duration);
                if (currentVid.currentTime >= triggerTime) {
                    startCrossfade();
                }
            }

            rafId = requestAnimationFrame(monitorLoop);
        };

        const handleEndedA = () => {
            if (activeIdx === 0) startCrossfade();
        };
        const handleEndedB = () => {
            if (activeIdx === 1) startCrossfade();
        };

        const handleVisibilityChange = () => {
            if (document.visibilityState === 'visible' && !disposed) {
                const currentVid = videos[activeIdx];
                if (currentVid.paused) {
                    currentVid.play().catch(() => {});
                }
            }
        };

        vA.addEventListener('ended', handleEndedA);
        vB.addEventListener('ended', handleEndedB);
        document.addEventListener('visibilitychange', handleVisibilityChange);
        rafId = requestAnimationFrame(monitorLoop);

        return () => {
            disposed = true;
            if (rafId !== null) cancelAnimationFrame(rafId);
            if (fadeRaf1 !== null) cancelAnimationFrame(fadeRaf1);
            if (fadeRaf2 !== null) cancelAnimationFrame(fadeRaf2);
            if (finishTimer !== null) clearTimeout(finishTimer);
            vA.removeEventListener('ended', handleEndedA);
            vB.removeEventListener('ended', handleEndedB);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
        };
    }, [src, startOffset, endTrim, crossfadeMs]);

    return (
        <div
            aria-hidden="true"
            className="fixed inset-0 z-0 overflow-hidden bg-[#0F172A] pointer-events-none select-none"
        >
            <video
                ref={videoARef}
                src={src}
                muted
                playsInline
                preload="auto"
                className="absolute inset-0 w-full h-full object-cover will-change-[opacity]"
            />
            <video
                ref={videoBRef}
                src={src}
                muted
                playsInline
                preload="auto"
                className="absolute inset-0 w-full h-full object-cover will-change-[opacity]"
            />
        </div>
    );
}
