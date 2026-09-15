'use client';
import { useEffect, useState, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import confetti from 'canvas-confetti';
import { useDrawState } from '@/lib/useDrawState';
import { dataService, Participant, Prize } from '@/lib/dataService';

export default function PresentationScreen() {
  const { drawState } = useDrawState();
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [currentPrize, setCurrentPrize] = useState<Prize | null>(null);
  const [winner, setWinner] = useState<Participant | null>(null);

  // Animation states
  const [shufflingName, setShufflingName] = useState('...');
  const shuffleIntervalParams = useRef<{ timer: NodeJS.Timeout | null, speed: number }>({ timer: null, speed: 50 });

  useEffect(() => {
    dataService.getParticipants().then(p => setParticipants(p));
    dataService.getPrizes().then(p => {
      if (drawState.currentPrizeId) {
        setCurrentPrize(p.find(x => x.id === drawState.currentPrizeId) || null);
      }
    });
  }, [drawState.currentPrizeId]);

  useEffect(() => {
    if (drawState.phase === 'WINNER' && drawState.winnerId) {
      const w = participants.find(p => p.id === drawState.winnerId);
      if (w) {
        setWinner(w);
        triggerConfetti();
      }
    } else {
      setWinner(null);
    }
  }, [drawState.phase, drawState.winnerId, participants]);

  useEffect(() => {
    if (drawState.phase === 'SHUFFLE' || drawState.phase === 'SUSPENSE') {
      if (participants.length > 0) {
        let speed = drawState.phase === 'SHUFFLE' ? 50 : 250;

        const tick = () => {
          const randomName = participants[Math.floor(Math.random() * participants.length)]?.name;
          setShufflingName(randomName || '...');
          shuffleIntervalParams.current.timer = setTimeout(tick, speed);
          if (drawState.phase === 'SUSPENSE') {
            speed += 50; // slowdown effect
          }
        };

        tick();
      }
    } else {
      if (shuffleIntervalParams.current.timer) {
        clearTimeout(shuffleIntervalParams.current.timer);
      }
    }
    return () => {
      if (shuffleIntervalParams.current.timer) {
        clearTimeout(shuffleIntervalParams.current.timer);
      }
    };
  }, [drawState.phase, participants]);

  const triggerConfetti = () => {
    const duration = 3000;
    const end = Date.now() + duration;

    const frame = () => {
      confetti({
        particleCount: 5,
        angle: 60,
        spread: 55,
        origin: { x: 0 },
        colors: ['#FF0055', '#FF5500', '#FFB300', '#FFFFFF']
      });
      confetti({
        particleCount: 5,
        angle: 120,
        spread: 55,
        origin: { x: 1 },
        colors: ['#FF0055', '#FF5500', '#FFB300', '#FFFFFF']
      });

      if (Date.now() < end) {
        requestAnimationFrame(frame);
      }
    };
    frame();
  };

  return (
    <div className="flex flex-col items-center justify-center min-h-screen overflow-hidden bg-gradient-to-br from-[#FF0055] via-[#FF5500] to-[#FF9E00] relative">
      <div className="absolute inset-0 bg-[url('https://www.transparenttextures.com/patterns/stardust.png')] opacity-20 mix-blend-color-burn"></div>

      {/* Background glow when winner */}
      <AnimatePresence>
        {drawState.phase === 'WINNER' && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 bg-white/20"
            style={{ mixBlendMode: 'overlay' }}
          />
        )}
      </AnimatePresence>

      <div className="z-10 w-full max-w-6xl px-4 text-center">
        <AnimatePresence mode="wait">

          {drawState.phase === 'READY' && (
            <motion.div
              key="ready"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="flex flex-col items-center"
            >
              <h2 className="text-2xl tracking-[0.4em] text-white/80 uppercase mb-4 font-black drop-shadow-md">LUCKY DRAW</h2>
              {currentPrize ? (
                <>
                  <h3 className="text-5xl text-white font-black mb-8 drop-shadow-lg tracking-wide">{currentPrize.name}</h3>
                  <div className="w-[600px] h-48 border border-white/40 rounded-[2rem] flex items-center justify-center bg-white/10 backdrop-blur-2xl shadow-[0_0_50px_rgba(255,255,255,0.2)]">
                    <span className="text-6xl text-white/60 tracking-widest font-black">??? ??? ???</span>
                  </div>
                </>
              ) : (
                <div className="text-3xl text-white/80 mt-12 bg-white/10 backdrop-blur-xl px-12 py-8 rounded-[2rem] border border-dashed border-white/50 shadow-lg">
                  รอการเลือกรางวัลจากผู้ควบคุม...
                </div>
              )}
            </motion.div>
          )}

          {drawState.phase === 'COUNTDOWN' && (
            <motion.div
              key={`countdown-${drawState.countdownValue}`}
              initial={{ scale: 0.2, opacity: 0 }}
              animate={{ scale: 1, opacity: 1, transition: { type: 'spring', stiffness: 200, damping: 10 } }}
              exit={{ scale: 2, opacity: 0, transition: { duration: 0.1 } }}
              className="text-[20rem] font-black text-white leading-none drop-shadow-[0_0_40px_rgba(255,255,255,0.6)]"
            >
              {drawState.countdownValue}
            </motion.div>
          )}

          {(drawState.phase === 'SHUFFLE' || drawState.phase === 'SUSPENSE') && (
            <motion.div
              key="shuffle"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="flex flex-col items-center"
            >
              <h3 className="text-4xl text-white font-black mb-12 drop-shadow-lg tracking-wide">{currentPrize?.name}</h3>
              <div className="w-full max-w-4xl h-48 border border-white/40 rounded-[2rem] flex items-center justify-center bg-white/10 backdrop-blur-2xl overflow-hidden relative shadow-[0_0_50px_rgba(255,255,255,0.2)]">

                {/* Visual fading edges for slot machine effect */}
                <div className="absolute top-0 w-full h-12 bg-gradient-to-b from-[#FF5500]/60 to-transparent z-10"></div>
                <div className="absolute bottom-0 w-full h-12 bg-gradient-to-t from-[#FF5500]/60 to-transparent z-10"></div>

                <h1 className="text-[5.5rem] font-black text-white tracking-wider truncate px-8 drop-shadow-2xl">
                  {shufflingName}
                </h1>
              </div>
            </motion.div>
          )}

          {drawState.phase === 'WINNER' && (
            <motion.div
              key="winner"
              initial={{ scale: 0.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="flex flex-col items-center"
            >
              <motion.div
                initial={{ opacity: 0, y: -20 }}
                animate={{ opacity: 1, y: 0, transition: { delay: 0.2 } }}
                className="flex items-center space-x-4 mb-2 text-white/90 text-2xl font-bold drop-shadow-lg"
              >
                <span>✦</span>
                <span>✦</span>
                <span>✦</span>
                <span className="tracking-[0.4em] font-light">WINNER</span>
                <span>✦</span>
                <span>✦</span>
                <span>✦</span>
              </motion.div>

              <motion.div
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1, transition: { delay: 0.5, type: 'spring' } }}
                className="w-full max-w-5xl py-14 px-8 border border-white/50 rounded-[3rem] flex flex-col items-center justify-center bg-white/10 backdrop-blur-3xl my-8 relative overflow-hidden shadow-[0_0_80px_rgba(255,255,255,0.4)]"
              >
                <div className="absolute inset-0 bg-white/5 animate-pulse"></div>
                <h1 className="text-[6rem] font-black text-white mb-2 z-10 leading-tight text-center drop-shadow-2xl">
                  {winner?.name || '...'}
                </h1>
                {winner?.department && (
                  <p className="text-3xl text-white/80 z-10 font-bold drop-shadow-lg">
                    {winner.department}
                  </p>
                )}
              </motion.div>

              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0, transition: { delay: 1 } }}
                className="text-5xl text-white font-black uppercase tracking-widest mt-4 drop-shadow-[0_0_20px_rgba(255,255,255,0.8)]"
              >
                🎉 CONGRATULATIONS 🎉
              </motion.div>
            </motion.div>
          )}

        </AnimatePresence>
      </div>
    </div>
  );
}
