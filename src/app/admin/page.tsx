'use client';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import Papa from 'papaparse';
import {
    Play,
    RotateCcw,
    MonitorPlay,
    Users,
    Gift,
    Trash2,
    Trophy,
    ArrowRightCircle,
    PlusCircle,
    Sparkles,
    FileSpreadsheet,
    Download,
    Printer,
    Hash,
    CheckCircle2,
    AlertCircle,
    Database,
    X,
} from 'lucide-react';
import { useDrawState, type WinnerSnapshot } from '@/lib/useDrawState';
import {
    dataService,
    type DrawLog,
    type DrawMode,
    type Participant,
    type ParticipantImportRow,
    type Prize,
    type RoundType,
} from '@/lib/dataService';

type AdminTab = 'CONTROL' | 'REPORT' | 'PARTICIPANTS' | 'PRIZES';
type ToastState = { type: 'success' | 'error' | 'info'; message: string } | null;

type RoundSummaryGroup = {
    key: string;
    roundType: RoundType;
    roundNumber: number;
    drawMode: DrawMode;
    prizeName: string | null;
    drawnAt: string;
    logs: DrawLog[];
};

const QUICK_COUNTS = [1, 3, 5, 10, 15, 20];

function pickRandomUnique<T>(pool: T[], count: number): T[] {
    const copy = [...pool];
    const limit = Math.min(count, copy.length);
    for (let i = 0; i < limit; i++) {
        const j = i + Math.floor(Math.random() * (copy.length - i));
        const temp = copy[i];
        copy[i] = copy[j];
        copy[j] = temp;
    }
    return copy.slice(0, limit);
}

function formatDateTime(iso: string): string {
    try {
        return new Date(iso).toLocaleString('th-TH', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
        });
    } catch {
        return iso;
    }
}

