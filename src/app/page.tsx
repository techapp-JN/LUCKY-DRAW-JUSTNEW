'use client';

import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import confetti from 'canvas-confetti';
import { Sparkles, Trophy, Users } from 'lucide-react';
import { useDrawState, type DrawState } from '@/lib/useDrawState';
import { dataService } from '@/lib/dataService';

function triggerConfetti(isSpecial: boolean): void {
  const duration = isSpecial ? 4200 : 3200;
  const end = Date.now() + duration;
  const colors = isSpecial
    ? ['#FDE047', '#F59E0B', '#FFFFFF', '#FF0055', '#FB923C']
    : ['#FF0055', '#FF5500', '#FFB300', '#FFFFFF'];

  const frame = () => {
    confetti({
      particleCount: isSpecial ? 7 : 5,
      angle: 60,
      spread: 60,
      origin: { x: 0, y: 0.7 },
      colors,
    });
    confetti({
      particleCount: isSpecial ? 7 : 5,
      angle: 120,
      spread: 60,
      origin: { x: 1, y: 0.7 },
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
  const { drawState } = useDrawState();
  const [fallbackNames, setFallbackNames] = useState<string[]>([]);
  const [shufflingNames, setShufflingNames] = useState<string[]>([]);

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

  // Trigger confetti whenever entering WINNER phase with winners
  const winnerKey = drawState.winners.map((w) => w.id).join(',');
  useEffect(() => {
    if (drawState.phase === 'WINNER' && winnerKey.length > 0) {
      triggerConfetti(drawState.roundType === 'SPECIAL');
    }
  }, [drawState.phase, drawState.roundType, drawState.roundNumber, winnerKey]);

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

  return (
    <div className="relative flex flex-col items-center justify-center min-h-screen overflow-hidden bg-gradient-to-br from-[#1A0515] via-[#2D0A18] to-[#1A0F05]">
      {/* Looping HNY Background Video */}
      <video
        autoPlay
        loop
        muted
        playsInline
        preload="auto"
        className="fixed inset-0 w-full h-full object-cover z-0 pointer-events-none"
      >
        <source src="/HNY.mp4" type="video/mp4" />
      </video>

      {/* Dark scrim for crisp projector legibility over video */}
      <div className="fixed inset-0 z-[1] bg-gradient-to-b from-black/45 via-black/30 to-black/55 pointer-events-none" />

      {/* Festive glow overlay on winner reveal */}
      <AnimatePresence>
        {drawState.phase === 'WINNER' && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className={`fixed inset-0 z-[2] pointer-events-none ${
              isSpecial
                ? 'bg-radial from-amber-400/25 via-transparent to-black/40'
                : 'bg-radial from-rose-500/20 via-transparent to-black/30'
            }`}
          />
        )}
      </AnimatePresence>

      {/* Main Content */}
      <div className="relative z-10 w-full max-w-7xl px-4 sm:px-6 py-6 text-center flex flex-col items-center justify-center min-h-screen">
        <AnimatePresence mode="wait">
          {/* READY PHASE */}
          {drawState.phase === 'READY' && (
            <motion.div
              key="ready"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="flex flex-col items-center w-full"
            >
              <div className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-black/45 backdrop-blur-md border border-white/25 text-white/95 text-sm sm:text-base font-bold tracking-[0.25em] uppercase mb-5 shadow-lg">
                <Sparkles className="w-4 h-4 text-amber-300" />
                <span>LUCKY DRAW</span>
                <Sparkles className="w-4 h-4 text-amber-300" />
              </div>

              {isPrizeWaiting ? (
                <div className="text-2xl sm:text-3xl text-white font-semibold mt-4 bg-black/45 backdrop-blur-xl px-8 sm:px-12 py-8 rounded-[2rem] border border-dashed border-white/40 shadow-2xl max-w-2xl w-full">
                  รอการเลือกรางวัลจากผู้ควบคุม...
                </div>
              ) : (
                <>
                  <div
                    className={`inline-flex items-center gap-2.5 px-6 py-2 rounded-full font-black text-lg sm:text-xl mb-4 shadow-xl border ${
                      isSpecial
                        ? 'bg-gradient-to-r from-amber-500/90 via-yellow-400/90 to-amber-500/90 text-slate-950 border-yellow-200'
                        : 'bg-white/15 backdrop-blur-md text-white border-white/35'
                    }`}
                  >
                    {isSpecial ? <Sparkles className="w-5 h-5" /> : <Trophy className="w-5 h-5 text-amber-300" />}
                    <span>{getRoundBadgeText(drawState)}</span>
                  </div>

                  <h1 className="text-3xl sm:text-5xl md:text-6xl text-white font-black mb-3 drop-shadow-[0_4px_24px_rgba(0,0,0,0.8)] tracking-wide">
                    {getHeadingTitle(drawState)}
                  </h1>

                  {drawState.drawMode === 'PRIZE' && drawState.prizeDescription && (
                    <p className="text-lg sm:text-2xl text-white/85 font-medium mb-4 drop-shadow">
                      {drawState.prizeDescription}
                    </p>
                  )}

                  {isSpecial && (
                    <p className="text-base sm:text-xl text-amber-200 font-semibold mb-4 drop-shadow">
                      สุ่มจากรายชื่อทั้งหมด (รวมผู้ที่เคยได้รับรางวัลแล้วสามารถได้ซ้ำได้)
                    </p>
                  )}

                  <div
                    className={`w-full max-w-2xl h-40 sm:h-48 mt-4 rounded-[2rem] flex flex-col items-center justify-center bg-black/40 backdrop-blur-2xl border shadow-2xl ${
                      isSpecial
                        ? 'border-amber-300/70 shadow-[0_0_60px_rgba(251,191,36,0.35)]'
                        : 'border-white/35 shadow-[0_0_50px_rgba(255,255,255,0.2)]'
                    }`}
                  >
                    <span className="text-4xl sm:text-6xl text-white/75 tracking-widest font-black drop-shadow">
                      ??? ??? ???
                    </span>
                    <div className="mt-3 inline-flex items-center gap-2 text-white/80 text-sm sm:text-base font-semibold">
                      <Users className="w-4 h-4 text-amber-300" />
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
              initial={{ scale: 0.25, opacity: 0 }}
              animate={{ scale: 1, opacity: 1, transition: { type: 'spring', stiffness: 220, damping: 12 } }}
              exit={{ scale: 1.9, opacity: 0, transition: { duration: 0.12 } }}
              className="flex flex-col items-center"
            >
              <div
                className={`inline-flex items-center gap-2 px-6 py-2 rounded-full font-black text-lg sm:text-2xl mb-6 border shadow-xl ${
                  isSpecial
                    ? 'bg-gradient-to-r from-amber-500 to-yellow-400 text-slate-950 border-yellow-100'
                    : 'bg-black/50 backdrop-blur-md text-white border-white/30'
                }`}
              >
                <span>{getRoundBadgeText(drawState)}</span>
                <span>•</span>
                <span>{getHeadingTitle(drawState)}</span>
              </div>

              <div className="text-[12rem] sm:text-[16rem] md:text-[20rem] font-black text-white leading-none drop-shadow-[0_0_50px_rgba(255,215,0,0.75)]">
                {drawState.countdownValue}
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
                className={`inline-flex items-center gap-2 px-6 py-2 rounded-full font-black text-lg sm:text-xl mb-3 border shadow-xl ${
                  isSpecial
                    ? 'bg-gradient-to-r from-amber-500 to-yellow-400 text-slate-950 border-yellow-100'
                    : 'bg-black/50 backdrop-blur-md text-white border-white/35'
                }`}
              >
                {isSpecial ? <Sparkles className="w-5 h-5" /> : <Trophy className="w-5 h-5 text-amber-300" />}
                <span>{getRoundBadgeText(drawState)}</span>
                <span>•</span>
                <span>{drawState.phase === 'SUSPENSE' ? 'กำลังลุ้นผู้โชคดี...' : 'กำลังสุ่มรายชื่อ...'}</span>
              </div>

              <h2 className="text-2xl sm:text-4xl text-white font-black mb-6 drop-shadow-[0_4px_20px_rgba(0,0,0,0.85)]">
                {getHeadingTitle(drawState)}
              </h2>

              <div className={`grid w-full mx-auto ${getShuffleGridClass()}`}>
                {Array.from({ length: visibleShuffleSlots }).map((_, idx) => {
                  const displayName = shufflingNames[idx] || activePool[idx % Math.max(1, activePool.length)] || '...';
                  return (
                    <div
                      key={idx}
                      className={`rounded-2xl sm:rounded-[1.75rem] flex items-center justify-center bg-black/50 backdrop-blur-2xl overflow-hidden relative border transition-all ${
                        visibleShuffleSlots === 1 ? 'h-44 sm:h-52 px-8' : 'h-20 sm:h-24 px-5'
                      } ${
                        drawState.phase === 'SUSPENSE'
                          ? 'border-amber-300/90 shadow-[0_0_40px_rgba(251,191,36,0.45)]'
                          : 'border-white/35 shadow-[0_0_30px_rgba(255,255,255,0.2)]'
                      }`}
                    >
                      {visibleShuffleSlots > 1 && (
                        <span className="absolute left-4 text-xs sm:text-sm font-black text-amber-300/90 bg-white/10 px-2.5 py-1 rounded-full">
                          #{idx + 1}
                        </span>
                      )}
                      <span
                        className={`font-black text-white tracking-wide truncate drop-shadow-2xl ${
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
                <div className="mt-4 px-4 py-1.5 rounded-full bg-black/50 backdrop-blur-md text-amber-200 font-bold text-sm border border-amber-300/40">
                  + กำลังสุ่มทั้งหมด {drawState.drawCount} ท่านพร้อมกัน
                </div>
              )}
            </motion.div>
          )}

          {/* WINNER REVEAL PHASE */}
          {drawState.phase === 'WINNER' && (
            <motion.div
              key={`winner-${drawState.roundType}-${drawState.roundNumber}-${winnerKey}`}
              initial={{ scale: 0.92, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="flex flex-col items-center w-full"
            >
              {/* Round & Type Banner */}
              <motion.div
                initial={{ opacity: 0, y: -16 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex flex-wrap items-center justify-center gap-3 mb-3"
              >
                <div
                  className={`inline-flex items-center gap-2 px-6 py-2 rounded-full font-black text-lg sm:text-2xl shadow-2xl border ${
                    isSpecial
                      ? 'bg-gradient-to-r from-amber-500 via-yellow-300 to-amber-500 text-slate-950 border-yellow-100 shadow-[0_0_35px_rgba(251,191,36,0.6)]'
                      : 'bg-gradient-to-r from-[#FF0055] via-[#FF5500] to-[#FFB300] text-white border-white/40'
                  }`}
                >
                  {isSpecial ? <Sparkles className="w-6 h-6" /> : <Trophy className="w-6 h-6" />}
                  <span>{getRoundBadgeText(drawState)}</span>
                </div>

                <div className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-black/55 backdrop-blur-md text-white font-bold text-base sm:text-xl border border-white/30">
                  <span>{getHeadingTitle(drawState)}</span>
                  <span className="text-amber-300">({winnerCount} ท่าน)</span>
                </div>
              </motion.div>

              {/* Winners Grid (Supports 1, 10, or any N winners cleanly!) */}
              <div
                className={`grid w-full mx-auto my-3 ${getWinnerGridClass()} ${
                  winnerCount > 18 ? 'max-h-[66vh] overflow-y-auto pr-1' : ''
                }`}
              >
                {winners.map((w, idx) => (
                  <motion.div
                    key={`${w.id}-${idx}`}
                    initial={{ opacity: 0, scale: 0.85, y: 16 }}
                    animate={{
                      opacity: 1,
                      scale: 1,
                      y: 0,
                      transition: {
                        delay: Math.min(idx * 0.08, 0.8),
                        type: 'spring',
                        stiffness: 220,
                        damping: 18,
                      },
                    }}
                    className={`relative overflow-hidden rounded-2xl sm:rounded-3xl bg-black/55 backdrop-blur-2xl border flex items-center shadow-2xl ${
                      winnerCount === 1
                        ? 'flex-col justify-center py-12 sm:py-16 px-8 text-center'
                        : winnerCount <= 10
                        ? 'justify-between py-4 px-5 sm:px-6 text-left gap-4'
                        : 'justify-between py-3 px-4 text-left gap-3'
                    } ${
                      isSpecial
                        ? 'border-amber-300/80 shadow-[0_0_40px_rgba(251,191,36,0.35)]'
                        : 'border-white/40 shadow-[0_0_35px_rgba(255,255,255,0.2)]'
                    }`}
                  >
                    {winnerCount === 1 ? (
                      <>
                        <div className="inline-flex items-center gap-2 px-4 py-1 rounded-full bg-white/15 text-amber-200 font-mono text-base sm:text-xl font-bold mb-4">
                          ID: {w.id}
                        </div>
                        <h1 className={`${getWinnerNameClass()} font-black text-white leading-tight drop-shadow-2xl`}>
                          {w.name}
                        </h1>
                        {w.department && (
                          <p className="text-2xl sm:text-3xl text-amber-200 font-bold mt-3 drop-shadow">
                            {w.department}
                          </p>
                        )}
                      </>
                    ) : (
                      <>
                        <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                          <div
                            className={`shrink-0 rounded-xl font-black flex items-center justify-center ${
                              winnerCount <= 10 ? 'w-11 h-11 sm:w-12 sm:h-12 text-lg sm:text-xl' : 'w-9 h-9 text-sm'
                            } ${
                              isSpecial
                                ? 'bg-gradient-to-br from-amber-300 to-yellow-500 text-slate-950'
                                : 'bg-gradient-to-br from-[#FF0055] to-[#FF5500] text-white'
                            }`}
                          >
                            {idx + 1}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className={`${getWinnerNameClass()} font-black text-white leading-snug truncate drop-shadow`}>
                              {w.name}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm text-white/80 font-medium mt-0.5">
                              <span className="font-mono text-amber-300 font-bold">{w.id}</span>
                              {w.department && (
                                <>
                                  <span className="text-white/40">•</span>
                                  <span className="truncate">{w.department}</span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      </>
                    )}
                  </motion.div>
                ))}
              </div>

              <motion.div
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0, transition: { delay: 0.45 } }}
                className="text-2xl sm:text-4xl md:text-5xl text-white font-black uppercase tracking-widest mt-3 drop-shadow-[0_0_24px_rgba(255,215,0,0.85)]"
              >
                {isSpecial ? '⭐ SPECIAL WINNER CONGRATULATIONS ⭐' : '🎉 CONGRATULATIONS 🎉'}
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
