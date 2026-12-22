'use client';

import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import confetti from 'canvas-confetti';
import { Eye, EyeOff, Snowflake, Sparkles, Trophy, Users } from 'lucide-react';
import { useDrawState, type DrawState } from '@/lib/useDrawState';
import { dataService } from '@/lib/dataService';
import { videoService, DEFAULT_VIDEO_URL } from '@/lib/videoService';
import { SeamlessVideoBackground } from '@/components/SeamlessVideoBackground';

const SNOW_FLAKES = [
  { left: '6%', size: 6, duration: '11s', delay: '-2s' },
  { left: '14%', size: 4, duration: '14s', delay: '-7s' },
  { left: '23%', size: 7, duration: '12s', delay: '-4s' },
  { left: '32%', size: 5, duration: '15s', delay: '-9s' },
  { left: '41%', size: 4, duration: '10s', delay: '-1s' },
  { left: '50%', size: 6, duration: '13s', delay: '-6s' },
  { left: '59%', size: 5, duration: '16s', delay: '-11s' },
  { left: '68%', size: 7, duration: '12s', delay: '-3s' },
  { left: '77%', size: 4, duration: '14s', delay: '-8s' },
  { left: '86%', size: 6, duration: '11s', delay: '-5s' },
  { left: '93%', size: 5, duration: '15s', delay: '-10s' },
  { left: '19%', size: 5, duration: '17s', delay: '-12s' },
  { left: '46%', size: 7, duration: '13s', delay: '-2.5s' },
  { left: '72%', size: 5, duration: '16s', delay: '-6.5s' },
];

function triggerConfetti(isSpecial: boolean): void {
  const duration = isSpecial ? 4200 : 3200;
  const end = Date.now() + duration;
  // Soft snow-pearl, ice-blue, and pastel champagne tones
  const colors = isSpecial
    ? ['#FFFFFF', '#FEF3C7', '#FDE68A', '#FCE7F3', '#E0F2FE']
    : ['#FFFFFF', '#F0F9FF', '#E0F2FE', '#FCE7F3', '#EDE9FE', '#FEF3C7'];

  const frame = () => {
    confetti({
      particleCount: isSpecial ? 6 : 4,
      angle: 60,
      spread: 60,
      origin: { x: 0, y: 0.72 },
      colors,
    });
    confetti({
      particleCount: isSpecial ? 6 : 4,
      angle: 120,
      spread: 60,
      origin: { x: 1, y: 0.72 },
      colors,
    });

    if (Date.now() < end) {
      requestAnimationFrame(frame);
    }
  };

  frame();
}

function getRoundBadgeText(drawState: DrawState): string {
  if (drawState.roundType === 'SPECIAL') {
    return `รอบพิเศษ (ครั้งที่ ${drawState.roundNumber})`;
  }
  return `รอบที่ ${drawState.roundNumber}`;
}

function getHeadingTitle(drawState: DrawState): string {
  if (drawState.drawMode === 'PRIZE') {
    return drawState.prizeName || 'รอการเลือกรางวัลจากผู้ควบคุม...';
  }
  if (drawState.prizeName) {
    return drawState.prizeName;
  }
  if (drawState.roundType === 'SPECIAL') {
    return `รางวัลพิเศษ • สุ่มผู้โชคดี ${drawState.drawCount} ท่าน`;
  }
  return `สุ่มผู้โชคดี ${drawState.drawCount} ท่าน`;
}