function escapeCsvCell(value: string | number | null | undefined): string {
    const str = value == null ? '' : String(value);
    if (/[",\n\r]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}

function formatRoundDisplay(roundType: RoundType, roundNumber: number): string {
    return roundType === 'SPECIAL' ? `รอบพิเศษ ครั้งที่ ${roundNumber}` : `รอบที่ ${roundNumber}`;
}

export default function AdminDashboard() {
    const { drawState, updateState } = useDrawState();
    const [participants, setParticipants] = useState<Participant[]>([]);
    const [prizes, setPrizes] = useState<Prize[]>([]);
    const [drawLogs, setDrawLogs] = useState<DrawLog[]>([]);
    const [activeTab, setActiveTab] = useState<AdminTab>('CONTROL');

    // Control settings (Default: COUNT mode — ไม่ระบุของรางวัล เน้นระบุจำนวนคน)
    const [drawMode, setDrawMode] = useState<DrawMode>('COUNT');
    const [countModeAmount, setCountModeAmount] = useState<number>(10);
    const [countModeNote, setCountModeNote] = useState<string>('');
    const [prizeDrawAmount, setPrizeDrawAmount] = useState<number>(1);
    const [selectedPrizeId, setSelectedPrizeId] = useState<string>('');
    const [isDrawing, setIsDrawing] = useState<boolean>(false);

    // Report filters
    const [reportTypeFilter, setReportTypeFilter] = useState<'ALL' | RoundType>('ALL');
    const [reportRoundFilter, setReportRoundFilter] = useState<string>('ALL');
    const [reportViewMode, setReportViewMode] = useState<'TABLE' | 'GROUPED'>('TABLE');

    // Prize creation & inline amount drafts
    const [newPrize, setNewPrize] = useState({ name: '', description: '', total_amount: 1 });
    const [prizeAmountDrafts, setPrizeAmountDrafts] = useState<Record<string, string>>({});

    // Inline status notification (replaces debug alerts)
    const [toast, setToast] = useState<ToastState>(null);

    // Active draw timers for reliable cancellation & unmount cleanup
    const timersRef = useRef<{
        intervalId: ReturnType<typeof setInterval> | null;
        timeoutIds: Array<ReturnType<typeof setTimeout>>;
    }>({
        intervalId: null,
        timeoutIds: [],
    });

    const showToast = useCallback((type: 'success' | 'error' | 'info', message: string) => {
        setToast({ type, message });
    }, []);

    const clearDrawTimers = useCallback(() => {
        if (timersRef.current.intervalId !== null) {
            clearInterval(timersRef.current.intervalId);
            timersRef.current.intervalId = null;
        }
        for (const id of timersRef.current.timeoutIds) {
            clearTimeout(id);
        }
        timersRef.current.timeoutIds = [];
    }, []);

    useEffect(() => {
        return () => {
            clearDrawTimers();
        };
    }, [clearDrawTimers]);

    const refreshData = useCallback(async () => {
        try {
            const [p, pr, logs] = await Promise.all([
                dataService.getParticipants(),
                dataService.getPrizes(),
                dataService.getDrawLogs(),
            ]);
            setParticipants(p);
            setPrizes(pr);
            setDrawLogs(logs);
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลได้';
            showToast('error', `โหลดข้อมูลไม่สำเร็จ: ${msg}`);
        }
    }, [showToast]);

    useEffect(() => {
        let cancelled = false;
        Promise.all([
            dataService.getParticipants(),
            dataService.getPrizes(),
            dataService.getDrawLogs(),
        ])
            .then(([p, pr, logs]) => {
                if (cancelled) return;
                setParticipants(p);
                setPrizes(pr);
                setDrawLogs(logs);
            })
            .catch((err) => {
                if (cancelled) return;
                const msg = err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลได้';
                setToast({ type: 'error', message: `โหลดข้อมูลไม่สำเร็จ: ${msg}` });
            });
        return () => {
            cancelled = true;
        };
    }, [activeTab]);

    // Derived stats
    const activeParticipants = useMemo(
        () => participants.filter((p) => p.status === 'Active'),
        [participants]
    );
    const activeCount = activeParticipants.length;

    const { normalRoundCount, specialRoundCount, nextNormalRound, nextSpecialRound } = useMemo(() => {
        const normalSet = new Set<number>();
        const specialSet = new Set<number>();
        let maxNormal = 0;
        let maxSpecial = 0;
        for (const log of drawLogs) {
            if (log.round_type === 'SPECIAL') {
                specialSet.add(log.round_number);
                if (log.round_number > maxSpecial) maxSpecial = log.round_number;
            } else {
                normalSet.add(log.round_number);
                if (log.round_number > maxNormal) maxNormal = log.round_number;
            }
        }
        return {
            normalRoundCount: normalSet.size,
            specialRoundCount: specialSet.size,
            nextNormalRound: maxNormal + 1,
            nextSpecialRound: maxSpecial + 1,
        };
    }, [drawLogs]);

    // Count special wins per participant for clear badges in Participants tab
    const specialWinsByParticipant = useMemo(() => {
        const counts = new Map<string, number>();
        for (const log of drawLogs) {
            if (log.round_type === 'SPECIAL') {
                counts.set(log.participant_id, (counts.get(log.participant_id) || 0) + 1);
            }
        }
        return counts;
    }, [drawLogs]);

    const normalRoundByParticipant = useMemo(() => {
        const map = new Map<string, number>();
        for (const log of drawLogs) {
            if (log.round_type === 'NORMAL' && !map.has(log.participant_id)) {
                map.set(log.participant_id, log.round_number);
            }
        }
        return map;
    }, [drawLogs]);

    // Group draw logs by round for Recent Rounds sidebar & Grouped Report view
    const roundGroups = useMemo<RoundSummaryGroup[]>(() => {
        const map = new Map<string, RoundSummaryGroup>();
        for (const log of drawLogs) {
            const key = `${log.round_type}-${log.round_number}`;
            const existing = map.get(key);
            if (existing) {
                existing.logs.push(log);
            } else {
                map.set(key, {
                    key,
                    roundType: log.round_type,
                    roundNumber: log.round_number,
                    drawMode: log.draw_mode,
                    prizeName: log.prize_name || null,
                    drawnAt: log.drawn_at,
                    logs: [log],
                });
            }
        }
        return Array.from(map.values()).sort(
            (a, b) => new Date(b.drawnAt).getTime() - new Date(a.drawnAt).getTime()
        );
    }, [drawLogs]);

    const filteredReportLogs = useMemo(() => {
        return drawLogs.filter((log) => {
            if (reportTypeFilter !== 'ALL' && log.round_type !== reportTypeFilter) {
                return false;
            }
            if (reportRoundFilter !== 'ALL') {
                const key = `${log.round_type}-${log.round_number}`;
                if (key !== reportRoundFilter) return false;
            }
            return true;
        });
    }, [drawLogs, reportTypeFilter, reportRoundFilter]);

    const filteredRoundGroups = useMemo(() => {
        return roundGroups.filter((group) => {
            if (reportTypeFilter !== 'ALL' && group.roundType !== reportTypeFilter) {
                return false;
            }
            if (reportRoundFilter !== 'ALL' && group.key !== reportRoundFilter) {
                return false;
            }
            return true;
        });
    }, [roundGroups, reportTypeFilter, reportRoundFilter]);

    const effectivePrizeId = selectedPrizeId || drawState.currentPrizeId || '';
    const currentPrize = useMemo(
        () => prizes.find((p) => p.id === effectivePrizeId) || null,
        [prizes, effectivePrizeId]
    );
    const remainingInPrize = currentPrize
        ? Math.max(0, currentPrize.total_amount - currentPrize.drawn_amount)
        : 0;

    // Sync Presentation Screen when Admin changes mode or preview settings
    const handleModeSwitch = (mode: DrawMode) => {
        if (isDrawing) return;
        setDrawMode(mode);
        if (mode === 'COUNT') {
            updateState({
                phase: 'READY',
                drawMode: 'COUNT',
                roundType: 'NORMAL',
                roundNumber: nextNormalRound,
                drawCount: Math.max(1, countModeAmount),
                currentPrizeId: null,
                prizeName: countModeNote.trim() || null,
                prizeDescription: null,
                winners: [],
            });
        } else {
            updateState({
                phase: 'READY',
                drawMode: 'PRIZE',
                roundType: 'NORMAL',
                roundNumber: nextNormalRound,
                drawCount: Math.max(1, prizeDrawAmount),
                currentPrizeId: currentPrize?.id || null,
                prizeName: currentPrize?.name || null,
                prizeDescription: currentPrize?.description || null,
                winners: [],
            });
        }
    };

    const handleCountAmountChange = (nextVal: number) => {
        const safe = Math.max(1, Math.floor(nextVal) || 1);
        setCountModeAmount(safe);
        if (!isDrawing && drawMode === 'COUNT') {
            updateState({
                phase: 'READY',
                drawMode: 'COUNT',
                roundType: 'NORMAL',
                roundNumber: nextNormalRound,
                drawCount: safe,
                prizeName: countModeNote.trim() || null,
                winners: [],
            });
        }
    };

    const handlePrizeSelect = (prizeId: string) => {
        if (isDrawing) return;
        setSelectedPrizeId(prizeId);
        const found = prizes.find((p) => p.id === prizeId) || null;
        const remaining = found ? Math.max(1, found.total_amount - found.drawn_amount) : 1;
        const clampedAmount = Math.min(Math.max(1, prizeDrawAmount), remaining);
        setPrizeDrawAmount(clampedAmount);

        updateState({
            phase: 'READY',
            drawMode: 'PRIZE',
            roundType: 'NORMAL',
            roundNumber: nextNormalRound,
            drawCount: clampedAmount,
            currentPrizeId: found ? found.id : null,
            prizeName: found ? found.name : null,
            prizeDescription: found ? found.description : null,
            winners: [],
        });
    };

    const handleCancelOrResetScreen = () => {
        const wasDrawing = isDrawing;
        clearDrawTimers();
        setIsDrawing(false);

        updateState({
            phase: 'READY',
            drawMode,
            roundType: 'NORMAL',
            roundNumber: nextNormalRound,
            drawCount: drawMode === 'COUNT' ? Math.max(1, countModeAmount) : Math.max(1, prizeDrawAmount),
            currentPrizeId: drawMode === 'PRIZE' ? (currentPrize?.id || null) : null,
            prizeName:
                drawMode === 'PRIZE'
                    ? (currentPrize?.name || null)
                    : (countModeNote.trim() || null),
            prizeDescription: drawMode === 'PRIZE' ? (currentPrize?.description || null) : null,
            winners: [],
            shufflePool: [],
            countdownValue: 3,
        });

        if (wasDrawing) {
            showToast('info', 'ยกเลิกการสุ่มกลางคันเรียบร้อย (ไม่มีการบันทึกผู้โชคดี)');
        } else {
            showToast('info', 'รีเซ็ตหน้าจอแสดงผลกลับสู่สถานะพร้อมสุ่มแล้ว');
        }
    };

    const startDrawSequence = (roundType: RoundType) => {
        if (isDrawing) return;

        const targetMode = drawMode;
        const requestedCount = targetMode === 'COUNT' ? Math.max(1, countModeAmount) : Math.max(1, prizeDrawAmount);

        if (targetMode === 'PRIZE') {
            if (!currentPrize) {
                showToast('error', 'กรุณาเลือกของรางวัลก่อนเริ่มสุ่ม');
                return;
            }
            if (remainingInPrize <= 0) {
                showToast('error', 'ของรางวัลนี้ถูกสุ่มครบจำนวนแล้ว กรุณาเลือกรางวัลอื่นหรือเพิ่มจำนวน');
                return;
            }
            if (requestedCount > remainingInPrize) {
                showToast('error', `รางวัลนี้เหลือเพียง ${remainingInPrize} ชิ้น กรุณาระบุจำนวนไม่เกิน ${remainingInPrize}`);
                return;
            }
        }

        // Pool selection:
        // NORMAL = Active participants only (ยังไม่เคยได้รางวัลรอบปกติ)
        // SPECIAL = ALL participants (รวมทุกคน รวมถึงคนที่เคยได้รางวัลไปแล้วก็สามารถได้ซ้ำได้!)
        const candidatePool = roundType === 'SPECIAL' ? participants : activeParticipants;

        if (candidatePool.length === 0) {
            showToast(
                'error',
                roundType === 'SPECIAL'
                    ? 'ยังไม่มีรายชื่อผู้เข้าร่วมในระบบ กรุณาอัปโหลด CSV ก่อน'
                    : 'ไม่มีผู้เข้าร่วมที่เหลือสำหรับรอบปกติแล้ว (สามารถใช้ปุ่มสุ่มรอบพิเศษเพื่อสุ่มจากทั้งหมดได้)'
            );
            return;
        }

        if (requestedCount > candidatePool.length) {
            showToast(
                'error',
                roundType === 'SPECIAL'
                    ? `จำนวนที่ต้องการสุ่ม (${requestedCount} คน) มากกว่าจำนวนผู้เข้าร่วมทั้งหมด (${candidatePool.length} คน)`
                    : `เหลือผู้ที่ยังไม่เคยได้รางวัล ${candidatePool.length} คน (คุณระบุ ${requestedCount} คน) — กรุณาลดจำนวน หรือกดปุ่ม "สุ่มรอบพิเศษ" เพื่อสุ่มจากทั้งหมด`
            );
            return;
        }

        const pickedParticipants = pickRandomUnique(candidatePool, requestedCount);
        const winnerSnapshots: WinnerSnapshot[] = pickedParticipants.map((p) => ({
            id: p.id,
            name: p.name,
            department: p.department,
        }));

        // Cap shufflePool sent over broadcast to 150 names for crisp realtime performance
        const shufflePool = pickRandomUnique(candidatePool, Math.min(candidatePool.length, 150)).map(
            (p) => p.name
        );

        const targetRoundNumber = roundType === 'SPECIAL' ? nextSpecialRound : nextNormalRound;
        const targetPrizeId = targetMode === 'PRIZE' && currentPrize ? currentPrize.id : null;
        const targetPrizeName =
            targetMode === 'PRIZE' && currentPrize
                ? currentPrize.name
                : countModeNote.trim() || null;
        const targetPrizeDescription =
            targetMode === 'PRIZE' && currentPrize ? currentPrize.description : null;

        clearDrawTimers();
        setIsDrawing(true);

        // Phase 1: COUNTDOWN (3 -> 2 -> 1)
        updateState({
            phase: 'COUNTDOWN',
            drawMode: targetMode,
            roundType,
            roundNumber: targetRoundNumber,
            drawCount: pickedParticipants.length,
            currentPrizeId: targetPrizeId,
            prizeName: targetPrizeName,
            prizeDescription: targetPrizeDescription,
            winners: [],
            shufflePool,
            countdownValue: 3,
        });

        let cnt = 3;
        timersRef.current.intervalId = setInterval(() => {
            cnt -= 1;
            if (cnt > 0) {
                updateState({ countdownValue: cnt });
                return;
            }

            if (timersRef.current.intervalId !== null) {
                clearInterval(timersRef.current.intervalId);
                timersRef.current.intervalId = null;
            }

            // Phase 2: SHUFFLE
            updateState({ phase: 'SHUFFLE' });

            const suspenseTimer = setTimeout(() => {
                // Phase 3: SUSPENSE
                updateState({ phase: 'SUSPENSE' });

                const revealTimer = setTimeout(async () => {
                    try {
                        const result = await dataService.recordDrawRound({
                            winners: pickedParticipants,
                            roundType,
                            drawMode: targetMode,
                            prizeId: targetPrizeId,
                            prizeName: targetPrizeName,
                        });

                        // Phase 4: WINNER
                        updateState({
                            phase: 'WINNER',
                            roundNumber: result.roundNumber || targetRoundNumber,
                            winners: winnerSnapshots,
                        });

                        await refreshData();
                        showToast(
                            'success',
                            `บันทึกผล ${formatRoundDisplay(roundType, result.roundNumber || targetRoundNumber)} เรียบร้อย (${pickedParticipants.length} ท่าน)`
                        );
                    } catch (err) {
                        const msg = err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการบันทึกผล';
                        showToast('error', `บันทึกผลไม่สำเร็จ: ${msg}`);
                        updateState({ phase: 'READY', winners: [] });
                    } finally {
                        clearDrawTimers();
                        setIsDrawing(false);
                    }
                }, 3200);

                timersRef.current.timeoutIds.push(revealTimer);
            }, 2600);

            timersRef.current.timeoutIds.push(suspenseTimer);
        }, 1000);
    };

    const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        Papa.parse<Record<string, string>>(file, {
            header: true,
            skipEmptyLines: true,
            transformHeader: (header) => header.replace(/^\uFEFF/, '').toLowerCase().trim(),
            complete: async (results) => {
                const rows: ParticipantImportRow[] = results.data
                    .filter((row) => Boolean(row.id && row.name))
                    .map((row) => ({
                        id: String(row.id).trim(),
                        name: String(row.name).trim(),
                        department: row.department ? String(row.department).trim() : '',
                        category: row.category ? String(row.category).trim() : '',
                    }));

                if (rows.length === 0) {
                    showToast('error', 'ไม่พบข้อมูลที่ถูกต้องใน CSV (กรุณาตรวจสอบหัวตาราง id, name)');
                    return;
                }

                try {
                    const importedCount = await dataService.importParticipants(rows);
                    await refreshData();
                    showToast('success', `นำเข้ารายชื่อสำเร็จ ${importedCount} คน`);
                } catch (err) {
                    const msg = err instanceof Error ? err.message : 'นำเข้ารายชื่อไม่สำเร็จ';
                    showToast('error', `เกิดข้อผิดพลาดตอนนำเข้า CSV: ${msg}`);
                }
            },
            error: (err) => {
                showToast('error', `อ่านไฟล์ CSV ไม่สำเร็จ: ${err.message}`);
            },
        });

        e.target.value = '';
    };

    const handleExportReportCsv = () => {
        if (filteredReportLogs.length === 0) {
            showToast('info', 'ยังไม่มีข้อมูลรายงานให้ส่งออก');
            return;
        }

        const headers = [
            'ลำดับ',
            'รอบที่',
            'ประเภทรอบ',
            'โหมดการสุ่ม',
            'ของรางวัล / หมายเหตุ',
            'รหัสผู้เข้าร่วม',
            'ชื่อ-นามสกุล',
            'แผนก',
            'เวลาที่สุ่ม',
        ];

        // Sort chronologically (oldest first) for clean Excel reporting
        const chronological = [...filteredReportLogs].sort(
            (a, b) => new Date(a.drawn_at).getTime() - new Date(b.drawn_at).getTime()
        );

        const rows = chronological.map((log, idx) => [
            idx + 1,
            formatRoundDisplay(log.round_type, log.round_number),
            log.round_type === 'SPECIAL' ? 'รอบพิเศษ (สุ่มทั้งหมด/ซ้ำได้)' : 'รอบปกติ',
            log.draw_mode === 'PRIZE' ? 'แบบระบุของรางวัล' : 'แบบไม่ระบุของรางวัล (ระบุจำนวนคน)',
            log.prize_name || (log.round_type === 'SPECIAL' ? 'รางวัลพิเศษ' : 'ไม่ระบุของรางวัล'),
            log.participant_id,
            log.participant_name,
            log.participant_department || '',
            formatDateTime(log.drawn_at),
        ]);

        const csvString =
            '\uFEFF' +
            [headers, ...rows]
                .map((row) => row.map((cell) => escapeCsvCell(cell)).join(','))
                .join('\r\n');

        const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        const dateStamp = new Date().toISOString().slice(0, 10);
        link.href = url;
        link.download = `luckydraw_report_${dateStamp}.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        showToast('success', `ส่งออกรายงานสำเร็จ (${chronological.length} รายการ)`);
    };

    const handleDownloadTemplate = () => {
        const csvContent =
            '\uFEFFid,name,department\r\n001,สมชาย ใจดี,IT\r\n002,สมหญิง รักดี,HR\r\n003,วิชัย ทองดี,Finance';
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'participants_template.csv';
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
    };

    const handleAddPrize = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!newPrize.name.trim()) {
            showToast('error', 'กรุณาระบุชื่อของรางวัล');
            return;
        }
        try {
            await dataService.addPrize(newPrize);
            setNewPrize({ name: '', description: '', total_amount: 1 });
            await refreshData();
            showToast('success', 'เพิ่มของรางวัลเรียบร้อยแล้ว');
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'เพิ่มรางวัลไม่สำเร็จ';
            showToast('error', `เพิ่มของรางวัลไม่สำเร็จ: ${msg}`);
        }
    };

    const handleCommitPrizeAmount = async (prize: Prize) => {
        const draft = prizeAmountDrafts[prize.id];
        if (draft === undefined) return;
        const parsed = Math.max(1, parseInt(draft, 10) || 1);
        setPrizeAmountDrafts((prev) => {
            const copy = { ...prev };
            delete copy[prize.id];
            return copy;
        });
        if (parsed === prize.total_amount) return;
        try {
            await dataService.updatePrizeAmount(prize.id, parsed);
            await refreshData();
            showToast('success', `อัปเดตจำนวนรางวัล "${prize.name}" เป็น ${parsed} เรียบร้อย`);
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'อัปเดตไม่สำเร็จ';
            showToast('error', `อัปเดตจำนวนรางวัลไม่สำเร็จ: ${msg}`);
        }
    };

    return (
        <div className="space-y-6">
            {/* Status Notification Banner + Connection Indicator */}
            <div className="no-print flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex items-center gap-2 text-xs font-semibold px-3 py-1.5 rounded-full bg-white border border-slate-200 text-slate-600 shadow-xs">
                    <Database size={14} className={dataService.isSupabaseConfigured ? 'text-success' : 'text-amber-500'} />
                    <span>
                        {dataService.isSupabaseConfigured
                            ? 'เชื่อมต่อฐานข้อมูล Supabase (Realtime Sync)'
                            : 'โหมดใช้งานในเครื่อง (LocalStorage Multi-Tab Sync)'}
                    </span>
                </div>

                {toast && (
                    <div
                        className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold border shadow-sm ${
                            toast.type === 'success'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : toast.type === 'error'
                                ? 'bg-rose-50 text-rose-800 border-rose-200'
                                : 'bg-blue-50 text-blue-800 border-blue-200'
                        }`}
                    >
                        {toast.type === 'success' ? (
                            <CheckCircle2 size={16} />
                        ) : (
                            <AlertCircle size={16} />
                        )}
                        <span>{toast.message}</span>
                        <button
                            type="button"
                            onClick={() => setToast(null)}
                            className="ml-1 opacity-70 hover:opacity-100"
                            aria-label="ปิดการแจ้งเตือน"
                        >
                            <X size={14} />
                        </button>
                    </div>
                )}
            </div>

            {/* Top Stats */}
            <div className="no-print grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-blue-100 shadow-sm rounded-xl p-4 flex flex-col justify-center">
                    <div className="text-slate-500 font-medium text-sm mb-1 flex items-center gap-2">
                        <Users size={16} /> ผู้เข้าร่วมทั้งหมด
                    </div>
                    <div className="text-3xl font-bold text-text-main">{participants.length}</div>
                    <div className="text-xs text-slate-400 mt-0.5">สิทธิ์สุ่มรอบพิเศษทั้งหมด</div>
                </div>
                <div className="bg-white border border-blue-100 shadow-sm rounded-xl p-4 flex flex-col justify-center">
                    <div className="text-slate-500 font-medium text-sm mb-1 flex items-center gap-2">
                        <Users size={16} className="text-success" /> คงเหลือรอบปกติ
                    </div>
                    <div className="text-3xl font-bold text-success">{activeCount}</div>
                    <div className="text-xs text-slate-400 mt-0.5">ผู้ที่ยังไม่เคยได้รางวัลรอบปกติ</div>
                </div>
                <div className="bg-white border border-blue-100 shadow-sm rounded-xl p-4 flex flex-col justify-center">
                    <div className="text-slate-500 font-medium text-sm mb-1 flex items-center gap-2">
                        <Hash size={16} className="text-primary" /> จำนวนรอบที่สุ่มแล้ว
                    </div>
                    <div className="text-3xl font-bold text-text-main">
                        {normalRoundCount + specialRoundCount}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                        ปกติ <span className="font-bold text-slate-700">{normalRoundCount}</span> รอบ • พิเศษ{' '}
                        <span className="font-bold text-amber-600">{specialRoundCount}</span> รอบ
                    </div>
                </div>
                <div className="bg-white border border-blue-100 shadow-sm rounded-xl p-4 flex flex-col justify-center">
                    <div className="text-slate-500 font-medium text-sm mb-1 flex items-center gap-2">
                        <Trophy size={16} className="text-accent" /> ผู้ได้รับรางวัลสะสม
                    </div>
                    <div className="text-3xl font-bold text-accent">{drawLogs.length}</div>
                    <div className="text-xs text-slate-400 mt-0.5">รวมทุกรอบปกติและรอบพิเศษ</div>
                </div>
            </div>

            {/* Navigation Tabs */}
            <div className="no-print flex flex-wrap gap-3 border-b border-slate-200 pb-4">
                <button
                    type="button"
                    onClick={() => setActiveTab('CONTROL')}
                    className={`flex items-center gap-2 px-5 py-2.5 rounded-lg transition-colors font-semibold border ${
                        activeTab === 'CONTROL'
                            ? 'bg-primary text-white border-primary shadow-md'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                >
                    <MonitorPlay size={18} /> Live Control
                </button>
                <button
                    type="button"
                    onClick={() => setActiveTab('REPORT')}
                    className={`flex items-center gap-2 px-5 py-2.5 rounded-lg transition-colors font-semibold border ${
                        activeTab === 'REPORT'
                            ? 'bg-primary text-white border-primary shadow-md'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                >
                    <FileSpreadsheet size={18} /> รายงานผล ({drawLogs.length})
                </button>
                <button
                    type="button"
                    onClick={() => setActiveTab('PARTICIPANTS')}
                    className={`flex items-center gap-2 px-5 py-2.5 rounded-lg transition-colors font-semibold border ${
                        activeTab === 'PARTICIPANTS'
                            ? 'bg-primary text-white border-primary shadow-md'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                >
                    <Users size={18} /> รายชื่อผู้เข้าร่วม ({participants.length})
                </button>
                <button
                    type="button"
                    onClick={() => setActiveTab('PRIZES')}
                    className={`flex items-center gap-2 px-5 py-2.5 rounded-lg transition-colors font-semibold border ${
                        activeTab === 'PRIZES'
                            ? 'bg-primary text-white border-primary shadow-md'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                >
                    <Gift size={18} /> ของรางวัล ({prizes.length})
                </button>
            </div>

            {/* ================= LIVE CONTROL TAB ================= */}
            {activeTab === 'CONTROL' && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                    <div className="lg:col-span-2 space-y-6">
                        <div className="bg-white border border-blue-100 shadow-sm rounded-2xl p-6 relative overflow-hidden">
                            <div className="absolute top-0 left-0 w-1.5 bg-primary h-full" />

                            {/* Mode Switcher: 2 ประเภทใหญ่ */}
                            <div className="mb-6">
                                <label className="block text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                                    เลือกประเภทการสุ่ม (2 ประเภท)
                                </label>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <button
                                        type="button"
                                        disabled={isDrawing}
                                        onClick={() => handleModeSwitch('COUNT')}
                                        className={`p-4 rounded-xl border-2 text-left transition-all disabled:opacity-50 ${
                                            drawMode === 'COUNT'
                                                ? 'border-primary bg-primary/5 shadow-sm'
                                                : 'border-slate-200 bg-slate-50/70 hover:bg-slate-50'
                                        }`}
                                    >
                                        <div className="flex items-center justify-between mb-1">
                                            <span className="font-bold text-base text-slate-900 flex items-center gap-2">
                                                <Users size={18} className="text-primary" />
                                                1. สุ่มตามจำนวนคน (ไม่ระบุของรางวัล)
                                            </span>
                                            {drawMode === 'COUNT' && (
                                                <span className="text-[11px] font-bold bg-primary text-white px-2 py-0.5 rounded-full">
                                                    แนะนำ
                                                </span>
                                            )}
                                        </div>
                                        <p className="text-xs text-slate-500">
                                            ระบุจำนวนคนต่อรอบ เช่น 10 คน แล้วสุ่มแสดงรายชื่อทั้งหมดพร้อมกันทันที
                                        </p>
                                    </button>

                                    <button
                                        type="button"
                                        disabled={isDrawing}
                                        onClick={() => handleModeSwitch('PRIZE')}
                                        className={`p-4 rounded-xl border-2 text-left transition-all disabled:opacity-50 ${
                                            drawMode === 'PRIZE'
                                                ? 'border-primary bg-primary/5 shadow-sm'
                                                : 'border-slate-200 bg-slate-50/70 hover:bg-slate-50'
                                        }`}
                                    >
                                        <div className="flex items-center justify-between mb-1">
                                            <span className="font-bold text-base text-slate-900 flex items-center gap-2">
                                                <Gift size={18} className="text-secondary" />
                                                2. สุ่มแบบระบุของรางวัล
                                            </span>
                                        </div>
                                        <p className="text-xs text-slate-500">
                                            เลือกของรางวัลจากรายการที่ตั้งไว้ ตัดสต็อกรางวัลอัตโนมัติเหมือนเดิม
                                        </p>
                                    </button>
                                </div>
                            </div>

                            {/* MODE 1: COUNT MODE (ไม่ระบุของรางวัล) */}
                            {drawMode === 'COUNT' && (
                                <div className="space-y-5 mb-6">
                                    <div className="bg-rose-50/50 border border-rose-100 rounded-xl p-5">
                                        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                                            <label className="text-base font-bold text-slate-800">
                                                ระบุจำนวนคนที่จะสุ่มในรอบนี้
                                            </label>
                                            <span className="text-xs font-semibold text-slate-500">
                                                รอบปกติถัดไป: <strong className="text-primary">รอบที่ {nextNormalRound}</strong> •
                                                รอบพิเศษถัดไป: <strong className="text-amber-600">ครั้งที่ {nextSpecialRound}</strong>
                                            </span>
                                        </div>

                                        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
                                            <div className="flex items-center gap-2">
                                                <input
                                                    type="number"
                                                    min={1}
                                                    max={Math.max(participants.length, 100)}
                                                    disabled={isDrawing}
                                                    value={countModeAmount}
                                                    onChange={(e) => handleCountAmountChange(parseInt(e.target.value, 10) || 1)}
                                                    className="w-28 text-center text-3xl font-black text-primary bg-white border-2 border-primary/30 rounded-xl py-2.5 px-3 focus:outline-none focus:border-primary disabled:opacity-50"
                                                />
                                                <span className="text-lg font-bold text-slate-700">คน</span>
                                            </div>

                                            <div className="flex flex-wrap gap-2 flex-1">
                                                {QUICK_COUNTS.map((preset) => (
                                                    <button
                                                        key={preset}
                                                        type="button"
                                                        disabled={isDrawing}
                                                        onClick={() => handleCountAmountChange(preset)}
                                                        className={`px-3.5 py-2 rounded-lg text-sm font-bold border transition-colors disabled:opacity-50 ${
                                                            countModeAmount === preset
                                                                ? 'bg-primary text-white border-primary'
                                                                : 'bg-white text-slate-700 border-slate-200 hover:border-primary/40'
                                                        }`}
                                                    >
                                                        {preset} คน
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        <div className="mt-4">
                                            <label className="block text-xs font-bold text-slate-500 mb-1">
                                                ชื่อหัวข้อรอบ / หมายเหตุ (ไม่บังคับ — เว้นว่างได้)
                                            </label>
                                            <input
                                                type="text"
                                                disabled={isDrawing}
                                                value={countModeNote}
                                                onChange={(e) => setCountModeNote(e.target.value)}
                                                placeholder="เช่น รางวัลขวัญถุง, รางวัลใหญ่จากผู้บริหาร หรือเว้นว่างไว้"
                                                className="w-full bg-white border border-slate-200 rounded-lg px-3.5 py-2 text-sm focus:outline-none focus:border-primary disabled:opacity-50"
                                            />
                                        </div>
                                    </div>
                                </div>
                            )}

                            {/* MODE 2: PRIZE MODE (แบบระบุของรางวัลเหมือนเดิม) */}
                            {drawMode === 'PRIZE' && (
                                <div className="space-y-4 mb-6">
                                    <div>
                                        <label className="block text-sm font-bold text-slate-700 mb-2">
                                            เลือกของรางวัลที่จะสุ่ม
                                        </label>
                                        <select
                                            disabled={isDrawing}
                                            className="w-full bg-slate-50 border-2 border-primary/20 rounded-xl p-3.5 text-lg text-slate-800 focus:outline-none focus:border-primary focus:bg-white transition-colors disabled:opacity-50"
                                            value={effectivePrizeId}
                                            onChange={(e) => handlePrizeSelect(e.target.value)}
                                        >
                                            <option value="">-- เลือกของรางวัล --</option>
                                            {prizes.map((p) => (
                                                <option key={p.id} value={p.id} disabled={p.status === 'Completed'}>
                                                    {p.name} ({p.drawn_amount}/{p.total_amount} สุ่มแล้ว)
                                                    {p.status === 'Completed' ? ' [ครบแล้ว]' : ''}
                                                </option>
                                            ))}
                                        </select>
                                    </div>

                                    {currentPrize && (
                                        <div className="bg-blue-50/60 p-5 rounded-xl border border-blue-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                                            <div>
                                                <h3 className="text-xl font-bold text-primary mb-0.5">{currentPrize.name}</h3>
                                                <p className="text-slate-600 text-sm font-medium">
                                                    {currentPrize.description || 'ไม่มีรายละเอียดเพิ่มเติม'}
                                                </p>
                                            </div>
                                            <div className="flex items-center gap-5">
                                                <div>
                                                    <label className="block text-xs font-bold text-slate-500 mb-1">
                                                        สุ่มรอบนี้ (คน)
                                                    </label>
                                                    <input
                                                        type="number"
                                                        min={1}
                                                        max={Math.max(1, remainingInPrize)}
                                                        disabled={isDrawing || remainingInPrize <= 0}
                                                        value={prizeDrawAmount}
                                                        onChange={(e) =>
                                                            setPrizeDrawAmount(
                                                                Math.max(1, Math.min(remainingInPrize || 1, parseInt(e.target.value, 10) || 1))
                                                            )
                                                        }
                                                        className="w-20 text-center text-xl font-black bg-white border-2 border-primary/30 rounded-lg py-1 focus:outline-none focus:border-primary"
                                                    />
                                                </div>
                                                <div className="text-right">
                                                    <div className="text-xs text-slate-500 font-bold">คงเหลือ</div>
                                                    <div className="text-3xl font-black text-slate-800">{remainingInPrize}</div>
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* PRIMARY DRAW ACTION BUTTONS: NORMAL + SPECIAL */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                {/* Button 1: Normal Round (Active Pool Only) */}
                                <button
                                    type="button"
                                    disabled={
                                        isDrawing ||
                                        activeCount === 0 ||
                                        (drawMode === 'PRIZE' && (!currentPrize || remainingInPrize <= 0))
                                    }
                                    onClick={() => startDrawSequence('NORMAL')}
                                    className="bg-gradient-to-r from-primary via-secondary to-accent hover:opacity-95 text-white font-black py-5 px-5 rounded-2xl flex flex-col items-center justify-center gap-1 disabled:opacity-45 disabled:cursor-not-allowed transition-all shadow-xl hover:shadow-[0_0_28px_rgba(255,85,0,0.45)] active:scale-[0.99]"
                                >
                                    <div className="flex items-center gap-2.5 text-xl sm:text-2xl">
                                        <Play fill="white" size={24} />
                                        <span>
                                            สุ่มรอบที่ {nextNormalRound} ({drawMode === 'COUNT' ? countModeAmount : prizeDrawAmount} คน)
                                        </span>
                                    </div>
                                    <span className="text-xs font-medium text-white/90">
                                        รอบปกติ • สุ่มเฉพาะผู้ที่ยังไม่เคยได้รางวัล (เหลือ {activeCount} คน)
                                    </span>
                                </button>

                                {/* Button 2: Special Round (ALL Participants, Previous Winners Can Win Again!) */}
                                <button
                                    type="button"
                                    disabled={
                                        isDrawing ||
                                        participants.length === 0 ||
                                        (drawMode === 'PRIZE' && (!currentPrize || remainingInPrize <= 0))
                                    }
                                    onClick={() => startDrawSequence('SPECIAL')}
                                    className="bg-gradient-to-r from-amber-500 via-yellow-500 to-orange-500 hover:opacity-95 text-slate-950 font-black py-5 px-5 rounded-2xl flex flex-col items-center justify-center gap-1 disabled:opacity-45 disabled:cursor-not-allowed transition-all shadow-xl hover:shadow-[0_0_28px_rgba(245,158,11,0.55)] border-2 border-yellow-300 active:scale-[0.99]"
                                >
                                    <div className="flex items-center gap-2 text-xl sm:text-2xl">
                                        <Sparkles size={24} />
                                        <span>
                                            สุ่มรอบพิเศษ #{nextSpecialRound} ({drawMode === 'COUNT' ? countModeAmount : prizeDrawAmount} คน)
                                        </span>
                                    </div>
                                    <span className="text-xs font-bold text-slate-900/85">
                                        รางวัลพิเศษ • สุ่มจากทั้งหมด ({participants.length} คน) คนที่ได้แล้วได้ซ้ำได้
                                    </span>
                                </button>
                            </div>

                            {/* Cancel / Reset Screen Bar */}
                            <div className="flex gap-4 mt-4">
                                <button
                                    type="button"
                                    onClick={handleCancelOrResetScreen}
                                    className={`flex-1 font-semibold py-3 rounded-xl text-sm flex items-center justify-center gap-2 transition-colors border ${
                                        isDrawing
                                            ? 'bg-danger text-white border-danger hover:bg-danger/90 shadow-md animate-pulse'
                                            : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200'
                                    }`}
                                >
                                    <RotateCcw size={16} />
                                    {isDrawing
                                        ? 'ยกเลิกการสุ่มทันที (Cancel Draw — ไม่บันทึกผล)'
                                        : 'รีเซ็ตหน้าจอแสดงผล (Reset Screen to Ready)'}
                                </button>
                            </div>

                            {/* Live Reveal Summary Box on Admin Screen */}
                            {drawState.phase === 'WINNER' && drawState.winners.length > 0 && (
                                <div className="mt-6 p-4 rounded-xl bg-amber-50/70 border border-amber-200">
                                    <div className="flex items-center justify-between mb-3">
                                        <span className="font-bold text-slate-800 flex items-center gap-2">
                                            <Trophy size={16} className="text-amber-500" />
                                            ผลล่าสุดบนหน้าจอ:{' '}
                                            <span className={drawState.roundType === 'SPECIAL' ? 'text-amber-600' : 'text-primary'}>
                                                {formatRoundDisplay(drawState.roundType, drawState.roundNumber)}
                                            </span>{' '}
                                            ({drawState.winners.length} ท่าน)
                                        </span>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                        {drawState.winners.map((w, idx) => (
                                            <div
                                                key={`${w.id}-${idx}`}
                                                className="bg-white rounded-lg px-3 py-2 border border-amber-100 flex items-center gap-2 text-sm"
                                            >
                                                <span className="w-6 h-6 rounded-md bg-primary/10 text-primary font-bold text-xs flex items-center justify-center shrink-0">
                                                    {idx + 1}
                                                </span>
                                                <span className="font-bold text-slate-800 truncate">{w.name}</span>
                                                <span className="text-xs text-slate-400 font-mono ml-auto shrink-0">
                                                    {w.id}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Right Sidebar: Recent Rounds */}
                    <div className="space-y-6">
                        <div className="bg-white border border-blue-100 shadow-sm rounded-2xl p-6 h-full flex flex-col">
                            <div className="flex items-center justify-between mb-4">
                                <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                                    <Trophy className="text-accent" size={20} /> ประวัติการสุ่มล่าสุด
                                </h2>
                                <button
                                    type="button"
                                    onClick={() => setActiveTab('REPORT')}
                                    className="text-xs font-bold text-primary hover:underline"
                                >
                                    ดูรายงานทั้งหมด →
                                </button>
                            </div>

                            <div className="space-y-3 flex-1 overflow-y-auto max-h-[540px] pr-1">
                                {roundGroups.slice(0, 8).map((group) => (
                                    <div
                                        key={group.key}
                                        className={`p-3.5 rounded-xl border ${
                                            group.roundType === 'SPECIAL'
                                                ? 'bg-amber-50/70 border-amber-200'
                                                : 'bg-slate-50 border-slate-200/70'
                                        }`}
                                    >
                                        <div className="flex items-center justify-between gap-2 mb-2">
                                            <span
                                                className={`text-xs font-black px-2.5 py-0.5 rounded-full inline-flex items-center gap-1 ${
                                                    group.roundType === 'SPECIAL'
                                                        ? 'bg-amber-400 text-slate-950'
                                                        : 'bg-primary text-white'
                                                }`}
                                            >
                                                {group.roundType === 'SPECIAL' && <Sparkles size={12} />}
                                                {formatRoundDisplay(group.roundType, group.roundNumber)}
                                            </span>
                                            <span className="text-xs font-semibold text-slate-500">
                                                {group.logs.length} ท่าน
                                            </span>
                                        </div>
                                        {group.prizeName && (
                                            <div className="text-xs font-semibold text-slate-600 mb-1.5 truncate">
                                                {group.prizeName}
                                            </div>
                                        )}
                                        <div className="flex flex-wrap gap-1.5">
                                            {group.logs.slice(0, 6).map((l) => (
                                                <span
                                                    key={l.id}
                                                    className="text-xs bg-white border border-slate-200 px-2 py-0.5 rounded-md font-medium text-slate-700"
                                                >
                                                    {l.participant_name}
                                                </span>
                                            ))}
                                            {group.logs.length > 6 && (
                                                <span className="text-xs text-slate-500 font-semibold px-1 py-0.5">
                                                    +{group.logs.length - 6} คน
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                ))}

                                {roundGroups.length === 0 && (
                                    <div className="text-slate-400 text-center py-12 font-medium text-sm">
                                        ยังไม่มีประวัติการสุ่มรางวัล
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* ================= REPORT TAB (รายงานผล) ================= */}
            {activeTab === 'REPORT' && (
                <div className="bg-white border border-blue-100 shadow-sm rounded-2xl p-6 space-y-6">
                    <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                        <div>
                            <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
                                <FileSpreadsheet className="text-primary" /> รายงานผลการสุ่มรางวัล
                            </h2>
                            <p className="text-sm text-slate-500 mt-0.5">
                                ระบุชัดเจนทั้ง <strong className="text-slate-700">1. รอบที่เท่าไหร่</strong> และ{' '}
                                <strong className="text-amber-600">2. รอบพิเศษ</strong> (สุ่มจากทั้งหมด รวมผู้ที่เคยได้รางวัลแล้วได้ซ้ำได้)
                            </p>
                        </div>

                        <div className="no-print flex flex-wrap gap-2">
                            <button
                                type="button"
                                onClick={handleExportReportCsv}
                                className="bg-success text-white hover:bg-success/90 font-semibold px-4 py-2 rounded-lg flex items-center gap-2 text-sm shadow-sm transition-colors"
                            >
                                <Download size={16} /> Export CSV (Excel)
                            </button>
                            <button
                                type="button"
                                onClick={() => window.print()}
                                className="bg-slate-100 text-slate-700 hover:bg-slate-200 font-semibold px-4 py-2 rounded-lg flex items-center gap-2 text-sm border border-slate-200 transition-colors"
                            >
                                <Printer size={16} /> พิมพ์รายงาน
                            </button>
                        </div>
                    </div>

                    {/* Report Summary Strip */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4">
                            <div className="text-xs font-bold text-slate-500">รอบปกติทั้งหมด</div>
                            <div className="text-2xl font-black text-primary mt-0.5">{normalRoundCount} รอบ</div>
                        </div>
                        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
                            <div className="text-xs font-bold text-amber-700">⭐ รอบพิเศษทั้งหมด (สุ่มซ้ำได้)</div>
                            <div className="text-2xl font-black text-amber-600 mt-0.5">{specialRoundCount} รอบ</div>
                        </div>
                        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4">
                            <div className="text-xs font-bold text-emerald-700">จำนวนผู้ได้รับรางวัลตามตัวกรอง</div>
                            <div className="text-2xl font-black text-emerald-700 mt-0.5">{filteredReportLogs.length} รายการ</div>
                        </div>
                    </div>

                    {/* Filter Bar */}
                    <div className="no-print flex flex-wrap items-center justify-between gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                onClick={() => {
                                    setReportTypeFilter('ALL');
                                    setReportRoundFilter('ALL');
                                }}
                                className={`px-3.5 py-1.5 rounded-lg text-sm font-bold transition-colors ${
                                    reportTypeFilter === 'ALL'
                                        ? 'bg-slate-800 text-white'
                                        : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                                }`}
                            >
                                ทั้งหมด ({drawLogs.length})
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setReportTypeFilter('NORMAL');
                                    setReportRoundFilter('ALL');
                                }}
                                className={`px-3.5 py-1.5 rounded-lg text-sm font-bold transition-colors ${
                                    reportTypeFilter === 'NORMAL'
                                        ? 'bg-primary text-white'
                                        : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                                }`}
                            >
                                รอบปกติ ({drawLogs.filter((l) => l.round_type === 'NORMAL').length})
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setReportTypeFilter('SPECIAL');
                                    setReportRoundFilter('ALL');
                                }}
                                className={`px-3.5 py-1.5 rounded-lg text-sm font-bold inline-flex items-center gap-1 transition-colors ${
                                    reportTypeFilter === 'SPECIAL'
                                        ? 'bg-amber-500 text-slate-950'
                                        : 'bg-white text-amber-700 border border-amber-200 hover:bg-amber-50'
                                }`}
                            >
                                <Sparkles size={14} /> รอบพิเศษ ({drawLogs.filter((l) => l.round_type === 'SPECIAL').length})
                            </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                            <select
                                value={reportRoundFilter}
                                onChange={(e) => setReportRoundFilter(e.target.value)}
                                className="bg-white border border-slate-300 rounded-lg px-3 py-1.5 text-sm font-semibold text-slate-700 focus:outline-none focus:border-primary"
                            >
                                <option value="ALL">แสดงทุกรอบ</option>
                                {roundGroups.map((g) => (
                                    <option key={g.key} value={g.key}>
                                        {formatRoundDisplay(g.roundType, g.roundNumber)} ({g.logs.length} คน)
                                    </option>
                                ))}
                            </select>

                            <div className="inline-flex rounded-lg border border-slate-300 bg-white overflow-hidden">
                                <button
                                    type="button"
                                    onClick={() => setReportViewMode('TABLE')}
                                    className={`px-3 py-1.5 text-xs font-bold ${
                                        reportViewMode === 'TABLE'
                                            ? 'bg-primary text-white'
                                            : 'text-slate-600 hover:bg-slate-50'
                                    }`}
                                >
                                    ตารางรวม
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setReportViewMode('GROUPED')}
                                    className={`px-3 py-1.5 text-xs font-bold ${
                                        reportViewMode === 'GROUPED'
                                            ? 'bg-primary text-white'
                                            : 'text-slate-600 hover:bg-slate-50'
                                    }`}
                                >
                                    แยกตามรอบ
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* TABLE VIEW */}
                    {reportViewMode === 'TABLE' && (
                        <div className="overflow-x-auto border border-slate-200 rounded-xl">
                            <table className="w-full text-left border-collapse">
                                <thead className="bg-slate-50 text-slate-700 text-xs uppercase border-b border-slate-200">
                                    <tr>
                                        <th className="py-3.5 px-4 font-bold">#</th>
                                        <th className="py-3.5 px-4 font-bold">1. รอบที่</th>
                                        <th className="py-3.5 px-4 font-bold">2. ประเภทรอบ</th>
                                        <th className="py-3.5 px-4 font-bold">ของรางวัล / หมายเหตุ</th>
                                        <th className="py-3.5 px-4 font-bold">รหัส</th>
                                        <th className="py-3.5 px-4 font-bold">ชื่อ-นามสกุล</th>
                                        <th className="py-3.5 px-4 font-bold">แผนก</th>
                                        <th className="py-3.5 px-4 font-bold">เวลาที่สุ่ม</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 text-sm">
                                    {filteredReportLogs.map((log, idx) => (
                                        <tr
                                            key={log.id}
                                            className={
                                                log.round_type === 'SPECIAL'
                                                    ? 'bg-amber-50/40 hover:bg-amber-50'
                                                    : 'hover:bg-slate-50/70'
                                            }
                                        >
                                            <td className="py-3 px-4 text-slate-400 font-mono text-xs">{idx + 1}</td>
                                            <td className="py-3 px-4 font-bold text-slate-800 whitespace-nowrap">
                                                {formatRoundDisplay(log.round_type, log.round_number)}
                                            </td>
                                            <td className="py-3 px-4 whitespace-nowrap">
                                                {log.round_type === 'SPECIAL' ? (
                                                    <span className="inline-flex items-center gap-1 bg-amber-400/25 text-amber-800 border border-amber-300 font-bold px-2.5 py-1 rounded-full text-xs">
                                                        <Sparkles size={12} /> รอบพิเศษ (สุ่มซ้ำได้)
                                                    </span>
                                                ) : (
                                                    <span className="inline-flex items-center bg-blue-50 text-blue-700 border border-blue-200 font-bold px-2.5 py-1 rounded-full text-xs">
                                                        รอบปกติ
                                                    </span>
                                                )}
                                            </td>
                                            <td className="py-3 px-4 text-slate-600">
                                                {log.prize_name ||
                                                    (log.round_type === 'SPECIAL'
                                                        ? 'รางวัลพิเศษ (ไม่ระบุของรางวัล)'
                                                        : 'ไม่ระบุของรางวัล')}
                                            </td>
                                            <td className="py-3 px-4 font-mono text-xs text-slate-500">{log.participant_id}</td>
                                            <td className="py-3 px-4 font-bold text-slate-900">{log.participant_name}</td>
                                            <td className="py-3 px-4 text-slate-500">{log.participant_department || '-'}</td>
                                            <td className="py-3 px-4 text-xs text-slate-500 whitespace-nowrap">
                                                {formatDateTime(log.drawn_at)}
                                            </td>
                                        </tr>
                                    ))}
                                    {filteredReportLogs.length === 0 && (
                                        <tr>
                                            <td colSpan={8} className="py-12 text-center text-slate-400 font-semibold">
                                                ยังไม่มีข้อมูลผลการสุ่มตามเงื่อนไขที่เลือก
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    )}

                    {/* GROUPED BY ROUND VIEW */}
                    {reportViewMode === 'GROUPED' && (
                        <div className="space-y-4">
                            {filteredRoundGroups.map((group) => (
                                <div
                                    key={group.key}
                                    className={`rounded-xl border p-5 ${
                                        group.roundType === 'SPECIAL'
                                            ? 'bg-amber-50/50 border-amber-300'
                                            : 'bg-slate-50/60 border-slate-200'
                                    }`}
                                >
                                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3 pb-3 border-b border-slate-200/70">
                                        <div className="flex flex-wrap items-center gap-2.5">
                                            <span
                                                className={`px-3 py-1 rounded-full text-sm font-black inline-flex items-center gap-1.5 ${
                                                    group.roundType === 'SPECIAL'
                                                        ? 'bg-amber-400 text-slate-950'
                                                        : 'bg-primary text-white'
                                                }`}
                                            >
                                                {group.roundType === 'SPECIAL' && <Sparkles size={14} />}
                                                {formatRoundDisplay(group.roundType, group.roundNumber)}
                                            </span>
                                            <span className="text-sm font-bold text-slate-700">
                                                {group.roundType === 'SPECIAL'
                                                    ? 'ประเภท: รอบพิเศษ (ทุกคนมีสิทธิ์ รวมถึงคนที่เคยได้แล้ว)'
                                                    : 'ประเภท: รอบปกติ'}
                                            </span>
                                            {group.prizeName && (
                                                <span className="text-xs font-semibold bg-white border border-slate-200 px-2.5 py-1 rounded-md text-slate-700">
                                                    {group.prizeName}
                                                </span>
                                            )}
                                        </div>
                                        <div className="text-xs text-slate-500 font-medium">
                                            {group.logs.length} ท่าน • {formatDateTime(group.drawnAt)}
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                                        {group.logs.map((l, idx) => (
                                            <div
                                                key={l.id}
                                                className="bg-white rounded-lg border border-slate-200/80 px-3.5 py-2.5 flex items-center gap-3"
                                            >
                                                <span className="w-7 h-7 rounded-md bg-slate-100 text-slate-700 font-black text-xs flex items-center justify-center shrink-0">
                                                    {idx + 1}
                                                </span>
                                                <div className="min-w-0 flex-1">
                                                    <div className="font-bold text-slate-900 text-sm truncate">
                                                        {l.participant_name}
                                                    </div>
                                                    <div className="text-xs text-slate-500 flex items-center gap-1.5">
                                                        <span className="font-mono">{l.participant_id}</span>
                                                        {l.participant_department && (
                                                            <>
                                                                <span>•</span>
                                                                <span className="truncate">{l.participant_department}</span>
                                                            </>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            ))}

                            {filteredRoundGroups.length === 0 && (
                                <div className="py-12 text-center text-slate-400 font-semibold border border-dashed border-slate-200 rounded-xl">
                                    ยังไม่มีข้อมูลผลการสุ่มตามเงื่อนไขที่เลือก
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}

            {/* ================= PARTICIPANTS TAB ================= */}
            {activeTab === 'PARTICIPANTS' && (
                <div className="bg-white border border-blue-100 shadow-sm rounded-2xl p-6">
                    <div className="flex flex-wrap justify-between items-center gap-4 mb-6">
                        <h2 className="text-xl font-bold text-slate-800">จัดการรายชื่อผู้เข้าร่วม</h2>
                        <div className="flex flex-wrap gap-2.5">
                            <button
                                type="button"
                                onClick={handleDownloadTemplate}
                                className="bg-slate-100 text-slate-700 hover:bg-slate-200 font-semibold px-4 py-2 rounded-lg flex items-center gap-2 text-sm transition-colors border border-slate-200"
                            >
                                <ArrowRightCircle size={16} className="rotate-90" /> Template CSV
                            </button>
                            <label className="cursor-pointer bg-primary/10 text-primary hover:bg-primary/20 font-semibold px-4 py-2 rounded-lg flex items-center gap-2 text-sm transition-colors border border-primary/20">
                                <ArrowRightCircle size={16} /> Upload CSV
                                <input type="file" accept=".csv" className="hidden" onChange={handleFileUpload} />
                            </label>
                            <button
                                type="button"
                                onClick={async () => {
                                    if (
                                        confirm(
                                            'คำเตือน: การรีเซ็ตงานจะลบประวัติการสุ่มทุกรอบและตั้งสถานะทุกคนกลับเป็น Active ต้องการดำเนินการต่อหรือไม่?'
                                        )
                                    ) {
                                        const val = prompt('พิมพ์ YES เพื่อยืนยันการรีเซ็ตงาน:');
                                        if (val === 'YES') {
                                            try {
                                                clearDrawTimers();
                                                setIsDrawing(false);
                                                await dataService.resetDraw();
                                                await refreshData();
                                                updateState({
                                                    phase: 'READY',
                                                    roundType: 'NORMAL',
                                                    roundNumber: 1,
                                                    winners: [],
                                                    shufflePool: [],
                                                });
                                                showToast('success', 'รีเซ็ตผลการสุ่มและประวัติทั้งหมดเรียบร้อยแล้ว');
                                            } catch (err) {
                                                const msg = err instanceof Error ? err.message : 'รีเซ็ตไม่สำเร็จ';
                                                showToast('error', `รีเซ็ตงานไม่สำเร็จ: ${msg}`);
                                            }
                                        }
                                    }
                                }}
                                className="bg-danger/10 text-danger border border-danger/20 hover:bg-danger/20 font-semibold px-4 py-2 rounded-lg flex items-center gap-2 text-sm transition-colors"
                            >
                                <RotateCcw size={16} /> Reset Event
                            </button>
                            <button
                                type="button"
                                onClick={async () => {
                                    if (
                                        confirm(
                                            'คำเตือน: การลบรายชื่อทั้งหมดจะลบผู้เข้าร่วมและประวัติการสุ่มทั้งหมดออกจากระบบ ต้องการดำเนินการต่อหรือไม่?'
                                        )
                                    ) {
                                        const val = prompt('พิมพ์ YES เพื่อยืนยันการลบรายชื่อทั้งหมด:');
                                        if (val === 'YES') {
                                            try {
                                                clearDrawTimers();
                                                setIsDrawing(false);
                                                await dataService.clearAllParticipants();
                                                await refreshData();
                                                updateState({
                                                    phase: 'READY',
                                                    roundType: 'NORMAL',
                                                    roundNumber: 1,
                                                    winners: [],
                                                    shufflePool: [],
                                                });
                                                showToast('success', 'ลบรายชื่อผู้เข้าร่วมทั้งหมดเรียบร้อยแล้ว');
                                            } catch (err) {
                                                const msg = err instanceof Error ? err.message : 'ลบไม่สำเร็จ';
                                                showToast('error', `ลบรายชื่อไม่สำเร็จ: ${msg}`);
                                            }
                                        }
                                    }
                                }}
                                className="bg-danger/10 text-danger border border-danger/20 hover:bg-danger/20 font-semibold px-4 py-2 rounded-lg flex items-center gap-2 text-sm transition-colors"
                            >
                                <Trash2 size={16} /> Clear All
                            </button>
                        </div>
                    </div>

                    <div className="overflow-x-auto border border-slate-100 rounded-xl">
                        <table className="w-full text-left">
                            <thead className="bg-slate-50 text-slate-600 text-sm border-b border-slate-200">
                                <tr>
                                    <th className="py-3.5 px-4 font-bold">ID</th>
                                    <th className="py-3.5 px-4 font-bold">ชื่อ-นามสกุล</th>
                                    <th className="py-3.5 px-4 font-bold">แผนก</th>
                                    <th className="py-3.5 px-4 font-bold">สถานะการสุ่ม</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 text-sm">
                                {participants.map((p) => {
                                    const specialCount = specialWinsByParticipant.get(p.id) || 0;
                                    const normalRound = normalRoundByParticipant.get(p.id);
                                    return (
                                        <tr key={p.id} className="hover:bg-slate-50/50 transition-colors">
                                            <td className="py-3 px-4 text-slate-500 font-mono text-xs">{p.id}</td>
                                            <td className="py-3 px-4 text-slate-800 font-semibold">{p.name}</td>
                                            <td className="py-3 px-4 text-slate-500">{p.department || '-'}</td>
                                            <td className="py-3 px-4">
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    {p.status === 'Winner' ? (
                                                        <span className="bg-secondary/10 text-secondary font-bold px-3 py-1 rounded-full text-xs">
                                                            ได้รางวัลแล้ว{normalRound ? ` (รอบที่ ${normalRound})` : ''}
                                                        </span>
                                                    ) : (
                                                        <span className="bg-success/10 text-success font-bold px-3 py-1 rounded-full text-xs">
                                                            Active (รอสุ่มรอบปกติ)
                                                        </span>
                                                    )}
                                                    {specialCount > 0 && (
                                                        <span className="inline-flex items-center gap-1 bg-amber-100 text-amber-800 border border-amber-300 font-bold px-2.5 py-0.5 rounded-full text-xs">
                                                            <Sparkles size={11} /> รอบพิเศษ x{specialCount}
                                                        </span>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                                {participants.length === 0 && (
                                    <tr>
                                        <td colSpan={4} className="py-10 text-center text-slate-400 font-semibold">
                                            ยังไม่มีรายชื่อผู้เข้าร่วมในระบบ กรุณาอัปโหลดไฟล์ CSV
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* ================= PRIZES TAB ================= */}
            {activeTab === 'PRIZES' && (
                <div className="bg-white border border-blue-100 shadow-sm rounded-2xl p-6">
                    <div className="flex justify-between items-center mb-6">
                        <div>
                            <h2 className="text-xl font-bold text-slate-800">จัดการรายการของรางวัล</h2>
                            <p className="text-xs text-slate-500 mt-0.5">
                                ใช้สำหรับโหมด &ldquo;2. สุ่มแบบระบุของรางวัล&rdquo; (หากใช้โหมดสุ่มตามจำนวนคน ไม่จำเป็นต้องเพิ่มของรางวัล)
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={async () => {
                                if (confirm('ต้องการลบของรางวัลทั้งหมดใช่หรือไม่?')) {
                                    try {
                                        await dataService.clearAllPrizes();
                                        setSelectedPrizeId('');
                                        await refreshData();
                                        showToast('success', 'ลบของรางวัลทั้งหมดเรียบร้อย');
                                    } catch (err) {
                                        const msg = err instanceof Error ? err.message : 'ลบไม่สำเร็จ';
                                        showToast('error', `ลบของรางวัลไม่สำเร็จ: ${msg}`);
                                    }
                                }
                            }}
                            className="bg-danger/10 text-danger hover:bg-danger/20 font-semibold px-4 py-2 rounded-lg text-sm"
                        >
                            Clear All Prizes
                        </button>
                    </div>

                    {/* Add Prize Form */}
                    <form
                        onSubmit={handleAddPrize}
                        className="bg-slate-50 p-4 rounded-xl border border-slate-200 mb-6 flex flex-col md:flex-row gap-4 items-end"
                    >
                        <div className="flex-1 w-full">
                            <label className="block text-xs font-bold text-slate-500 mb-1">ชื่อของรางวัล</label>
                            <input
                                type="text"
                                className="w-full bg-white border border-slate-300 rounded-lg p-2 focus:border-primary focus:outline-none"
                                value={newPrize.name}
                                onChange={(e) => setNewPrize({ ...newPrize, name: e.target.value })}
                                placeholder="เช่น iPad Pro"
                            />
                        </div>
                        <div className="flex-1 w-full">
                            <label className="block text-xs font-bold text-slate-500 mb-1">รายละเอียด (ไม่บังคับ)</label>
                            <input
                                type="text"
                                className="w-full bg-white border border-slate-300 rounded-lg p-2 focus:border-primary focus:outline-none"
                                value={newPrize.description}
                                onChange={(e) => setNewPrize({ ...newPrize, description: e.target.value })}
                                placeholder="เช่น 256GB"
                            />
                        </div>
                        <div className="w-full md:w-32">
                            <label className="block text-xs font-bold text-slate-500 mb-1">จำนวน</label>
                            <input
                                type="number"
                                min={1}
                                className="w-full bg-white border border-slate-300 rounded-lg p-2 focus:border-primary focus:outline-none"
                                value={newPrize.total_amount}
                                onChange={(e) =>
                                    setNewPrize({
                                        ...newPrize,
                                        total_amount: Math.max(1, parseInt(e.target.value, 10) || 1),
                                    })
                                }
                            />
                        </div>
                        <button
                            type="submit"
                            className="w-full md:w-auto bg-primary hover:bg-primary/90 text-white font-bold py-2 px-5 rounded-lg flex items-center justify-center gap-2 border border-primary"
                        >
                            <PlusCircle size={18} /> เพิ่มรางวัล
                        </button>
                    </form>

                    <div className="grid grid-cols-1 gap-4">
                        {prizes.map((p, idx) => (
                            <div
                                key={p.id}
                                className="bg-white border-2 border-slate-100 rounded-xl p-5 flex flex-col md:flex-row justify-between items-center gap-4 hover:border-blue-100 transition-colors shadow-sm"
                            >
                                <div className="flex-1 flex gap-4 items-center w-full">
                                    <div className="bg-blue-50 text-primary font-black text-xl w-12 h-12 flex items-center justify-center rounded-lg border border-blue-100 shrink-0">
                                        {idx + 1}
                                    </div>
                                    <div className="min-w-0">
                                        <h3 className="text-slate-800 font-bold text-lg leading-tight">{p.name}</h3>
                                        <p className="text-slate-500 text-sm font-medium">{p.description}</p>
                                    </div>
                                </div>

                                <div className="flex items-center gap-6">
                                    <div className="flex flex-col items-center">
                                        <span className="text-xs font-bold text-slate-400 mb-1">สุ่มแล้ว / ทั้งหมด</span>
                                        <div className="flex items-center gap-2">
                                            <span className="text-lg font-bold text-success">{p.drawn_amount}</span>
                                            <span className="text-slate-300">/</span>
                                            <input
                                                type="number"
                                                min={1}
                                                className="w-16 text-center border-2 border-slate-200 rounded-lg font-bold bg-slate-50 focus:bg-white focus:border-primary outline-none py-1"
                                                value={prizeAmountDrafts[p.id] ?? String(p.total_amount)}
                                                onChange={(e) =>
                                                    setPrizeAmountDrafts((prev) => ({
                                                        ...prev,
                                                        [p.id]: e.target.value,
                                                    }))
                                                }
                                                onBlur={() => handleCommitPrizeAmount(p)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') {
                                                        e.currentTarget.blur();
                                                    }
                                                }}
                                            />
                                        </div>
                                    </div>

                                    <div className="flex items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setDrawMode('PRIZE');
                                                handlePrizeSelect(p.id);
                                                setActiveTab('CONTROL');
                                            }}
                                            disabled={p.status === 'Completed' || isDrawing}
                                            className="bg-primary/10 hover:bg-primary/20 text-primary font-bold px-4 py-2 rounded-lg text-sm disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                                        >
                                            เลือกไปสุ่ม
                                        </button>
                                        <button
                                            type="button"
                                            onClick={async () => {
                                                if (confirm(`ต้องการลบรางวัล "${p.name}" ใช่หรือไม่?`)) {
                                                    try {
                                                        await dataService.deletePrize(p.id);
                                                        if (selectedPrizeId === p.id) setSelectedPrizeId('');
                                                        await refreshData();
                                                        showToast('success', 'ลบของรางวัลเรียบร้อย');
                                                    } catch (err) {
                                                        const msg = err instanceof Error ? err.message : 'ลบไม่สำเร็จ';
                                                        showToast('error', `ลบของรางวัลไม่สำเร็จ: ${msg}`);
                                                    }
                                                }
                                            }}
                                            className="text-danger/60 hover:text-danger bg-danger/5 hover:bg-danger/10 p-2 rounded-lg transition-colors"
                                            aria-label="ลบของรางวัล"
                                        >
                                            <Trash2 size={18} />
                                        </button>
                                    </div>
                                </div>
                            </div>
                        ))}
                        {prizes.length === 0 && (
                            <div className="text-center text-slate-400 py-10 font-bold bg-slate-50 rounded-xl border border-dashed border-slate-200">
                                ไม่มีรางวัลในระบบ (No prizes added yet)
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