export default function PresentationScreen() {
  const { drawState, updateState } = useDrawState();
  const [fallbackNames, setFallbackNames] = useState<string[]>([]);
  const [shufflingNames, setShufflingNames] = useState<string[]>([]);
  const [resolvedVideo, setResolvedVideo] = useState<{
    sourceKey: string | null;
    playableUrl: string | null;
  }>({
    sourceKey: DEFAULT_VIDEO_URL,
    playableUrl: DEFAULT_VIDEO_URL,
  });

  // Resolve dynamic background video (Default /HNY.mp4, Cloud URL, IndexedDB blob, or null when deleted)
  useEffect(() => {
    let cancelled = false;
    let createdObjectUrl: string | null = null;
    const requestedUrl = drawState.backgroundVideoUrl;

    videoService
      .resolvePlayableUrl(requestedUrl)
      .then((res) => {
        if (cancelled) {
          if (res.isObjectUrl && res.playableUrl) {
            URL.revokeObjectURL(res.playableUrl);
          }
          return;
        }
        if (res.isObjectUrl && res.playableUrl) {
          createdObjectUrl = res.playableUrl;
        }
        setResolvedVideo({
          sourceKey: requestedUrl,
          playableUrl: res.playableUrl,
        });
      })
      .catch(() => {
        if (!cancelled) {
          setResolvedVideo({
            sourceKey: requestedUrl,
            playableUrl: requestedUrl ? DEFAULT_VIDEO_URL : null,
          });
        }
      });

    return () => {
      cancelled = true;
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
    };
  }, [drawState.backgroundVideoUrl]);

  // Load fallback participant names once for shuffling if shufflePool wasn't sent
  useEffect(() => {
    let active = true;
    dataService
      .getParticipants()
      .then((list) => {
        if (active) {
          setFallbackNames(list.map((p) => p.name));
        }
      })
      .catch((err) => {
        console.error('Failed to load fallback participants:', err);
      });
    return () => {
      active = false;
    };
  }, []);

  // Keyboard shortcut: press "H" on Presentation Screen to hide/show overlay
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'h' || e.key === 'H') {
        updateState({ hideOverlay: !drawState.hideOverlay });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawState.hideOverlay, updateState]);

  // Trigger soft snow-champagne confetti when revealing winners
  const winnerKey = drawState.winners.map((w) => w.id).join(',');
  useEffect(() => {
    if (!drawState.hideOverlay && drawState.phase === 'WINNER' && winnerKey.length > 0) {
      triggerConfetti(drawState.roundType === 'SPECIAL');
    }
  }, [drawState.hideOverlay, drawState.phase, drawState.roundType, drawState.roundNumber, winnerKey]);

  // Slot-machine shuffling effect
  const activePool = drawState.shufflePool.length > 0 ? drawState.shufflePool : fallbackNames;
  const visibleShuffleSlots = Math.max(1, Math.min(drawState.drawCount, 10));

  useEffect(() => {
    if (drawState.phase !== 'SHUFFLE' && drawState.phase !== 'SUSPENSE') {
      return;
    }
    if (activePool.length === 0) {
      return;
    }

    let timerId: ReturnType<typeof setTimeout> | null = null;
    let speed = drawState.phase === 'SHUFFLE' ? 55 : 200;

    const tick = () => {
      const nextNames: string[] = [];
      for (let i = 0; i < visibleShuffleSlots; i++) {
        const picked = activePool[Math.floor(Math.random() * activePool.length)] || '...';
        nextNames.push(picked);
      }
      setShufflingNames(nextNames);

      if (drawState.phase === 'SUSPENSE') {
        speed += 45;
      }
      timerId = setTimeout(tick, speed);
    };

    timerId = setTimeout(tick, 10);

    return () => {
      if (timerId !== null) {
        clearTimeout(timerId);
      }
    };
  }, [drawState.phase, activePool, visibleShuffleSlots]);

  const isSpecial = drawState.roundType === 'SPECIAL';
  const winners = drawState.winners;
  const winnerCount = winners.length;
  const isHidden = drawState.hideOverlay;

  const getWinnerGridClass = () => {
    if (winnerCount <= 1) return 'grid-cols-1 max-w-4xl';
    if (winnerCount <= 4) return 'grid-cols-1 md:grid-cols-2 max-w-5xl gap-5';
    if (winnerCount <= 10) return 'grid-cols-1 sm:grid-cols-2 max-w-6xl gap-3.5';
    if (winnerCount <= 18) return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 max-w-7xl gap-3';
    return 'grid-cols-2 md:grid-cols-3 xl:grid-cols-4 max-w-7xl gap-2.5';
  };

  const getWinnerNameClass = () => {
    if (winnerCount <= 1) return 'text-5xl sm:text-7xl md:text-[5.5rem]';
    if (winnerCount <= 4) return 'text-3xl sm:text-4xl md:text-5xl';
    if (winnerCount <= 10) return 'text-2xl sm:text-3xl lg:text-4xl';
    if (winnerCount <= 18) return 'text-xl sm:text-2xl';
    return 'text-lg sm:text-xl';
  };

  const getShuffleGridClass = () => {
    if (visibleShuffleSlots <= 1) return 'grid-cols-1 max-w-4xl';
    if (visibleShuffleSlots <= 4) return 'grid-cols-1 sm:grid-cols-2 max-w-5xl gap-4';
    return 'grid-cols-1 sm:grid-cols-2 max-w-6xl gap-3';
  };

  const isPrizeWaiting = drawState.drawMode === 'PRIZE' && !drawState.currentPrizeId;
  const activeVideoSrc =
    drawState.backgroundVideoUrl === null
      ? null
      : resolvedVideo.sourceKey === drawState.backgroundVideoUrl
      ? resolvedVideo.playableUrl
      : drawState.backgroundVideoUrl.startsWith('idb://')
      ? null
      : drawState.backgroundVideoUrl;

  return (
    <div className="relative flex flex-col items-center justify-center min-h-screen overflow-hidden bg-gradient-to-br from-[#231F32] via-[#312D46] to-[#243247]">
      {/* Seamless Dual-Layer Crossfade Background Video (or calm twilight gradient when removed) */}
      {activeVideoSrc && (
        <SeamlessVideoBackground
          key={activeVideoSrc}
          src={activeVideoSrc}
          startOffset={0.35}
          endTrim={0.55}
          crossfadeMs={1200}
        />
      )}

      {/* Ultra-light frosted mist & gentle falling snow (completely hidden when hideOverlay is active) */}
      <AnimatePresence>
        {!isHidden && (
          <motion.div
            key="snow-atmosphere"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.45 }}
            className="fixed inset-0 z-[1] pointer-events-none overflow-hidden"
          >
            {/* Very soft misty frost veil so video shines cleanly through */}
            <div className="absolute inset-0 bg-slate-900/12" />

            {/* Subtle drifting snow particles */}
            {SNOW_FLAKES.map((flake, idx) => (
              <span
                key={idx}
                style={{
                  left: flake.left,
                  width: `${flake.size}px`,
                  height: `${flake.size}px`,
                  animationDuration: flake.duration,
                  animationDelay: flake.delay,
                }}
                className="absolute top-0 rounded-full bg-white/75 blur-[0.8px] shadow-[0_0_8px_rgba(255,255,255,0.8)] animate-snow-drift"
              />
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Translucent Snow-Glass Stage Content */}
      <AnimatePresence mode="wait">
        {!isHidden && (
          <motion.div
            key="draw-overlay"
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.97 }}
            transition={{ duration: 0.4 }}
            className="relative z-10 w-full max-w-7xl px-4 sm:px-6 py-6 text-center flex flex-col items-center justify-center min-h-screen"
          >
            <AnimatePresence mode="wait">
              {/* READY PHASE */}
              {drawState.phase === 'READY' && (
                <motion.div
                  key="ready"
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -18 }}
                  className="flex flex-col items-center w-full"
                >
                  <div className="snow-pill inline-flex items-center gap-2.5 px-6 py-2 rounded-full text-white text-sm sm:text-base font-bold tracking-[0.28em] uppercase mb-5 snow-text-shadow">
                    <Snowflake className="w-4 h-4 text-sky-100" />
                    <span>LUCKY DRAW</span>
                    <Snowflake className="w-4 h-4 text-sky-100" />
                  </div>

                  {isPrizeWaiting ? (
                    <div className="snow-glass text-2xl sm:text-3xl text-white font-semibold mt-4 px-8 sm:px-12 py-8 rounded-[2rem] max-w-2xl w-full snow-text-shadow">
                      รอการเลือกรางวัลจากผู้ควบคุม...
                    </div>
                  ) : (
                    <>
                      <div
                        className={`inline-flex items-center gap-2.5 px-6 py-2 rounded-full font-bold text-lg sm:text-xl mb-4 snow-text-shadow ${
                          isSpecial
                            ? 'snow-glass-special text-amber-50'
                            : 'snow-pill text-white'
                        }`}
                      >
                        {isSpecial ? (
                          <Sparkles className="w-5 h-5 text-amber-200" />
                        ) : (
                          <Trophy className="w-5 h-5 text-sky-100" />
                        )}
                        <span>{getRoundBadgeText(drawState)}</span>
                      </div>

                      <h1 className="text-3xl sm:text-5xl md:text-6xl text-white font-black mb-3 tracking-wide snow-text-shadow">
                        {getHeadingTitle(drawState)}
                      </h1>

                      {drawState.drawMode === 'PRIZE' && drawState.prizeDescription && (
                        <p className="text-lg sm:text-2xl text-white/90 font-medium mb-4 snow-text-shadow">
                          {drawState.prizeDescription}
                        </p>
                      )}

                      {isSpecial && (
                        <p className="text-base sm:text-xl text-amber-100 font-semibold mb-4 snow-text-shadow">
                          สุ่มจากรายชื่อทั้งหมด (รวมผู้ที่ได้รางวัลปกติแล้ว • ไม่ซ้ำในรอบพิเศษ)
                        </p>
                      )}

                      <div
                        className={`w-full max-w-2xl h-40 sm:h-48 mt-4 rounded-[2rem] flex flex-col items-center justify-center ${
                          isSpecial ? 'snow-glass-special' : 'snow-glass'
                        }`}
                      >
                        <span className="text-4xl sm:text-6xl text-white/85 tracking-widest font-black snow-text-shadow">
                          ??? ??? ???
                        </span>
                        <div className="mt-3 inline-flex items-center gap-2 text-white/90 text-sm sm:text-base font-semibold snow-text-shadow">
                          <Users className="w-4 h-4 text-sky-100" />
                          <span>จำนวนที่จะสุ่มในรอบนี้: {drawState.drawCount} ท่าน</span>
                        </div>
                      </div>
                    </>
                  )}
                </motion.div>
              )}

              {/* COUNTDOWN PHASE */}
              {drawState.phase === 'COUNTDOWN' && (
                <motion.div
                  key={`countdown-${drawState.countdownValue}`}
                  initial={{ scale: 0.3, opacity: 0 }}
                  animate={{
                    scale: 1,
                    opacity: 1,
                    transition: { type: 'spring', stiffness: 220, damping: 14 },
                  }}
                  exit={{ scale: 1.75, opacity: 0, transition: { duration: 0.14 } }}
                  className="flex flex-col items-center"
                >
                  <div
                    className={`inline-flex items-center gap-2.5 px-7 py-2.5 rounded-full font-bold text-lg sm:text-2xl mb-6 snow-text-shadow ${
                      isSpecial ? 'snow-glass-special text-amber-50' : 'snow-glass text-white'
                    }`}
                  >
                    <span>{getRoundBadgeText(drawState)}</span>
                    <span className="opacity-60">•</span>
                    <span>{getHeadingTitle(drawState)}</span>
                  </div>

                  <div className="snow-glass w-60 h-60 sm:w-80 sm:h-80 rounded-full flex items-center justify-center">
                    <span className="text-[10rem] sm:text-[14rem] font-black text-white leading-none snow-text-shadow">
                      {drawState.countdownValue}
                    </span>
                  </div>
                </motion.div>
              )}

              {/* SHUFFLE & SUSPENSE PHASE */}
              {(drawState.phase === 'SHUFFLE' || drawState.phase === 'SUSPENSE') && (
                <motion.div
                  key="shuffle"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="flex flex-col items-center w-full"
                >
                  <div
                    className={`inline-flex items-center gap-2 px-6 py-2 rounded-full font-bold text-lg sm:text-xl mb-3 snow-text-shadow ${
                      isSpecial ? 'snow-glass-special text-amber-50' : 'snow-pill text-white'
                    }`}
                  >
                    {isSpecial ? (
                      <Sparkles className="w-5 h-5 text-amber-200" />
                    ) : (
                      <Snowflake className="w-5 h-5 text-sky-100" />
                    )}
                    <span>{getRoundBadgeText(drawState)}</span>
                    <span className="opacity-60">•</span>
                    <span>
                      {drawState.phase === 'SUSPENSE' ? 'กำลังลุ้นผู้โชคดี...' : 'กำลังสุ่มรายชื่อ...'}
                    </span>
                  </div>

                  <h2 className="text-2xl sm:text-4xl text-white font-black mb-6 snow-text-shadow">
                    {getHeadingTitle(drawState)}
                  </h2>

                  <div className={`grid w-full mx-auto ${getShuffleGridClass()}`}>
                    {Array.from({ length: visibleShuffleSlots }).map((_, idx) => {
                      const displayName =
                        shufflingNames[idx] ||
                        activePool[idx % Math.max(1, activePool.length)] ||
                        '...';
                      return (
                        <div
                          key={idx}
                          className={`rounded-2xl sm:rounded-[1.75rem] flex items-center justify-center overflow-hidden relative transition-all ${
                            isSpecial || drawState.phase === 'SUSPENSE'
                              ? 'snow-glass-special'
                              : 'snow-glass'
                          } ${visibleShuffleSlots === 1 ? 'h-44 sm:h-52 px-8' : 'h-20 sm:h-24 px-5'}`}
                        >
                          {visibleShuffleSlots > 1 && (
                            <span className="absolute left-4 text-xs sm:text-sm font-bold text-white bg-white/20 border border-white/40 px-2.5 py-1 rounded-full snow-text-shadow">
                              #{idx + 1}
                            </span>
                          )}
                          <span
                            className={`font-black text-white tracking-wide truncate snow-text-shadow ${
                              visibleShuffleSlots === 1
                                ? 'text-4xl sm:text-6xl md:text-[5rem]'
                                : 'text-xl sm:text-3xl pl-10'
                            }`}
                          >
                            {displayName}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {drawState.drawCount > visibleShuffleSlots && (
                    <div className="snow-pill mt-4 px-5 py-1.5 rounded-full text-white font-semibold text-sm snow-text-shadow">
                      + กำลังสุ่มทั้งหมด {drawState.drawCount} ท่านพร้อมกัน
                    </div>
                  )}
                </motion.div>
              )}

              {/* WINNER REVEAL PHASE */}
              {drawState.phase === 'WINNER' && (
                <motion.div
                  key={`winner-${drawState.roundType}-${drawState.roundNumber}-${winnerKey}`}
                  initial={{ scale: 0.94, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  className="flex flex-col items-center w-full"
                >
                  {/* Round & Type Frosted Pill Banner */}
                  <motion.div
                    initial={{ opacity: 0, y: -14 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="flex flex-wrap items-center justify-center gap-3 mb-4"
                  >
                    <div
                      className={`inline-flex items-center gap-2 px-6 py-2 rounded-full font-black text-lg sm:text-2xl snow-text-shadow ${
                        isSpecial ? 'snow-glass-special text-amber-50' : 'snow-glass text-white'
                      }`}
                    >
                      {isSpecial ? (
                        <Sparkles className="w-6 h-6 text-amber-200" />
                      ) : (
                        <Trophy className="w-6 h-6 text-sky-100" />
                      )}
                      <span>{getRoundBadgeText(drawState)}</span>
                    </div>

                    <div className="snow-pill inline-flex items-center gap-2 px-5 py-2 rounded-full text-white font-bold text-base sm:text-xl snow-text-shadow">
                      <span>{getHeadingTitle(drawState)}</span>
                      <span className="text-amber-100">({winnerCount} ท่าน)</span>
                    </div>
                  </motion.div>

                  {/* Translucent Snow-Glass Winners Grid */}
                  <div
                    className={`grid w-full mx-auto my-2 ${getWinnerGridClass()} ${
                      winnerCount > 18 ? 'max-h-[66vh] overflow-y-auto pr-1' : ''
                    }`}
                  >
                    {winners.map((w, idx) => (
                      <motion.div
                        key={`${w.id}-${idx}`}
                        initial={{ opacity: 0, scale: 0.88, y: 14 }}
                        animate={{
                          opacity: 1,
                          scale: 1,
                          y: 0,
                          transition: {
                            delay: Math.min(idx * 0.08, 0.8),
                            type: 'spring',
                            stiffness: 220,
                            damping: 20,
                          },
                        }}
                        className={`relative overflow-hidden rounded-2xl sm:rounded-3xl flex items-center ${
                          isSpecial ? 'snow-glass-special' : 'snow-glass'
                        } ${
                          winnerCount === 1
                            ? 'flex-col justify-center py-12 sm:py-16 px-8 text-center'
                            : winnerCount <= 10
                            ? 'justify-between py-4 px-5 sm:px-6 text-left gap-4'
                            : 'justify-between py-3 px-4 text-left gap-3'
                        }`}
                      >
                        {winnerCount === 1 ? (
                          <>
                            <div className="inline-flex items-center gap-2 px-4 py-1 rounded-full bg-white/20 border border-white/40 text-white font-mono text-base sm:text-xl font-bold mb-4 snow-text-shadow">
                              ID: {w.id}
                            </div>
                            <h1
                              className={`${getWinnerNameClass()} font-black text-white leading-tight snow-text-shadow`}
                            >
                              {w.name}
                            </h1>
                            {w.department && (
                              <p className="text-2xl sm:text-3xl text-white/95 font-bold mt-3 snow-text-shadow">
                                {w.department}
                              </p>
                            )}
                          </>
                        ) : (
                          <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                            <div
                              className={`shrink-0 rounded-xl font-black flex items-center justify-center border snow-text-shadow ${
                                winnerCount <= 10
                                  ? 'w-11 h-11 sm:w-12 sm:h-12 text-lg sm:text-xl'
                                  : 'w-9 h-9 text-sm'
                              } ${
                                isSpecial
                                  ? 'bg-amber-100/30 border-amber-100/70 text-amber-50'
                                  : 'bg-white/25 border-white/50 text-white'
                              }`}
                            >
                              {idx + 1}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div
                                className={`${getWinnerNameClass()} font-black text-white leading-snug truncate snow-text-shadow`}
                              >
                                {w.name}
                              </div>
                              <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm text-white/90 font-medium mt-0.5 snow-text-shadow">
                                <span className="font-mono font-bold">{w.id}</span>
                                {w.department && (
                                  <>
                                    <span className="opacity-50">•</span>
                                    <span className="truncate">{w.department}</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        )}
                      </motion.div>
                    ))}
                  </div>

                  <motion.div
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0, transition: { delay: 0.4 } }}
                    className="text-2xl sm:text-4xl md:text-5xl text-white font-black uppercase tracking-[0.18em] mt-4 snow-text-shadow"
                  >
                    {isSpecial ? '✦ SPECIAL CONGRATULATIONS ✦' : '❄ CONGRATULATIONS ❄'}
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Discreet Corner Toggle Button to Hide/Show Draw Overlay (Shows clearly on hover, invisible when hidden unless hovered) */}
      <button
        type="button"
        onClick={() => updateState({ hideOverlay: !isHidden })}
        title={isHidden ? 'แสดงหน้าจอการสุ่ม (คีย์ลัด H)' : 'ซ่อนหน้าจอการสุ่มเพื่อโชว์ VDO พื้นหลังล้วน (คีย์ลัด H)'}
        className={`fixed bottom-5 right-5 z-30 snow-pill inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs sm:text-sm font-semibold text-white snow-text-shadow transition-all duration-300 cursor-pointer ${
          isHidden
            ? 'opacity-0 hover:opacity-100 focus:opacity-100'
            : drawState.phase === 'READY'
            ? 'opacity-55 hover:opacity-100'
            : 'opacity-0 hover:opacity-100 focus:opacity-100'
        }`}
      >
        {isHidden ? (
          <>
            <Eye className="w-4 h-4" />
            <span>แสดงหน้าจอสุ่ม</span>
          </>
        ) : (
          <>
            <EyeOff className="w-4 h-4" />
            <span>ซ่อน UI โชว์ VDO</span>
          </>
        )}
      </button>
    </div>
  );
}
