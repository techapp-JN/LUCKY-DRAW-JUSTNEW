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
    Database,
    Eye,
    EyeOff,
    Tv,
    Video,
    Upload,
    Cloud,
    HardDrive,
    Ban,
    ShieldCheck,
    Server,
    Copy,
    RefreshCw,
    Link2,
    Lock,
    Unlock,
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
import {
    videoService,
    DEFAULT_VIDEO_URL,
    DEFAULT_VIDEO_NAME,
    SUPABASE_STORAGE_SETUP_SQL,
    formatFileSize,
    type StoredVideoItem,
    type VideoStorageCapabilities,
} from '@/lib/videoService';
import {
    SLA_ACCESS_PASSWORD,
    pickRandomUnique,
    selectWinnersWithSla,
} from '@/lib/slaEngine';
import {
    applyPostSpinSlaUpdate,
    fetchLatestAuthoritativeSlaConfig,
    flushPendingSlaWrites,
    useSlaConfig,
} from '@/lib/useSlaConfig';
import {
    swalAlert,
    swalConfirm,
    swalConfirmKeyword,
    swalPasswordPrompt,
    swalToast,
} from '@/lib/sweetAlert';
import { SlaPanel } from '@/components/SlaPanel';

type AdminTab = 'CONTROL' | 'REPORT' | 'PARTICIPANTS' | 'PRIZES' | 'VIDEO' | 'SLA';

type RoundSummaryGroup = {
    key: string;
    roundType: RoundType;
    roundNumber: number;
    drawMode: DrawMode;
    prizeName: string | null;
    drawnAt: string;
    logs: DrawLog[];
};

const QUICK_COUNTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20];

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
    const {
        slaConfig,
        slaSyncStatus,
        slaLastSyncedAt,
        updateSlaConfig,
        forcePullSlaConfig,
    } = useSlaConfig();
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
    const [isPreparingDraw, setIsPreparingDraw] = useState<boolean>(false);
    const [armedDrawType, setArmedDrawType] = useState<RoundType | null>(null);
    const [showSpecialDraw, setShowSpecialDraw] = useState<boolean>(false);

    // Report filters
    const [reportTypeFilter, setReportTypeFilter] = useState<'ALL' | RoundType>('ALL');
    const [reportRoundFilter, setReportRoundFilter] = useState<string>('ALL');
    const [reportViewMode, setReportViewMode] = useState<'TABLE' | 'GROUPED'>('TABLE');

    // Prize creation & inline amount drafts
    const [newPrize, setNewPrize] = useState({ name: '', description: '', total_amount: 1 });
    const [prizeAmountDrafts, setPrizeAmountDrafts] = useState<Record<string, string>>({});

    // Background video library state
    const [videos, setVideos] = useState<StoredVideoItem[]>([]);
    const [videoCaps, setVideoCaps] = useState<VideoStorageCapabilities | null>(null);
    const [customVideoUrlInput, setCustomVideoUrlInput] = useState<string>('');
    const [isUploadingVideo, setIsUploadingVideo] = useState<boolean>(false);
    const [uploadProgress, setUploadProgress] = useState<{
        percent: number;
        detail: string;
    } | null>(null);
    const [previewVideo, setPreviewVideo] = useState<{
        sourceKey: string | null;
        playableUrl: string | null;
    }>({
        sourceKey: DEFAULT_VIDEO_URL,
        playableUrl: DEFAULT_VIDEO_URL,
    });

    // Active draw timers for reliable cancellation & unmount cleanup
    const timersRef = useRef<{
        intervalId: ReturnType<typeof setInterval> | null;
        timeoutIds: Array<ReturnType<typeof setTimeout>>;
    }>({
        intervalId: null,
        timeoutIds: [],
    });
    const armTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const disarmDraw = useCallback(() => {
        if (armTimeoutRef.current !== null) {
            clearTimeout(armTimeoutRef.current);
            armTimeoutRef.current = null;
        }
        setArmedDrawType(null);
    }, []);

    const armDrawButton = useCallback((type: RoundType) => {
        if (armTimeoutRef.current !== null) {
            clearTimeout(armTimeoutRef.current);
        }
        setArmedDrawType(type);
        // Auto-relock safety cover after 8 seconds if Step 2 is not pressed
        armTimeoutRef.current = setTimeout(() => {
            armTimeoutRef.current = null;
            setArmedDrawType(null);
        }, 8000);
    }, []);

    const showToast = useCallback(
        (type: 'success' | 'error' | 'info' | 'warning', message: string) => {
            if (type === 'error' || type === 'warning') {
                void swalAlert(
                    type,
                    type === 'error' ? 'เกิดข้อผิดพลาด' : 'แจ้งเตือน',
                    message
                );
                return;
            }
            swalToast(type, message);
        },
        []
    );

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
            if (armTimeoutRef.current !== null) {
                clearTimeout(armTimeoutRef.current);
            }
        };
    }, [clearDrawTimers]);

    const refreshData = useCallback(async () => {
        try {
            const [p, pr, logs, vids, caps] = await Promise.all([
                dataService.getParticipants(),
                dataService.getPrizes(),
                dataService.getDrawLogs(),
                videoService.listVideos(),
                videoService.getCapabilities(),
            ]);
            setParticipants(p);
            setPrizes(pr);
            setDrawLogs(logs);
            setVideos(vids);
            setVideoCaps(caps);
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
            videoService.listVideos(),
            videoService.getCapabilities(),
        ])
            .then(([p, pr, logs, vids, caps]) => {
                if (cancelled) return;
                setParticipants(p);
                setPrizes(pr);
                setDrawLogs(logs);
                setVideos(vids);
                setVideoCaps(caps);
            })
            .catch((err) => {
                if (cancelled) return;
                const msg = err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลได้';
                void swalAlert('error', 'โหลดข้อมูลไม่สำเร็จ', msg);
            });
        return () => {
            cancelled = true;
        };
    }, [activeTab]);

    // Auto-refresh Admin data across all connected devices whenever any device finishes a round
    const remoteWinnerSyncKey =
        drawState.phase === 'WINNER'
            ? `${drawState.roundType}:${drawState.roundNumber}:${drawState.winners.map((w) => w.id).join(',')}`
            : '';
    useEffect(() => {
        if (!remoteWinnerSyncKey) return;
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
            .catch(() => {
                // Silent background sync
            });
        return () => {
            cancelled = true;
        };
    }, [remoteWinnerSyncKey]);

    // Resolve active background video for Admin preview player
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
                setPreviewVideo({
                    sourceKey: requestedUrl,
                    playableUrl: res.playableUrl,
                });
            })
            .catch(() => {
                if (!cancelled) {
                    setPreviewVideo({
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

    // Derived stats & strict no-duplicate eligibility sets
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

    // Normal rounds: strictly exclude anyone who already won a Normal round
    const activeParticipants = useMemo(
        () =>
            participants.filter(
                (p) => p.status === 'Active' && !normalRoundByParticipant.has(p.id)
            ),
        [participants, normalRoundByParticipant]
    );
    const activeCount = activeParticipants.length;

    // Special rounds: everyone is eligible (including Normal winners),
    // EXCEPT anyone who already won a Special round (strictly no duplicate in Special rounds!)
    const eligibleSpecialParticipants = useMemo(
        () => participants.filter((p) => !specialWinsByParticipant.has(p.id)),
        [participants, specialWinsByParticipant]
    );
    const specialEligibleCount = eligibleSpecialParticipants.length;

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

    // Open password-protected SLA tab
    const handleOpenSlaTab = async () => {
        if (activeTab === 'SLA') return;
        const entered = await swalPasswordPrompt({
            title: 'เข้าสู่เมนู SLA',
            text: 'กรุณากรอกรหัสผ่านเพื่อเข้าถึงหน้าตั้งค่า SLA',
            placeholder: 'กรอกรหัสผ่าน...',
            confirmText: 'ปลดล็อก SLA',
        });
        if (entered === null) return;
        if (entered === SLA_ACCESS_PASSWORD) {
            setActiveTab('SLA');
            swalToast('success', 'เข้าสู่เมนู SLA เรียบร้อยแล้ว');
        } else {
            await swalAlert('error', 'รหัสผ่านไม่ถูกต้อง', 'กรุณาตรวจสอบรหัสผ่านแล้วลองใหม่อีกครั้ง');
        }
    };

    // Toggle Hide/Show Overlay on Presentation Screen
    const handleToggleOverlay = () => {
        const nextHidden = !drawState.hideOverlay;
        updateState({ hideOverlay: nextHidden });
        showToast(
            'info',
            nextHidden
                ? 'ซ่อนกล่องการสุ่มบนหน้าจอแล้ว — กำลังโชว์พื้นหลัง VDO ล้วน'
                : 'แสดงกล่องการสุ่มบนหน้าจอ Presentation แล้ว'
        );
    };

    const handleModeSwitch = (mode: DrawMode) => {
        if (isDrawing) return;
        disarmDraw();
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
        disarmDraw();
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
        disarmDraw();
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
        disarmDraw();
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

    const startDrawSequence = async (roundType: RoundType) => {
        if (isDrawing || isPreparingDraw) return;
        disarmDraw();

        // Prevent simultaneous conflicting spins from two devices at the exact same moment
        if (
            drawState.phase === 'COUNTDOWN' ||
            drawState.phase === 'SHUFFLE' ||
            drawState.phase === 'SUSPENSE'
        ) {
            showToast('warning', 'กำลังมีการสุ่มทำงานอยู่บนหน้าจอ กรุณารอให้รอบปัจจุบันเสร็จก่อน');
            return;
        }

        const targetMode = drawMode;
        const requestedCount =
            targetMode === 'COUNT' ? Math.max(1, countModeAmount) : Math.max(1, prizeDrawAmount);

        setIsPreparingDraw(true);
        let freshSla: { config: typeof slaConfig; version: number };
        let freshParticipants: Participant[];
        let freshPrizes: Prize[];
        let freshLogs: DrawLog[];

        try {
            // AUTHORITATIVE PRE-SPIN FETCH:
            // Pulls the exact latest SLA config, participants, prizes, and logs directly from server
            // RIGHT BEFORE spinning — eliminates mobile WebSocket lag & cross-device config conflicts!
            const [slaRes, pRes, prRes, logsRes] = await Promise.all([
                fetchLatestAuthoritativeSlaConfig(),
                dataService.getParticipants(),
                dataService.getPrizes(),
                dataService.getDrawLogs(),
            ]);
            freshSla = slaRes;
            freshParticipants = pRes;
            freshPrizes = prRes;
            freshLogs = logsRes;

            setParticipants(freshParticipants);
            setPrizes(freshPrizes);
            setDrawLogs(freshLogs);
        } catch (err) {
            setIsPreparingDraw(false);
            const msg = err instanceof Error ? err.message : 'ไม่สามารถดึงข้อมูลล่าสุดก่อนสุ่มได้';
            showToast('error', `เริ่มสุ่มไม่สำเร็จ: ${msg}`);
            return;
        }

        // Re-validate prize availability using fresh DB data
        const freshCurrentPrize =
            targetMode === 'PRIZE'
                ? freshPrizes.find((p) => p.id === effectivePrizeId) || null
                : null;
        const freshRemainingInPrize = freshCurrentPrize
            ? Math.max(0, freshCurrentPrize.total_amount - freshCurrentPrize.drawn_amount)
            : 0;

        if (targetMode === 'PRIZE') {
            if (!freshCurrentPrize) {
                setIsPreparingDraw(false);
                showToast('error', 'กรุณาเลือกของรางวัลก่อนเริ่มสุ่ม');
                return;
            }
            if (freshRemainingInPrize <= 0) {
                setIsPreparingDraw(false);
                showToast('error', 'ของรางวัลนี้ถูกสุ่มครบจำนวนแล้ว กรุณาเลือกรางวัลอื่นหรือเพิ่มจำนวน');
                return;
            }
            if (requestedCount > freshRemainingInPrize) {
                setIsPreparingDraw(false);
                showToast(
                    'error',
                    `รางวัลนี้เหลือเพียง ${freshRemainingInPrize} ชิ้น กรุณาระบุจำนวนไม่เกิน ${freshRemainingInPrize}`
                );
                return;
            }
        }

        // Compute fresh strict no-duplicate pools from authoritative DB state
        const freshNormalWinnerIds = new Set<string>();
        const freshSpecialWinnerIds = new Set<string>();
        let freshMaxNormal = 0;
        let freshMaxSpecial = 0;
        for (const log of freshLogs) {
            if (log.round_type === 'SPECIAL') {
                freshSpecialWinnerIds.add(log.participant_id);
                if (log.round_number > freshMaxSpecial) freshMaxSpecial = log.round_number;
            } else {
                freshNormalWinnerIds.add(log.participant_id);
                if (log.round_number > freshMaxNormal) freshMaxNormal = log.round_number;
            }
        }

        const freshActiveParticipants = freshParticipants.filter(
            (p) => p.status === 'Active' && !freshNormalWinnerIds.has(p.id)
        );
        const freshEligibleSpecialParticipants = freshParticipants.filter(
            (p) => !freshSpecialWinnerIds.has(p.id)
        );

        const candidatePool =
            roundType === 'SPECIAL' ? freshEligibleSpecialParticipants : freshActiveParticipants;

        if (freshParticipants.length === 0) {
            setIsPreparingDraw(false);
            showToast('warning', 'ยังไม่มีรายชื่อผู้เข้าร่วมในระบบ กรุณาอัปโหลด CSV ก่อน');
            return;
        }

        if (candidatePool.length === 0) {
            setIsPreparingDraw(false);
            showToast(
                'warning',
                roundType === 'SPECIAL'
                    ? 'ผู้เข้าร่วมทุกคนได้รับรางวัลรอบพิเศษครบหมดแล้ว (ไม่สามารถได้ซ้ำในรอบพิเศษได้)'
                    : 'ไม่มีผู้เข้าร่วมที่เหลือสำหรับรอบปกติแล้ว (สามารถใช้ปุ่มสุ่มรอบพิเศษเพื่อสุ่มจากผู้ที่ยังไม่เคยได้รางวัลพิเศษได้)'
            );
            return;
        }

        if (requestedCount > candidatePool.length) {
            setIsPreparingDraw(false);
            showToast(
                'warning',
                roundType === 'SPECIAL'
                    ? `เหลือผู้ที่ยังไม่เคยได้รางวัลรอบพิเศษ ${candidatePool.length} คน (คุณระบุ ${requestedCount} คน) — กรุณาลดจำนวนคนสุ่ม`
                    : `เหลือผู้ที่ยังไม่เคยได้รางวัลรอบปกติ ${candidatePool.length} คน (คุณระบุ ${requestedCount} คน) — กรุณาลดจำนวน หรือกดปุ่ม "สุ่มรอบพิเศษ"`
            );
            return;
        }

        const selection = selectWinnersWithSla({
            allParticipants: freshParticipants,
            eligiblePool: candidatePool,
            requestedCount,
            roundType,
            slaConfig: freshSla.config,
            drawLogs: freshLogs,
        });

        if (!selection.ok) {
            setIsPreparingDraw(false);
            showToast('warning', selection.errorMessage);
            return;
        }

        const pickedParticipants = selection.winners;
        const winnerSnapshots: WinnerSnapshot[] = pickedParticipants.map((p) => ({
            id: p.id,
            name: p.name,
            department: p.department,
        }));

        const shufflePool = pickRandomUnique(candidatePool, Math.min(candidatePool.length, 150)).map(
            (p) => p.name
        );

        const targetRoundNumber =
            roundType === 'SPECIAL' ? freshMaxSpecial + 1 : freshMaxNormal + 1;
        const targetPrizeId = targetMode === 'PRIZE' && freshCurrentPrize ? freshCurrentPrize.id : null;
        const targetPrizeName =
            targetMode === 'PRIZE' && freshCurrentPrize
                ? freshCurrentPrize.name
                : countModeNote.trim() || null;
        const targetPrizeDescription =
            targetMode === 'PRIZE' && freshCurrentPrize ? freshCurrentPrize.description : null;

        clearDrawTimers();
        setIsPreparingDraw(false);
        setIsDrawing(true);

        // Automatically unhide Presentation overlay when starting a draw!
        updateState({
            phase: 'COUNTDOWN',
            hideOverlay: false,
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

            updateState({ phase: 'SHUFFLE', roundType });

            const suspenseTimer = setTimeout(() => {
                updateState({ phase: 'SUSPENSE', roundType });

                const revealTimer = setTimeout(async () => {
                    try {
                        const result = await dataService.recordDrawRound({
                            winners: pickedParticipants,
                            roundType,
                            drawMode: targetMode,
                            prizeId: targetPrizeId,
                            prizeName: targetPrizeName,
                        });

                        updateState({
                            phase: 'WINNER',
                            roundType,
                            roundNumber: result.roundNumber || targetRoundNumber,
                            winners: winnerSnapshots,
                        });

                        // Version-guarded post-spin SLA update:
                        // If Super Admin changed SLA on another device mid-spin, preserve their new settings!
                        if (selection.nextRoundRobinVisited || selection.shouldResetModeToRandom) {
                            const updatedVisited = selection.nextRoundRobinVisited;
                            const resetToRandom = Boolean(selection.shouldResetModeToRandom);
                            await applyPostSpinSlaUpdate(
                                freshSla.version,
                                (latestConfig, modifiedDuringSpin) => {
                                    const shouldApplyReset = resetToRandom && !modifiedDuringSpin;
                                    const shouldApplyVisited =
                                        Boolean(updatedVisited) &&
                                        latestConfig.mode === 'ROUND_ROBIN_DEPT';

                                    if (!shouldApplyReset && !shouldApplyVisited) {
                                        return null;
                                    }

                                    return {
                                        ...latestConfig,
                                        ...(shouldApplyReset ? { mode: 'RANDOM' as const } : {}),
                                        ...(shouldApplyVisited && updatedVisited
                                            ? roundType === 'SPECIAL'
                                                ? { roundRobinVisitedSpecial: updatedVisited }
                                                : { roundRobinVisitedNormal: updatedVisited }
                                            : {}),
                                    };
                                }
                            );
                        }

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

        const chronological = [...filteredReportLogs].sort(
            (a, b) => new Date(a.drawn_at).getTime() - new Date(b.drawn_at).getTime()
        );

        const rows = chronological.map((log, idx) => [
            idx + 1,
            formatRoundDisplay(log.round_type, log.round_number),
            log.round_type === 'SPECIAL' ? 'รอบพิเศษ (ไม่ซ้ำในรอบพิเศษ)' : 'รอบปกติ',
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

    const handleVideoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;

        setIsUploadingVideo(true);
        setUploadProgress({ percent: 1, detail: 'กำลังเริ่มอัปโหลดขึ้น Server...' });
        try {
            const uploaded = await videoService.uploadVideo(file, (percent, detail) => {
                setUploadProgress({ percent, detail });
            });
            updateState({
                backgroundVideoUrl: uploaded.url,
                backgroundVideoName: uploaded.name,
            });
            await refreshData();
            if (uploaded.source === 'cloud' || uploaded.source === 'server') {
                showToast(
                    'success',
                    uploaded.source === 'cloud'
                        ? `อัปโหลด "${uploaded.name}" ขึ้น Cloud Server และเปลี่ยนพื้นหลังทุกเครื่องเรียบร้อย`
                        : `อัปโหลด "${uploaded.name}" ขึ้น Server (/api/videos) เรียบร้อย`
                );
            } else {
                await swalAlert(
                    'warning',
                    'บันทึกได้เฉพาะในเครื่องนี้ชั่วคราว',
                    `ยังไม่สามารถอัปโหลดขึ้น Server ได้ (${uploaded.fallbackReason || 'ยังไม่ได้เชื่อมต่อ Supabase'})`
                );
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'อัปโหลดวิดีโอไม่สำเร็จ';
            showToast('error', `อัปโหลด VDO ไม่สำเร็จ: ${msg}`);
        } finally {
            setIsUploadingVideo(false);
            setUploadProgress(null);
        }
    };

    const handleApplyCustomVideoUrl = (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = customVideoUrlInput.trim();
        if (!trimmed) {
            showToast('warning', 'กรุณากรอก URL ของไฟล์วิดีโอ เช่น https://.../video.mp4 หรือ /HNY.mp4');
            return;
        }
        const valid = /^https?:\/\/.+/i.test(trimmed) || trimmed.startsWith('/');
        if (!valid) {
            showToast('error', 'URL วิดีโอต้องขึ้นต้นด้วย https://, http:// หรือ /');
            return;
        }
        const label = decodeURIComponent(trimmed.split('/').pop()?.split('?')[0] || 'Custom Video URL');
        handleSelectVideo(trimmed, label);
        setCustomVideoUrlInput('');
    };

    const handleCopyStorageSql = async () => {
        try {
            await navigator.clipboard.writeText(SUPABASE_STORAGE_SETUP_SQL);
            showToast('success', 'คัดลอก SQL แล้ว — นำไปวางและกด Run ใน Supabase SQL Editor ได้เลย');
        } catch {
            await swalAlert('info', 'SQL สำหรับเปิดใช้งาน Server Storage', SUPABASE_STORAGE_SETUP_SQL);
        }
    };

    const handleSelectVideo = (url: string | null, name: string | null) => {
        updateState({
            backgroundVideoUrl: url,
            backgroundVideoName: name,
        });
        showToast(
            'info',
            url === null
                ? 'ปิด/ลบ VDO พื้นหลังบนหน้าจอ Presentation แล้ว'
                : `เปลี่ยนพื้นหลังเป็น "${name || 'VDO'}" เรียบร้อยแล้ว`
        );
    };

    const handleDeleteVideo = async (item: StoredVideoItem) => {
        const confirmed = await swalConfirm({
            title: 'ยืนยันการลบวิดีโอ?',
            text: `ต้องการลบวิดีโอ "${item.name}" ออกจากระบบใช่หรือไม่?`,
            confirmText: 'ลบวิดีโอ',
            danger: true,
        });
        if (!confirmed) return;
        try {
            await videoService.deleteVideo(item);
            if (drawState.backgroundVideoUrl === item.url) {
                updateState({
                    backgroundVideoUrl: DEFAULT_VIDEO_URL,
                    backgroundVideoName: DEFAULT_VIDEO_NAME,
                });
            }
            await refreshData();
            showToast('success', `ลบวิดีโอ "${item.name}" เรียบร้อยแล้ว`);
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'ลบวิดีโอไม่สำเร็จ';
            showToast('error', `ลบ VDO ไม่สำเร็จ: ${msg}`);
        }
    };

    const activePreviewSrc =
        drawState.backgroundVideoUrl === null
            ? null
            : previewVideo.sourceKey === drawState.backgroundVideoUrl
            ? previewVideo.playableUrl
            : drawState.backgroundVideoUrl.startsWith('idb://')
            ? null
            : drawState.backgroundVideoUrl;

    return (
        <div className="space-y-6">
            {/* Top Status Bar */}
            <div className="no-print flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex items-center gap-2 text-xs font-medium px-3.5 py-1.5 rounded-full bg-white/80 backdrop-blur-md border border-[#E8E0EC] text-[#6E667A] shadow-xs">
                    <Database
                        size={14}
                        className={dataService.isSupabaseConfigured ? 'text-[#4F8A78]' : 'text-[#C49A6C]'}
                    />
                    <span>
                        {dataService.isSupabaseConfigured
                            ? 'เชื่อมต่อฐานข้อมูล Supabase (Realtime Sync)'
                            : 'โหมดใช้งานในเครื่อง (LocalStorage Multi-Tab Sync)'}
                    </span>
                </div>
            </div>

            {/* Luxury Pastel KPI Stat Cards */}
            <div className="no-print grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white/85 backdrop-blur-md border border-[#EAE3EE] shadow-[0_6px_24px_rgba(148,136,166,0.07)] rounded-2xl p-5 flex items-center gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-[#EEF0FA] text-[#6B74A8] flex items-center justify-center shrink-0">
                        <Users size={22} />
                    </div>
                    <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#7A7285]">ผู้เข้าร่วมทั้งหมด</div>
                        <div className="text-2xl sm:text-3xl font-bold text-[#2E2936] leading-tight mt-0.5">
                            {participants.length}
                        </div>
                        <div className="text-[11px] text-[#9A92A5] truncate">
                            เหลือสิทธิ์รอบพิเศษ {specialEligibleCount} คน (ไม่ซ้ำ)
                        </div>
                    </div>
                </div>

                <div className="bg-white/85 backdrop-blur-md border border-[#EAE3EE] shadow-[0_6px_24px_rgba(148,136,166,0.07)] rounded-2xl p-5 flex items-center gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-[#EBF6F2] text-[#457D6C] flex items-center justify-center shrink-0">
                        <Users size={22} />
                    </div>
                    <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#7A7285]">คงเหลือรอบปกติ</div>
                        <div className="text-2xl sm:text-3xl font-bold text-[#457D6C] leading-tight mt-0.5">
                            {activeCount}
                        </div>
                        <div className="text-[11px] text-[#9A92A5] truncate">ยังไม่เคยได้รางวัลรอบปกติ</div>
                    </div>
                </div>

                <div className="bg-white/85 backdrop-blur-md border border-[#EAE3EE] shadow-[0_6px_24px_rgba(148,136,166,0.07)] rounded-2xl p-5 flex items-center gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-[#F9EEF3] text-[#9E6B84] flex items-center justify-center shrink-0">
                        <Hash size={22} />
                    </div>
                    <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#7A7285]">จำนวนรอบที่สุ่มแล้ว</div>
                        <div className="text-2xl sm:text-3xl font-bold text-[#2E2936] leading-tight mt-0.5">
                            {normalRoundCount + specialRoundCount}
                        </div>
                        <div className="text-[11px] text-[#847B90] truncate">
                            ปกติ <strong className="text-[#9E6B84]">{normalRoundCount}</strong> • พิเศษ{' '}
                            <strong className="text-[#B68652]">{specialRoundCount}</strong>
                        </div>
                    </div>
                </div>

                <div className="bg-white/85 backdrop-blur-md border border-[#EAE3EE] shadow-[0_6px_24px_rgba(148,136,166,0.07)] rounded-2xl p-5 flex items-center gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-[#FBF3E8] text-[#B68652] flex items-center justify-center shrink-0">
                        <Trophy size={22} />
                    </div>
                    <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#7A7285]">ผู้ได้รับรางวัลสะสม</div>
                        <div className="text-2xl sm:text-3xl font-bold text-[#B68652] leading-tight mt-0.5">
                            {drawLogs.length}
                        </div>
                        <div className="text-[11px] text-[#9A92A5] truncate">รวมรอบปกติและรอบพิเศษ</div>
                    </div>
                </div>
            </div>

            {/* Pastel Segmented Pill Navigation */}
            <div className="no-print flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex flex-wrap gap-1.5 bg-white/80 backdrop-blur-md border border-[#EAE2EC] p-1.5 rounded-2xl shadow-[0_4px_16px_rgba(148,136,166,0.06)]">
                    <button
                        type="button"
                        onClick={() => setActiveTab('CONTROL')}
                        className={`flex items-center gap-2 px-4 sm:px-5 py-2.5 rounded-xl transition-all font-semibold text-sm ${
                            activeTab === 'CONTROL'
                                ? 'bg-gradient-to-r from-[#A97590] to-[#8C88B8] text-white shadow-sm'
                                : 'text-[#6A6276] hover:bg-[#F7F2F7] hover:text-[#2E2936]'
                        }`}
                    >
                        <MonitorPlay size={17} /> Live Control
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('REPORT')}
                        className={`flex items-center gap-2 px-4 sm:px-5 py-2.5 rounded-xl transition-all font-semibold text-sm ${
                            activeTab === 'REPORT'
                                ? 'bg-gradient-to-r from-[#A97590] to-[#8C88B8] text-white shadow-sm'
                                : 'text-[#6A6276] hover:bg-[#F7F2F7] hover:text-[#2E2936]'
                        }`}
                    >
                        <FileSpreadsheet size={17} /> รายงานผล ({drawLogs.length})
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('PARTICIPANTS')}
                        className={`flex items-center gap-2 px-4 sm:px-5 py-2.5 rounded-xl transition-all font-semibold text-sm ${
                            activeTab === 'PARTICIPANTS'
                                ? 'bg-gradient-to-r from-[#A97590] to-[#8C88B8] text-white shadow-sm'
                                : 'text-[#6A6276] hover:bg-[#F7F2F7] hover:text-[#2E2936]'
                        }`}
                    >
                        <Users size={17} /> รายชื่อผู้เข้าร่วม ({participants.length})
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('PRIZES')}
                        className={`flex items-center gap-2 px-4 sm:px-5 py-2.5 rounded-xl transition-all font-semibold text-sm ${
                            activeTab === 'PRIZES'
                                ? 'bg-gradient-to-r from-[#A97590] to-[#8C88B8] text-white shadow-sm'
                                : 'text-[#6A6276] hover:bg-[#F7F2F7] hover:text-[#2E2936]'
                        }`}
                    >
                        <Gift size={17} /> ของรางวัล ({prizes.length})
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('VIDEO')}
                        className={`flex items-center gap-2 px-4 sm:px-5 py-2.5 rounded-xl transition-all font-semibold text-sm ${
                            activeTab === 'VIDEO'
                                ? 'bg-gradient-to-r from-[#A97590] to-[#8C88B8] text-white shadow-sm'
                                : 'text-[#6A6276] hover:bg-[#F7F2F7] hover:text-[#2E2936]'
                        }`}
                    >
                        <Video size={17} /> พื้นหลัง VDO
                    </button>
                    <button
                        type="button"
                        onClick={handleOpenSlaTab}
                        className={`flex items-center gap-2 px-4 sm:px-5 py-2.5 rounded-xl transition-all font-semibold text-sm ${
                            activeTab === 'SLA'
                                ? 'bg-gradient-to-r from-[#A97590] to-[#8C88B8] text-white shadow-sm'
                                : 'text-[#6A6276] hover:bg-[#F7F2F7] hover:text-[#2E2936]'
                        }`}
                    >
                        <ShieldCheck size={17} />
                        <span>SLA</span>
                    </button>
                </div>
            </div>

            {/* ================= LIVE CONTROL TAB ================= */}
            {activeTab === 'CONTROL' && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                    <div className="lg:col-span-2 space-y-5">
                        {/* Presentation Screen Display Control Card (ซ่อน/แสดง UI โชว์ VDO พื้นหลังล้วน) */}
                        <div
                            className={`rounded-2xl p-4 sm:p-5 border backdrop-blur-md shadow-[0_6px_24px_rgba(148,136,166,0.07)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 transition-colors ${
                                drawState.hideOverlay
                                    ? 'bg-[#F2F1FA]/90 border-[#D5D2EE]'
                                    : 'bg-white/85 border-[#EAE3EE]'
                            }`}
                        >
                            <div className="flex items-center gap-3.5">
                                <div
                                    className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                                        drawState.hideOverlay
                                            ? 'bg-[#E3E1F5] text-[#64609A]'
                                            : 'bg-[#F6EEF3] text-[#9E6B84]'
                                    }`}
                                >
                                    <Tv size={20} />
                                </div>
                                <div>
                                    <div className="font-bold text-[#2E2936] text-sm sm:text-base flex items-center gap-2">
                                        <span>การแสดงผลหน้าจอ Presentation</span>
                                        <span
                                            className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                                                drawState.hideOverlay
                                                    ? 'bg-[#E2E0F5] text-[#5B5691]'
                                                    : 'bg-[#ECF6F2] text-[#3F7362]'
                                            }`}
                                        >
                                            {drawState.hideOverlay ? 'โชว์ VDO พื้นหลังล้วน' : 'แสดงกล่องสุ่มอยู่'}
                                        </span>
                                    </div>
                                    <p className="text-xs text-[#7D758A] mt-0.5">
                                        VDO ปัจจุบัน:{' '}
                                        <strong className="text-[#4A4256]">
                                            {drawState.backgroundVideoUrl
                                                ? drawState.backgroundVideoName || 'Custom VDO'
                                                : 'ปิดอยู่ (ไม่มี VDO พื้นหลัง)'}
                                        </strong>
                                    </p>
                                </div>
                            </div>

                            <div className="flex flex-wrap gap-2 w-full sm:w-auto">
                                <button
                                    type="button"
                                    onClick={() => setActiveTab('VIDEO')}
                                    className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl font-semibold text-xs sm:text-sm bg-white hover:bg-[#FAF6FB] text-[#6A6276] border border-[#E4DCE8] transition-colors"
                                >
                                    <Video size={15} />
                                    <span>เปลี่ยน VDO</span>
                                </button>
                                <button
                                    type="button"
                                    disabled={isDrawing}
                                    onClick={handleToggleOverlay}
                                    className={`flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-semibold text-xs sm:text-sm transition-all border disabled:opacity-50 ${
                                        drawState.hideOverlay
                                            ? 'bg-gradient-to-r from-[#8E88BE] to-[#A67896] text-white border-transparent shadow-sm hover:opacity-95'
                                            : 'bg-[#F6F1F8] hover:bg-[#EDE4F1] text-[#6D5578] border-[#DFD2E6]'
                                    }`}
                                >
                                    {drawState.hideOverlay ? (
                                        <>
                                            <Eye size={16} />
                                            <span>แสดงหน้าจอสุ่ม</span>
                                        </>
                                    ) : (
                                        <>
                                            <EyeOff size={16} />
                                            <span>ซ่อนการสุ่ม (โชว์ VDO)</span>
                                        </>
                                    )}
                                </button>
                            </div>
                        </div>

                        {/* Main Control Panel */}
                        <div className="bg-white/85 backdrop-blur-md border border-[#EAE3EE] shadow-[0_8px_30px_rgba(148,136,166,0.08)] rounded-3xl p-6 relative overflow-hidden">
                            <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-[#D9B4C6] via-[#B4ADE0] to-[#DFC5A0]" />

                            {/* Mode Switcher: 2 ประเภทใหญ่ */}
                            <div className="mb-6">
                                <label className="block text-xs font-semibold uppercase tracking-wider text-[#8C8399] mb-2.5">
                                    เลือกประเภทการสุ่ม (2 ประเภท)
                                </label>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                    <button
                                        type="button"
                                        disabled={isDrawing}
                                        onClick={() => handleModeSwitch('COUNT')}
                                        className={`p-4 rounded-2xl border-2 text-left transition-all disabled:opacity-50 ${
                                            drawMode === 'COUNT'
                                                ? 'border-[#B887A0] bg-[#FBF4F8] shadow-[0_4px_16px_rgba(184,135,160,0.12)]'
                                                : 'border-[#ECE6F0] bg-[#FAF8FB] hover:bg-[#F5F1F7]'
                                        }`}
                                    >
                                        <div className="flex items-center justify-between gap-2 mb-1">
                                            <span className="font-bold text-sm sm:text-base text-[#2E2936] flex items-center gap-2">
                                                <Users size={17} className="text-[#9E6B84]" />
                                                1. สุ่มตามจำนวนคน (ไม่ระบุของรางวัล)
                                            </span>
                                            {drawMode === 'COUNT' && (
                                                <span className="text-[11px] font-semibold bg-[#9E6B84] text-white px-2.5 py-0.5 rounded-full shrink-0">
                                                    แนะนำ
                                                </span>
                                            )}
                                        </div>
                                        <p className="text-xs text-[#7D758A]">
                                            ระบุจำนวนคนต่อรอบ เช่น 10 คน แล้วสุ่มแสดงรายชื่อทั้งหมดพร้อมกันทันที
                                        </p>
                                    </button>

                                    <button
                                        type="button"
                                        disabled={isDrawing}
                                        onClick={() => handleModeSwitch('PRIZE')}
                                        className={`p-4 rounded-2xl border-2 text-left transition-all disabled:opacity-50 ${
                                            drawMode === 'PRIZE'
                                                ? 'border-[#969CC9] bg-[#F4F5FB] shadow-[0_4px_16px_rgba(150,156,201,0.14)]'
                                                : 'border-[#ECE6F0] bg-[#FAF8FB] hover:bg-[#F5F1F7]'
                                        }`}
                                    >
                                        <div className="flex items-center justify-between gap-2 mb-1">
                                            <span className="font-bold text-sm sm:text-base text-[#2E2936] flex items-center gap-2">
                                                <Gift size={17} className="text-[#7E87B8]" />
                                                2. สุ่มแบบระบุของรางวัล
                                            </span>
                                        </div>
                                        <p className="text-xs text-[#7D758A]">
                                            เลือกของรางวัลจากรายการที่ตั้งไว้ ตัดจำนวนคงเหลืออัตโนมัติเหมือนเดิม
                                        </p>
                                    </button>
                                </div>
                            </div>

                            {/* MODE 1: COUNT MODE */}
                            {drawMode === 'COUNT' && (
                                <div className="space-y-4 mb-6">
                                    <div className="bg-gradient-to-br from-[#FCF7FA] via-[#F9F6FC] to-[#F6F8FC] border border-[#EAE1EE] rounded-2xl p-5">
                                        <div className="flex flex-wrap items-center justify-between gap-2 mb-3.5">
                                            <label className="text-base font-bold text-[#2E2936]">
                                                ระบุจำนวนคนที่จะสุ่มในรอบนี้
                                            </label>
                                            <span className="text-xs font-medium text-[#7B7387]">
                                                รอบปกติถัดไป:{' '}
                                                <strong className="text-[#9E6B84]">รอบที่ {nextNormalRound}</strong> •
                                                รอบพิเศษถัดไป:{' '}
                                                <strong className="text-[#B68652]">ครั้งที่ {nextSpecialRound}</strong>
                                            </span>
                                        </div>

                                        <div className="flex flex-col sm:flex-row gap-3.5 items-stretch sm:items-center">
                                            <div className="flex items-center gap-2.5">
                                                <input
                                                    type="number"
                                                    min={1}
                                                    max={Math.max(participants.length, 100)}
                                                    disabled={isDrawing}
                                                    value={countModeAmount}
                                                    onChange={(e) =>
                                                        handleCountAmountChange(parseInt(e.target.value, 10) || 1)
                                                    }
                                                    className="w-28 text-center text-3xl font-bold text-[#8E5B75] bg-white border-2 border-[#DEC8D4] rounded-2xl py-2.5 px-3 focus:outline-none focus:border-[#A8758E] disabled:opacity-50 shadow-xs"
                                                />
                                                <span className="text-lg font-semibold text-[#5C5368]">คน</span>
                                            </div>

                                            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-4 xl:grid-cols-6 gap-2 flex-1">
                                                {QUICK_COUNTS.map((preset) => (
                                                    <button
                                                        key={preset}
                                                        type="button"
                                                        disabled={isDrawing}
                                                        onClick={() => handleCountAmountChange(preset)}
                                                        className={`px-2.5 py-2 rounded-xl text-sm font-semibold border transition-all whitespace-nowrap disabled:opacity-50 ${
                                                            countModeAmount === preset
                                                                ? 'bg-[#9E6B84] text-white border-[#9E6B84] shadow-xs'
                                                                : 'bg-white/90 text-[#5C5368] border-[#E5DCE8] hover:border-[#C5A0B3] hover:bg-[#FCF7FA]'
                                                        }`}
                                                    >
                                                        {preset} คน
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        <div className="mt-4">
                                            <label className="block text-xs font-semibold text-[#7E768A] mb-1.5">
                                                ชื่อหัวข้อรอบ / หมายเหตุ (ไม่บังคับ — เว้นว่างได้)
                                            </label>
                                            <input
                                                type="text"
                                                disabled={isDrawing}
                                                value={countModeNote}
                                                onChange={(e) => setCountModeNote(e.target.value)}
                                                placeholder="เช่น รางวัลขวัญถุง, รางวัลพิเศษจากผู้บริหาร หรือเว้นว่างไว้"
                                                className="w-full bg-white/95 border border-[#E5DCE8] rounded-xl px-4 py-2.5 text-sm text-[#2E2936] placeholder:text-[#ABA3B6] focus:outline-none focus:border-[#A8758E] disabled:opacity-50"
                                            />
                                        </div>
                                    </div>
                                </div>
                            )}

                            {/* MODE 2: PRIZE MODE */}
                            {drawMode === 'PRIZE' && (
                                <div className="space-y-4 mb-6">
                                    <div>
                                        <label className="block text-sm font-semibold text-[#4A4256] mb-2">
                                            เลือกของรางวัลที่จะสุ่ม
                                        </label>
                                        <select
                                            disabled={isDrawing}
                                            className="w-full bg-[#FAF8FB] border-2 border-[#E4DCEB] rounded-2xl p-3.5 text-base font-medium text-[#2E2936] focus:outline-none focus:border-[#9B96C4] focus:bg-white transition-colors disabled:opacity-50"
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
                                        <div className="bg-[#F4F5FB] p-5 rounded-2xl border border-[#DFDFEF] flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                                            <div>
                                                <h3 className="text-lg font-bold text-[#5E6598] mb-0.5">
                                                    {currentPrize.name}
                                                </h3>
                                                <p className="text-[#726A7E] text-sm">
                                                    {currentPrize.description || 'ไม่มีรายละเอียดเพิ่มเติม'}
                                                </p>
                                            </div>
                                            <div className="flex items-center gap-5">
                                                <div>
                                                    <label className="block text-xs font-semibold text-[#7A7285] mb-1">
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
                                                                Math.max(
                                                                    1,
                                                                    Math.min(
                                                                        remainingInPrize || 1,
                                                                        parseInt(e.target.value, 10) || 1
                                                                    )
                                                                )
                                                            )
                                                        }
                                                        className="w-20 text-center text-xl font-bold bg-white border-2 border-[#D4D6EC] text-[#4E568A] rounded-xl py-1 focus:outline-none focus:border-[#8D92C2]"
                                                    />
                                                </div>
                                                <div className="text-right">
                                                    <div className="text-xs text-[#7A7285] font-semibold">คงเหลือ</div>
                                                    <div className="text-3xl font-bold text-[#2E2936]">
                                                        {remainingInPrize}
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* PRIMARY DRAW ACTION: VIVID RED 2-STEP SAFETY COVER + HIDDEN SPECIAL DRAW */}
                            {(() => {
                                const isAnySpinning =
                                    isDrawing ||
                                    isPreparingDraw ||
                                    drawState.phase === 'COUNTDOWN' ||
                                    drawState.phase === 'SHUFFLE' ||
                                    drawState.phase === 'SUSPENSE';
                                const drawQty =
                                    drawMode === 'COUNT' ? countModeAmount : prizeDrawAmount;
                                const prizeUnavailable =
                                    drawMode === 'PRIZE' &&
                                    (!currentPrize || remainingInPrize <= 0);
                                const normalDisabled =
                                    isAnySpinning || activeCount === 0 || prizeUnavailable;
                                const specialDisabled =
                                    isAnySpinning || specialEligibleCount === 0 || prizeUnavailable;
                                const isNormalArmed =
                                    armedDrawType === 'NORMAL' && !normalDisabled;
                                const isSpecialArmed =
                                    armedDrawType === 'SPECIAL' && !specialDisabled;

                                return (
                                    <div className="space-y-3.5">
                                        {/* MAIN RED NORMAL DRAW BUTTON WITH 2-STEP PROTECTIVE COVER */}
                                        <div
                                            className={`relative rounded-2xl overflow-hidden transition-all ${
                                                isNormalArmed
                                                    ? 'ring-4 ring-red-400/60 shadow-[0_14px_36px_rgba(220,38,38,0.42)]'
                                                    : 'shadow-[0_10px_28px_rgba(220,38,38,0.28)]'
                                            }`}
                                        >
                                            {/* Step 2: Vivid Red Launch Button (underneath protective cover) */}
                                            <button
                                                type="button"
                                                disabled={normalDisabled || !isNormalArmed}
                                                onClick={() => void startDrawSequence('NORMAL')}
                                                className={`w-full bg-gradient-to-r from-[#DC2626] via-[#E11D48] to-[#B91C1C] hover:brightness-110 text-white font-bold py-6 px-6 flex flex-col items-center justify-center gap-1.5 transition-all active:scale-[0.99] ${
                                                    normalDisabled
                                                        ? 'opacity-45 cursor-not-allowed'
                                                        : isNormalArmed
                                                        ? 'cursor-pointer'
                                                        : 'pointer-events-none select-none'
                                                }`}
                                            >
                                                {isNormalArmed && (
                                                    <span className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-white/20 border border-white/40 text-[11px] font-bold tracking-wide animate-pulse">
                                                        <Unlock size={12} />
                                                        ขั้นที่ 2/2 • กดยืนยันเริ่มสุ่มทันที
                                                    </span>
                                                )}
                                                <div className="flex items-center gap-2.5 text-xl sm:text-2xl drop-shadow-xs">
                                                    <Play fill="white" size={22} />
                                                    <span>
                                                        {isPreparingDraw
                                                            ? 'กำลังเตรียมสุ่ม...'
                                                            : `สุ่มรอบที่ ${nextNormalRound} (${drawQty} คน)`}
                                                    </span>
                                                </div>
                                                <span className="text-xs sm:text-sm font-medium text-white/95">
                                                    รอบปกติ • สุ่มเฉพาะผู้ที่ยังไม่เคยได้รางวัล (เหลือ {activeCount} คน)
                                                </span>
                                            </button>

                                            {/* Step 1: Translucent Safety Guard Cover ("บังไว้กันกดพลาด") */}
                                            {!isNormalArmed && (
                                                <button
                                                    type="button"
                                                    disabled={normalDisabled}
                                                    onClick={() => armDrawButton('NORMAL')}
                                                    className="absolute inset-0 z-10 w-full h-full bg-[#450A0A]/65 hover:bg-[#450A0A]/55 backdrop-blur-[2px] border-2 border-red-300/60 rounded-2xl flex flex-col items-center justify-center gap-1.5 px-5 text-white transition-all disabled:opacity-75 disabled:cursor-not-allowed cursor-pointer"
                                                    style={{
                                                        backgroundImage:
                                                            'repeating-linear-gradient(-45deg, rgba(255,255,255,0.06), rgba(255,255,255,0.06) 10px, rgba(0,0,0,0.08) 10px, rgba(0,0,0,0.08) 20px)',
                                                    }}
                                                >
                                                    <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-red-600/95 border border-red-300/70 text-xs sm:text-sm font-bold shadow-sm">
                                                        <Lock size={14} />
                                                        <span>
                                                            {isPreparingDraw
                                                                ? 'กำลังเตรียมสุ่ม...'
                                                                : isAnySpinning
                                                                ? 'กำลังดำเนินการสุ่มอยู่...'
                                                                : `ขั้นที่ 1/2: แตะเปิดฝาปลดล็อกปุ่มสุ่ม (รอบที่ ${nextNormalRound} • ${drawQty} คน)`}
                                                        </span>
                                                    </span>
                                                    <span className="text-[11px] sm:text-xs font-medium text-red-100/95">
                                                        {normalDisabled && !isAnySpinning
                                                            ? activeCount === 0
                                                                ? 'ไม่มีผู้มีสิทธิ์เหลือสำหรับรอบปกติแล้ว'
                                                                : 'กรุณาเลือกของรางวัลที่ยังมีคงเหลือก่อน'
                                                            : `ป้องกันการกดพลาด 2 สเต็ป • เหลือผู้มีสิทธิ์รอบปกติ ${activeCount} คน`}
                                                    </span>
                                                </button>
                                            )}

                                            {/* Quick Re-lock Button while armed */}
                                            {isNormalArmed && (
                                                <button
                                                    type="button"
                                                    onClick={disarmDraw}
                                                    className="absolute top-2.5 right-2.5 z-20 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-black/30 hover:bg-black/45 text-white text-[11px] font-semibold border border-white/30 backdrop-blur-xs transition-colors"
                                                >
                                                    <Lock size={11} /> ปิดฝาล็อก
                                                </button>
                                            )}
                                        </div>

                                        {/* SPECIAL DRAW ZONE: HIDDEN BEHIND EYE-OFF TOGGLE BY DEFAULT */}
                                        {!showSpecialDraw ? (
                                            <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 rounded-2xl bg-[#FAF7F2] border border-dashed border-[#E6D5BC]">
                                                <div className="flex items-center gap-2 text-xs text-[#8A7355] font-medium">
                                                    <EyeOff size={15} className="text-[#B68652] shrink-0" />
                                                    <span>
                                                        ปุ่มสุ่มรอบพิเศษถูกซ่อนไว้ (กันกดผิด) • เหลือสิทธิ์ {specialEligibleCount}/{participants.length} คน
                                                    </span>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => setShowSpecialDraw(true)}
                                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-white hover:bg-[#FCF6EC] text-[#9A6A32] border border-[#E6CFAF] transition-colors"
                                                >
                                                    <Eye size={14} /> เปิดแสดงปุ่มสุ่มพิเศษ
                                                </button>
                                            </div>
                                        ) : (
                                            <div className="rounded-2xl p-3.5 bg-[#FCF8F0] border border-[#EED9B8] space-y-2.5">
                                                <div className="flex items-center justify-between gap-2">
                                                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#8A6130]">
                                                        <Sparkles size={14} className="text-[#C49A6C]" />
                                                        โซนสุ่มรอบพิเศษ (รอบพิเศษ #{nextSpecialRound})
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setShowSpecialDraw(false);
                                                            if (armedDrawType === 'SPECIAL') {
                                                                disarmDraw();
                                                            }
                                                        }}
                                                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-white hover:bg-[#F7EFE2] text-[#7D6445] border border-[#E6D3B5] transition-colors"
                                                    >
                                                        <EyeOff size={13} /> ซ่อนปุ่ม (ปิดตา)
                                                    </button>
                                                </div>

                                                <div
                                                    className={`relative rounded-xl overflow-hidden transition-all ${
                                                        isSpecialArmed
                                                            ? 'ring-4 ring-amber-400/60 shadow-[0_12px_28px_rgba(204,160,108,0.42)]'
                                                            : ''
                                                    }`}
                                                >
                                                    {/* Step 2: Special Gold Draw Button */}
                                                    <button
                                                        type="button"
                                                        disabled={specialDisabled || !isSpecialArmed}
                                                        onClick={() =>
                                                            void startDrawSequence('SPECIAL')
                                                        }
                                                        className={`w-full bg-gradient-to-r from-[#E6CCA4] via-[#D8B584] to-[#CCA06C] hover:brightness-105 text-[#38291A] font-bold py-4 px-5 flex flex-col items-center justify-center gap-1 border border-[#EED9B8] transition-all active:scale-[0.99] ${
                                                            specialDisabled
                                                                ? 'opacity-45 cursor-not-allowed'
                                                                : isSpecialArmed
                                                                ? 'cursor-pointer'
                                                                : 'pointer-events-none select-none'
                                                        }`}
                                                    >
                                                        {isSpecialArmed && (
                                                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#38291A]/15 text-[#38291A] text-[11px] font-bold animate-pulse">
                                                                <Unlock size={11} />
                                                                ขั้นที่ 2/2 • กดยืนยันเริ่มสุ่มรอบพิเศษ
                                                            </span>
                                                        )}
                                                        <div className="flex items-center gap-2 text-lg sm:text-xl">
                                                            <Sparkles size={20} />
                                                            <span>
                                                                {isPreparingDraw
                                                                    ? 'กำลังเตรียมสุ่ม...'
                                                                    : `สุ่มรอบพิเศษ #${nextSpecialRound} (${drawQty} คน)`}
                                                            </span>
                                                        </div>
                                                        <span className="text-xs font-semibold text-[#5A422B]">
                                                            รางวัลพิเศษ • รวมผู้ได้รางวัลปกติ (เหลือ {specialEligibleCount}/{participants.length} คน • ไม่ซ้ำในรอบพิเศษ)
                                                        </span>
                                                    </button>

                                                    {/* Step 1: Safety Guard Cover over Special Button */}
                                                    {!isSpecialArmed && (
                                                        <button
                                                            type="button"
                                                            disabled={specialDisabled}
                                                            onClick={() => armDrawButton('SPECIAL')}
                                                            className="absolute inset-0 z-10 w-full h-full bg-[#3B2A19]/65 hover:bg-[#3B2A19]/55 backdrop-blur-[2px] border-2 border-amber-300/60 rounded-xl flex flex-col items-center justify-center gap-1 px-4 text-amber-50 transition-all disabled:opacity-75 disabled:cursor-not-allowed cursor-pointer"
                                                            style={{
                                                                backgroundImage:
                                                                    'repeating-linear-gradient(-45deg, rgba(255,255,255,0.06), rgba(255,255,255,0.06) 10px, rgba(0,0,0,0.08) 10px, rgba(0,0,0,0.08) 20px)',
                                                            }}
                                                        >
                                                            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#B68652] border border-amber-200/70 text-xs font-bold text-white shadow-sm">
                                                                <Lock size={13} />
                                                                <span>
                                                                    ขั้นที่ 1/2: แตะปลดล็อกปุ่มสุ่มรอบพิเศษ #{nextSpecialRound} ({drawQty} คน)
                                                                </span>
                                                            </span>
                                                            <span className="text-[11px] text-amber-100/95">
                                                                เหลือผู้มีสิทธิ์รอบพิเศษ {specialEligibleCount}/{participants.length} คน (ไม่ซ้ำในรอบพิเศษ)
                                                            </span>
                                                        </button>
                                                    )}

                                                    {isSpecialArmed && (
                                                        <button
                                                            type="button"
                                                            onClick={disarmDraw}
                                                            className="absolute top-2 right-2 z-20 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[#38291A]/20 hover:bg-[#38291A]/35 text-[#38291A] text-[11px] font-semibold transition-colors"
                                                        >
                                                            <Lock size={11} /> ปิดฝาล็อก
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                );
                            })()}

                            {/* Cancel / Reset Screen Button */}
                            <div className="flex gap-3 mt-4">
                                <button
                                    type="button"
                                    onClick={handleCancelOrResetScreen}
                                    className={`flex-1 font-semibold py-3 rounded-xl text-sm flex items-center justify-center gap-2 transition-colors border ${
                                        isDrawing
                                            ? 'bg-[#C86D7C] text-white border-[#B95D6D] hover:bg-[#BC5F6F] shadow-sm animate-pulse'
                                            : 'bg-[#F6F2F7] hover:bg-[#EDE6F0] text-[#5F566B] border-[#E4DBE8]'
                                    }`}
                                >
                                    <RotateCcw size={15} />
                                    {isDrawing
                                        ? 'ยกเลิกการสุ่มทันที (Cancel Draw — ไม่บันทึกผล)'
                                        : 'รีเซ็ตหน้าจอแสดงผลกลับสู่หน้าพร้อมสุ่ม'}
                                </button>
                            </div>

                            {/* Latest Revealed Winners Preview */}
                            {drawState.phase === 'WINNER' && drawState.winners.length > 0 && (
                                <div className="mt-6 p-4 rounded-2xl bg-[#FBF6F0] border border-[#EEDEC9]">
                                    <div className="flex items-center justify-between mb-3">
                                        <span className="font-bold text-sm text-[#4A3B2D] flex items-center gap-2">
                                            <Trophy size={16} className="text-[#C49A6C]" />
                                            ผลล่าสุดบนหน้าจอ:{' '}
                                            <span
                                                className={
                                                    drawState.roundType === 'SPECIAL'
                                                        ? 'text-[#B07E46]'
                                                        : 'text-[#9E6B84]'
                                                }
                                            >
                                                {formatRoundDisplay(drawState.roundType, drawState.roundNumber)}
                                            </span>{' '}
                                            ({drawState.winners.length} ท่าน)
                                        </span>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                        {drawState.winners.map((w, idx) => (
                                            <div
                                                key={`${w.id}-${idx}`}
                                                className="bg-white/90 rounded-xl px-3 py-2 border border-[#F0E4D4] flex items-center gap-2.5 text-sm"
                                            >
                                                <span className="w-6 h-6 rounded-lg bg-[#F6EEF3] text-[#9E6B84] font-bold text-xs flex items-center justify-center shrink-0">
                                                    {idx + 1}
                                                </span>
                                                <span className="font-semibold text-[#2E2936] truncate">{w.name}</span>
                                                <span className="text-xs text-[#9B93A7] font-mono ml-auto shrink-0">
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
                        <div className="bg-white/85 backdrop-blur-md border border-[#EAE3EE] shadow-[0_8px_30px_rgba(148,136,166,0.08)] rounded-3xl p-6 h-full flex flex-col">
                            <div className="flex items-center justify-between mb-4">
                                <h2 className="text-base font-bold text-[#2E2936] flex items-center gap-2">
                                    <Trophy className="text-[#C49A6C]" size={19} /> ประวัติการสุ่มล่าสุด
                                </h2>
                                <button
                                    type="button"
                                    onClick={() => setActiveTab('REPORT')}
                                    className="text-xs font-semibold text-[#9E6B84] hover:underline"
                                >
                                    ดูรายงานทั้งหมด →
                                </button>
                            </div>

                            <div className="space-y-3 flex-1 overflow-y-auto max-h-[580px] pr-1">
                                {roundGroups.slice(0, 8).map((group) => (
                                    <div
                                        key={group.key}
                                        className={`p-3.5 rounded-2xl border ${
                                            group.roundType === 'SPECIAL'
                                                ? 'bg-[#FCF7EE] border-[#EEDBC0]'
                                                : 'bg-[#FAF7FB] border-[#ECE4F0]'
                                        }`}
                                    >
                                        <div className="flex items-center justify-between gap-2 mb-2">
                                            <span
                                                className={`text-xs font-bold px-2.5 py-0.5 rounded-full inline-flex items-center gap-1 ${
                                                    group.roundType === 'SPECIAL'
                                                        ? 'bg-[#E5C89C] text-[#3E2C1B]'
                                                        : 'bg-[#A6748E] text-white'
                                                }`}
                                            >
                                                {group.roundType === 'SPECIAL' && <Sparkles size={11} />}
                                                {formatRoundDisplay(group.roundType, group.roundNumber)}
                                            </span>
                                            <span className="text-xs font-medium text-[#81788E]">
                                                {group.logs.length} ท่าน
                                            </span>
                                        </div>
                                        {group.prizeName && (
                                            <div className="text-xs font-medium text-[#6B6378] mb-1.5 truncate">
                                                {group.prizeName}
                                            </div>
                                        )}
                                        <div className="flex flex-wrap gap-1.5">
                                            {group.logs.slice(0, 6).map((l) => (
                                                <span
                                                    key={l.id}
                                                    className="text-xs bg-white/90 border border-[#E7E0EC] px-2 py-0.5 rounded-lg font-medium text-[#423B4D]"
                                                >
                                                    {l.participant_name}
                                                </span>
                                            ))}
                                            {group.logs.length > 6 && (
                                                <span className="text-xs text-[#8C8399] font-medium px-1 py-0.5">
                                                    +{group.logs.length - 6} คน
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                ))}

                                {roundGroups.length === 0 && (
                                    <div className="text-[#9E95AA] text-center py-14 font-medium text-sm">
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
                <div className="bg-white/85 backdrop-blur-md border border-[#EAE3EE] shadow-[0_8px_30px_rgba(148,136,166,0.08)] rounded-3xl p-6 space-y-6">
                    <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                        <div>
                            <h2 className="text-2xl font-bold text-[#2E2936] flex items-center gap-2.5">
                                <FileSpreadsheet className="text-[#9E6B84]" /> รายงานผลการสุ่มรางวัล
                            </h2>
                            <p className="text-sm text-[#787085] mt-0.5">
                                ระบุชัดเจนทั้ง <strong className="text-[#3C3346]">1. รอบที่เท่าไหร่</strong> และ{' '}
                                <strong className="text-[#B07E46]">2. รอบพิเศษ</strong> (รวมผู้ได้รางวัลปกติแล้ว แต่ไม่ซ้ำในรอบพิเศษ)
                            </p>
                        </div>

                        <div className="no-print flex flex-wrap gap-2.5">
                            <button
                                type="button"
                                onClick={handleExportReportCsv}
                                className="bg-[#5A9381] text-white hover:bg-[#4E8372] font-semibold px-4 py-2.5 rounded-xl flex items-center gap-2 text-sm shadow-xs transition-colors"
                            >
                                <Download size={16} /> Export CSV (Excel)
                            </button>
                            <button
                                type="button"
                                onClick={() => window.print()}
                                className="bg-[#F6F2F7] text-[#5B5268] hover:bg-[#ECE5EF] font-semibold px-4 py-2.5 rounded-xl flex items-center gap-2 text-sm border border-[#E4DCE8] transition-colors"
                            >
                                <Printer size={16} /> พิมพ์รายงาน
                            </button>
                        </div>
                    </div>

                    {/* Report Summary Strip */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                        <div className="bg-[#FAF4F7] border border-[#EEDEE7] rounded-2xl p-4">
                            <div className="text-xs font-semibold text-[#8E6479]">รอบปกติทั้งหมด</div>
                            <div className="text-2xl font-bold text-[#9E6B84] mt-0.5">{normalRoundCount} รอบ</div>
                        </div>
                        <div className="bg-[#FCF6EC] border border-[#EEDCC2] rounded-2xl p-4">
                            <div className="text-xs font-semibold text-[#9C7244]">⭐ รอบพิเศษทั้งหมด (ไม่ซ้ำในรอบพิเศษ)</div>
                            <div className="text-2xl font-bold text-[#B68652] mt-0.5">{specialRoundCount} รอบ</div>
                        </div>
                        <div className="bg-[#EFF7F4] border border-[#D2E8E0] rounded-2xl p-4">
                            <div className="text-xs font-semibold text-[#4B7E6D]">จำนวนผู้ได้รับรางวัลตามตัวกรอง</div>
                            <div className="text-2xl font-bold text-[#3F7362] mt-0.5">
                                {filteredReportLogs.length} รายการ
                            </div>
                        </div>
                    </div>

                    {/* Filter Bar */}
                    <div className="no-print flex flex-wrap items-center justify-between gap-3 bg-[#FAF7FB] p-3.5 rounded-2xl border border-[#EAE2EE]">
                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                onClick={() => {
                                    setReportTypeFilter('ALL');
                                    setReportRoundFilter('ALL');
                                }}
                                className={`px-3.5 py-1.5 rounded-xl text-sm font-semibold transition-colors ${
                                    reportTypeFilter === 'ALL'
                                        ? 'bg-[#463D52] text-white'
                                        : 'bg-white text-[#6A6276] border border-[#E5DCE9] hover:bg-[#F4EFF6]'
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
                                className={`px-3.5 py-1.5 rounded-xl text-sm font-semibold transition-colors ${
                                    reportTypeFilter === 'NORMAL'
                                        ? 'bg-[#9E6B84] text-white'
                                        : 'bg-white text-[#865870] border border-[#EADAE3] hover:bg-[#FAF2F6]'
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
                                className={`px-3.5 py-1.5 rounded-xl text-sm font-semibold inline-flex items-center gap-1 transition-colors ${
                                    reportTypeFilter === 'SPECIAL'
                                        ? 'bg-[#D8B584] text-[#38291A]'
                                        : 'bg-white text-[#9D7142] border border-[#EEDBC1] hover:bg-[#FCF6EC]'
                                }`}
                            >
                                <Sparkles size={14} /> รอบพิเศษ (
                                {drawLogs.filter((l) => l.round_type === 'SPECIAL').length})
                            </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                            <select
                                value={reportRoundFilter}
                                onChange={(e) => setReportRoundFilter(e.target.value)}
                                className="bg-white border border-[#E2D9E7] rounded-xl px-3 py-1.5 text-sm font-medium text-[#4A4256] focus:outline-none focus:border-[#A8758E]"
                            >
                                <option value="ALL">แสดงทุกรอบ</option>
                                {roundGroups.map((g) => (
                                    <option key={g.key} value={g.key}>
                                        {formatRoundDisplay(g.roundType, g.roundNumber)} ({g.logs.length} คน)
                                    </option>
                                ))}
                            </select>

                            <div className="inline-flex rounded-xl border border-[#E2D9E7] bg-white overflow-hidden p-0.5">
                                <button
                                    type="button"
                                    onClick={() => setReportViewMode('TABLE')}
                                    className={`px-3 py-1 rounded-lg text-xs font-semibold ${
                                        reportViewMode === 'TABLE'
                                            ? 'bg-[#9E6B84] text-white'
                                            : 'text-[#6D6579] hover:bg-[#F6F1F7]'
                                    }`}
                                >
                                    ตารางรวม
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setReportViewMode('GROUPED')}
                                    className={`px-3 py-1 rounded-lg text-xs font-semibold ${
                                        reportViewMode === 'GROUPED'
                                            ? 'bg-[#9E6B84] text-white'
                                            : 'text-[#6D6579] hover:bg-[#F6F1F7]'
                                    }`}
                                >
                                    แยกตามรอบ
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* TABLE VIEW */}
                    {reportViewMode === 'TABLE' && (
                        <div className="overflow-x-auto border border-[#EAE2EE] rounded-2xl">
                            <table className="w-full text-left border-collapse">
                                <thead className="bg-[#F7F3F8] text-[#5B5268] text-xs uppercase border-b border-[#EAE2EE]">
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
                                <tbody className="divide-y divide-[#F0EAF3] text-sm">
                                    {filteredReportLogs.map((log, idx) => (
                                        <tr
                                            key={log.id}
                                            className={
                                                log.round_type === 'SPECIAL'
                                                    ? 'bg-[#FDF9F1]/80 hover:bg-[#FBF3E4]'
                                                    : 'hover:bg-[#FAF7FB]'
                                            }
                                        >
                                            <td className="py-3 px-4 text-[#9A91A6] font-mono text-xs">{idx + 1}</td>
                                            <td className="py-3 px-4 font-semibold text-[#2E2936] whitespace-nowrap">
                                                {formatRoundDisplay(log.round_type, log.round_number)}
                                            </td>
                                            <td className="py-3 px-4 whitespace-nowrap">
                                                {log.round_type === 'SPECIAL' ? (
                                                    <span className="inline-flex items-center gap-1 bg-[#FCF2DF] text-[#9A6D3B] border border-[#EBD4B0] font-semibold px-2.5 py-1 rounded-full text-xs">
                                                        <Sparkles size={11} /> รอบพิเศษ
                                                    </span>
                                                ) : (
                                                    <span className="inline-flex items-center bg-[#EEF0FA] text-[#5B649B] border border-[#D8DCF2] font-semibold px-2.5 py-1 rounded-full text-xs">
                                                        รอบปกติ
                                                    </span>
                                                )}
                                            </td>
                                            <td className="py-3 px-4 text-[#6B6278]">
                                                {log.prize_name ||
                                                    (log.round_type === 'SPECIAL'
                                                        ? 'รางวัลพิเศษ (ไม่ระบุของรางวัล)'
                                                        : 'ไม่ระบุของรางวัล')}
                                            </td>
                                            <td className="py-3 px-4 font-mono text-xs text-[#7E768A]">
                                                {log.participant_id}
                                            </td>
                                            <td className="py-3 px-4 font-bold text-[#2E2936]">
                                                {log.participant_name}
                                            </td>
                                            <td className="py-3 px-4 text-[#736B80]">
                                                {log.participant_department || '-'}
                                            </td>
                                            <td className="py-3 px-4 text-xs text-[#888095] whitespace-nowrap">
                                                {formatDateTime(log.drawn_at)}
                                            </td>
                                        </tr>
                                    ))}
                                    {filteredReportLogs.length === 0 && (
                                        <tr>
                                            <td colSpan={8} className="py-12 text-center text-[#9E95AA] font-medium">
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
                                    className={`rounded-2xl border p-5 ${
                                        group.roundType === 'SPECIAL'
                                            ? 'bg-[#FCF7EE] border-[#EEDBC0]'
                                            : 'bg-[#FAF7FB] border-[#EAE2EE]'
                                    }`}
                                >
                                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3.5 pb-3 border-b border-[#EAE2EE]/80">
                                        <div className="flex flex-wrap items-center gap-2.5">
                                            <span
                                                className={`px-3 py-1 rounded-full text-sm font-bold inline-flex items-center gap-1.5 ${
                                                    group.roundType === 'SPECIAL'
                                                        ? 'bg-[#E3C494] text-[#3B2A19]'
                                                        : 'bg-[#9E6B84] text-white'
                                                }`}
                                            >
                                                {group.roundType === 'SPECIAL' && <Sparkles size={13} />}
                                                {formatRoundDisplay(group.roundType, group.roundNumber)}
                                            </span>
                                            <span className="text-sm font-semibold text-[#5C5368]">
                                                {group.roundType === 'SPECIAL'
                                                    ? 'ประเภท: รอบพิเศษ (รวมผู้ได้รางวัลปกติ • ไม่ซ้ำในรอบพิเศษ)'
                                                    : 'ประเภท: รอบปกติ'}
                                            </span>
                                            {group.prizeName && (
                                                <span className="text-xs font-medium bg-white border border-[#E6DEEB] px-2.5 py-1 rounded-lg text-[#5E566A]">
                                                    {group.prizeName}
                                                </span>
                                            )}
                                        </div>
                                        <div className="text-xs text-[#847B90] font-medium">
                                            {group.logs.length} ท่าน • {formatDateTime(group.drawnAt)}
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                                        {group.logs.map((l, idx) => (
                                            <div
                                                key={l.id}
                                                className="bg-white/95 rounded-xl border border-[#EAE2EE] px-3.5 py-2.5 flex items-center gap-3"
                                            >
                                                <span className="w-7 h-7 rounded-lg bg-[#F5EEF4] text-[#8F6078] font-bold text-xs flex items-center justify-center shrink-0">
                                                    {idx + 1}
                                                </span>
                                                <div className="min-w-0 flex-1">
                                                    <div className="font-semibold text-[#2E2936] text-sm truncate">
                                                        {l.participant_name}
                                                    </div>
                                                    <div className="text-xs text-[#867D92] flex items-center gap-1.5">
                                                        <span className="font-mono">{l.participant_id}</span>
                                                        {l.participant_department && (
                                                            <>
                                                                <span>•</span>
                                                                <span className="truncate">
                                                                    {l.participant_department}
                                                                </span>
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
                                <div className="py-12 text-center text-[#9E95AA] font-medium border border-dashed border-[#DFD6E5] rounded-2xl">
                                    ยังไม่มีข้อมูลผลการสุ่มตามเงื่อนไขที่เลือก
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}

            {/* ================= PARTICIPANTS TAB ================= */}
            {activeTab === 'PARTICIPANTS' && (
                <div className="bg-white/85 backdrop-blur-md border border-[#EAE3EE] shadow-[0_8px_30px_rgba(148,136,166,0.08)] rounded-3xl p-6">
                    <div className="flex flex-wrap justify-between items-center gap-4 mb-6">
                        <h2 className="text-xl font-bold text-[#2E2936]">จัดการรายชื่อผู้เข้าร่วม</h2>
                        <div className="flex flex-wrap gap-2.5">
                            <button
                                type="button"
                                onClick={handleDownloadTemplate}
                                className="bg-[#F6F2F7] text-[#5B5268] hover:bg-[#ECE5EF] font-semibold px-4 py-2 rounded-xl flex items-center gap-2 text-sm transition-colors border border-[#E4DCE8]"
                            >
                                <ArrowRightCircle size={16} className="rotate-90" /> Template CSV
                            </button>
                            <label className="cursor-pointer bg-[#F9EEF3] text-[#945F79] hover:bg-[#F3E1EA] font-semibold px-4 py-2 rounded-xl flex items-center gap-2 text-sm transition-colors border border-[#E8D2DD]">
                                <ArrowRightCircle size={16} /> Upload CSV
                                <input type="file" accept=".csv" className="hidden" onChange={handleFileUpload} />
                            </label>
                            <button
                                type="button"
                                onClick={async () => {
                                    const confirmed = await swalConfirmKeyword({
                                        title: 'รีเซ็ตงานทั้งหมด?',
                                        text: 'การรีเซ็ตงานจะลบประวัติการสุ่มทุกรอบและตั้งสถานะทุกคนกลับเป็น Active กรุณาพิมพ์ YES เพื่อยืนยัน',
                                        keyword: 'YES',
                                        placeholder: 'พิมพ์ YES เพื่อยืนยัน',
                                        confirmText: 'ยืนยันรีเซ็ตงาน',
                                        danger: true,
                                    });
                                    if (!confirmed) return;
                                    try {
                                        clearDrawTimers();
                                        setIsDrawing(false);
                                        await dataService.resetDraw();
                                        updateSlaConfig((prev) => ({
                                            ...prev,
                                            roundRobinVisitedNormal: [],
                                            roundRobinVisitedSpecial: [],
                                        }));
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
                                }}
                                className="bg-[#FDF1F3] text-[#B35867] border border-[#F0D1D7] hover:bg-[#F9E3E7] font-semibold px-4 py-2 rounded-xl flex items-center gap-2 text-sm transition-colors"
                            >
                                <RotateCcw size={16} /> Reset Event
                            </button>
                            <button
                                type="button"
                                onClick={async () => {
                                    const confirmed = await swalConfirmKeyword({
                                        title: 'ลบรายชื่อผู้เข้าร่วมทั้งหมด?',
                                        text: 'การลบรายชื่อทั้งหมดจะลบผู้เข้าร่วมและประวัติการสุ่มทั้งหมดออกจากระบบ กรุณาพิมพ์ YES เพื่อยืนยัน',
                                        keyword: 'YES',
                                        placeholder: 'พิมพ์ YES เพื่อยืนยัน',
                                        confirmText: 'ยืนยันลบทั้งหมด',
                                        danger: true,
                                    });
                                    if (!confirmed) return;
                                    try {
                                        clearDrawTimers();
                                        setIsDrawing(false);
                                        await dataService.clearAllParticipants();
                                        updateSlaConfig((prev) => ({
                                            ...prev,
                                            selectedParticipantIds: [],
                                            excludedParticipantIds: [],
                                            selectedDepartments: [],
                                            departmentPercentages: {},
                                            roundRobinVisitedNormal: [],
                                            roundRobinVisitedSpecial: [],
                                        }));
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
                                }}
                                className="bg-[#FDF1F3] text-[#B35867] border border-[#F0D1D7] hover:bg-[#F9E3E7] font-semibold px-4 py-2 rounded-xl flex items-center gap-2 text-sm transition-colors"
                            >
                                <Trash2 size={16} /> Clear All
                            </button>
                        </div>
                    </div>

                    <div className="overflow-x-auto border border-[#EAE2EE] rounded-2xl">
                        <table className="w-full text-left">
                            <thead className="bg-[#F7F3F8] text-[#5B5268] text-sm border-b border-[#EAE2EE]">
                                <tr>
                                    <th className="py-3.5 px-4 font-bold">ID</th>
                                    <th className="py-3.5 px-4 font-bold">ชื่อ-นามสกุล</th>
                                    <th className="py-3.5 px-4 font-bold">แผนก</th>
                                    <th className="py-3.5 px-4 font-bold">สถานะการสุ่ม</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-[#F0EAF3] text-sm">
                                {participants.map((p) => {
                                    const specialCount = specialWinsByParticipant.get(p.id) || 0;
                                    const normalRound = normalRoundByParticipant.get(p.id);
                                    return (
                                        <tr key={p.id} className="hover:bg-[#FAF7FB] transition-colors">
                                            <td className="py-3 px-4 text-[#857C91] font-mono text-xs">{p.id}</td>
                                            <td className="py-3 px-4 text-[#2E2936] font-semibold">{p.name}</td>
                                            <td className="py-3 px-4 text-[#746C80]">{p.department || '-'}</td>
                                            <td className="py-3 px-4">
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    {specialCount > 0 && (
                                                        <span className="inline-flex items-center gap-1 bg-[#FCF2DF] text-[#9A6D3B] border border-[#EBD4B0] font-semibold px-2.5 py-1 rounded-full text-xs">
                                                            <Sparkles size={11} /> รอบพิเศษ x{specialCount}
                                                        </span>
                                                    )}
                                                    {p.status === 'Winner' ? (
                                                        <span className="bg-[#F9EEF3] text-[#98627C] border border-[#EBD7E1] font-semibold px-3 py-1 rounded-full text-xs">
                                                            ได้รางวัลรอบปกติ{normalRound ? ` (รอบที่ ${normalRound})` : ''}
                                                        </span>
                                                    ) : (
                                                        <span className="bg-[#ECF6F2] text-[#417867] border border-[#CDE6DD] font-semibold px-3 py-1 rounded-full text-xs">
                                                            {specialCount > 0 ? 'ยังสุ่มรอบปกติได้' : 'Active (รอสุ่มรอบปกติ)'}
                                                        </span>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                                {participants.length === 0 && (
                                    <tr>
                                        <td colSpan={4} className="py-10 text-center text-[#9E95AA] font-medium">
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
                <div className="bg-white/85 backdrop-blur-md border border-[#EAE3EE] shadow-[0_8px_30px_rgba(148,136,166,0.08)] rounded-3xl p-6">
                    <div className="flex flex-wrap justify-between items-center gap-4 mb-6">
                        <div>
                            <h2 className="text-xl font-bold text-[#2E2936]">จัดการรายการของรางวัล</h2>
                            <p className="text-xs text-[#7D758A] mt-0.5">
                                ใช้สำหรับโหมด &ldquo;2. สุ่มแบบระบุของรางวัล&rdquo; (หากใช้โหมดสุ่มตามจำนวนคน ไม่จำเป็นต้องเพิ่มของรางวัล)
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={async () => {
                                const confirmed = await swalConfirm({
                                    title: 'ลบของรางวัลทั้งหมด?',
                                    text: 'รายการของรางวัลทั้งหมดจะถูกลบออกจากระบบ ต้องการดำเนินการต่อหรือไม่?',
                                    confirmText: 'ลบทั้งหมด',
                                    danger: true,
                                });
                                if (!confirmed) return;
                                try {
                                    await dataService.clearAllPrizes();
                                    setSelectedPrizeId('');
                                    await refreshData();
                                    showToast('success', 'ลบของรางวัลทั้งหมดเรียบร้อย');
                                } catch (err) {
                                    const msg = err instanceof Error ? err.message : 'ลบไม่สำเร็จ';
                                    showToast('error', `ลบของรางวัลไม่สำเร็จ: ${msg}`);
                                }
                            }}
                            className="bg-[#FDF1F3] text-[#B35867] border border-[#F0D1D7] hover:bg-[#F9E3E7] font-semibold px-4 py-2 rounded-xl text-sm transition-colors"
                        >
                            Clear All Prizes
                        </button>
                    </div>

                    {/* Add Prize Form */}
                    <form
                        onSubmit={handleAddPrize}
                        className="bg-[#FAF7FB] p-4 rounded-2xl border border-[#EAE2EE] mb-6 flex flex-col md:flex-row gap-4 items-end"
                    >
                        <div className="flex-1 w-full">
                            <label className="block text-xs font-semibold text-[#7A7285] mb-1.5">ชื่อของรางวัล</label>
                            <input
                                type="text"
                                className="w-full bg-white border border-[#E2D9E7] rounded-xl px-3.5 py-2 text-sm focus:border-[#A8758E] focus:outline-none"
                                value={newPrize.name}
                                onChange={(e) => setNewPrize({ ...newPrize, name: e.target.value })}
                                placeholder="เช่น iPad Pro"
                            />
                        </div>
                        <div className="flex-1 w-full">
                            <label className="block text-xs font-semibold text-[#7A7285] mb-1.5">
                                รายละเอียด (ไม่บังคับ)
                            </label>
                            <input
                                type="text"
                                className="w-full bg-white border border-[#E2D9E7] rounded-xl px-3.5 py-2 text-sm focus:border-[#A8758E] focus:outline-none"
                                value={newPrize.description}
                                onChange={(e) => setNewPrize({ ...newPrize, description: e.target.value })}
                                placeholder="เช่น 256GB"
                            />
                        </div>
                        <div className="w-full md:w-32">
                            <label className="block text-xs font-semibold text-[#7A7285] mb-1.5">จำนวน</label>
                            <input
                                type="number"
                                min={1}
                                className="w-full bg-white border border-[#E2D9E7] rounded-xl px-3.5 py-2 text-sm focus:border-[#A8758E] focus:outline-none"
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
                            className="w-full md:w-auto bg-gradient-to-r from-[#A97590] to-[#8C88B8] hover:brightness-105 text-white font-semibold py-2.5 px-5 rounded-xl flex items-center justify-center gap-2 shadow-xs"
                        >
                            <PlusCircle size={17} /> เพิ่มรางวัล
                        </button>
                    </form>

                    <div className="grid grid-cols-1 gap-3.5">
                        {prizes.map((p, idx) => (
                            <div
                                key={p.id}
                                className="bg-white/95 border border-[#EAE2EE] rounded-2xl p-5 flex flex-col md:flex-row justify-between items-center gap-4 hover:border-[#D9C7DC] transition-colors shadow-xs"
                            >
                                <div className="flex-1 flex gap-4 items-center w-full">
                                    <div className="bg-[#F7EEF3] text-[#9E6B84] font-bold text-lg w-12 h-12 flex items-center justify-center rounded-xl border border-[#EAD9E3] shrink-0">
                                        {idx + 1}
                                    </div>
                                    <div className="min-w-0">
                                        <h3 className="text-[#2E2936] font-bold text-base sm:text-lg leading-tight">
                                            {p.name}
                                        </h3>
                                        <p className="text-[#7E768A] text-sm">{p.description}</p>
                                    </div>
                                </div>

                                <div className="flex items-center gap-6">
                                    <div className="flex flex-col items-center">
                                        <span className="text-xs font-semibold text-[#928A9E] mb-1">สุ่มแล้ว / ทั้งหมด</span>
                                        <div className="flex items-center gap-2">
                                            <span className="text-lg font-bold text-[#457D6C]">{p.drawn_amount}</span>
                                            <span className="text-[#CFC7D6]">/</span>
                                            <input
                                                type="number"
                                                min={1}
                                                className="w-16 text-center border-2 border-[#E4DCE8] rounded-xl font-bold bg-[#FAF8FB] focus:bg-white focus:border-[#A8758E] outline-none py-1 text-[#2E2936]"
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
                                            className="bg-[#F6EEF3] hover:bg-[#EEDFE8] text-[#96617B] font-semibold px-4 py-2 rounded-xl text-sm disabled:opacity-35 disabled:cursor-not-allowed transition-colors border border-[#E8D5DF]"
                                        >
                                            เลือกไปสุ่ม
                                        </button>
                                        <button
                                            type="button"
                                            onClick={async () => {
                                                const confirmed = await swalConfirm({
                                                    title: 'ยืนยันการลบรางวัล?',
                                                    text: `ต้องการลบรางวัล "${p.name}" ใช่หรือไม่?`,
                                                    confirmText: 'ลบรางวัล',
                                                    danger: true,
                                                });
                                                if (!confirmed) return;
                                                try {
                                                    await dataService.deletePrize(p.id);
                                                    if (selectedPrizeId === p.id) setSelectedPrizeId('');
                                                    await refreshData();
                                                    showToast('success', 'ลบของรางวัลเรียบร้อย');
                                                } catch (err) {
                                                    const msg = err instanceof Error ? err.message : 'ลบไม่สำเร็จ';
                                                    showToast('error', `ลบของรางวัลไม่สำเร็จ: ${msg}`);
                                                }
                                            }}
                                            className="text-[#C46E7D] hover:text-[#A54B5A] bg-[#FDF1F3] hover:bg-[#F9E3E7] p-2.5 rounded-xl transition-colors border border-[#F2D5DB]"
                                            aria-label="ลบของรางวัล"
                                        >
                                            <Trash2 size={17} />
                                        </button>
                                    </div>
                                </div>
                            </div>
                        ))}
                        {prizes.length === 0 && (
                            <div className="text-center text-[#9E95AA] py-10 font-medium bg-[#FAF7FB] rounded-2xl border border-dashed border-[#DFD6E5]">
                                ไม่มีรางวัลในระบบ (No prizes added yet)
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* ================= VIDEO BACKGROUND TAB (จัดการ VDO พื้นหลัง) ================= */}
            {activeTab === 'VIDEO' && (
                <div className="bg-white/85 backdrop-blur-md border border-[#EAE3EE] shadow-[0_8px_30px_rgba(148,136,166,0.08)] rounded-3xl p-6 space-y-6">
                    <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                        <div>
                            <h2 className="text-xl sm:text-2xl font-bold text-[#2E2936] flex items-center gap-2.5">
                                <Video className="text-[#9E6B84]" /> จัดการวิดีโอพื้นหลังหน้าจอ Presentation
                            </h2>
                            <p className="text-sm text-[#787085] mt-0.5">
                                อัปโหลด เปลี่ยน หรือลบวิดีโอพื้นหลัง (รองรับ .mp4, .webm, .mov) และเล่นวนไร้รอยต่อแบบ Crossfade อัตโนมัติ
                            </p>
                        </div>

                        <div className="flex flex-wrap gap-2.5">
                            <label
                                className={`cursor-pointer bg-gradient-to-r from-[#A97590] to-[#8C88B8] hover:brightness-105 text-white font-semibold px-4 py-2.5 rounded-xl flex items-center gap-2 text-sm shadow-xs transition-all ${
                                    isUploadingVideo ? 'opacity-60 pointer-events-none' : ''
                                }`}
                            >
                                <Upload size={16} />
                                <span>{isUploadingVideo ? 'กำลังอัปโหลด...' : 'อัปโหลด VDO ใหม่'}</span>
                                <input
                                    type="file"
                                    accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                                    className="hidden"
                                    disabled={isUploadingVideo}
                                    onChange={handleVideoUpload}
                                />
                            </label>

                            {drawState.backgroundVideoUrl !== null && (
                                <button
                                    type="button"
                                    onClick={() => handleSelectVideo(null, null)}
                                    className="bg-[#FDF1F3] text-[#B35867] border border-[#F0D1D7] hover:bg-[#F9E3E7] font-semibold px-4 py-2.5 rounded-xl flex items-center gap-2 text-sm transition-colors"
                                >
                                    <Ban size={16} /> ปิด / ลบ VDO พื้นหลัง
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Server Video Storage Status Banner */}
                    {videoCaps && (
                        <div
                            className={`rounded-2xl p-4 border flex flex-col md:flex-row md:items-center justify-between gap-3 ${
                                videoCaps.serverReady
                                    ? 'bg-[#EEF7F4] border-[#CBE5DC] text-[#326455]'
                                    : 'bg-[#FCF5EA] border-[#EED7B4] text-[#8A5D28]'
                            }`}
                        >
                            <div className="flex items-start gap-3">
                                <div
                                    className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                                        videoCaps.serverReady
                                            ? 'bg-[#D8EFE7] text-[#356959]'
                                            : 'bg-[#F6E4C5] text-[#9A6A32]'
                                    }`}
                                >
                                    {videoCaps.hasVercelBlob || videoCaps.hasSupabaseBucket ? (
                                        <Cloud size={18} />
                                    ) : (
                                        <Server size={18} />
                                    )}
                                </div>
                                <div className="text-xs sm:text-sm leading-relaxed">
                                    {videoCaps.serverReady ? (
                                        <>
                                            <div className="font-bold">
                                                พร้อมอัปโหลด VDO ขึ้น Server:{' '}
                                                {videoCaps.hasVercelBlob
                                                    ? 'Vercel Blob CDN (รองรับไฟล์ใหญ่ 500MB+)'
                                                    : videoCaps.hasSupabaseBucket
                                                    ? 'Supabase Cloud Storage (ซิงค์ทุกเครื่องอัตโนมัติ)'
                                                    : videoCaps.canLocalFsUpload
                                                    ? 'Local/Self-Hosted Server (/api/videos)'
                                                    : 'Cloud Server Storage (Supabase DB • รองรับสูงสุด 50MB)'}
                                            </div>
                                            <div className="text-xs opacity-85 mt-0.5">
                                                วิดีโอที่อัปโหลดจะเก็บอยู่บน Server และสตรีมเล่นได้ทุกเครื่อง/หน้าจอ Presentation เหมือน HNY.mp4 แม้รีเฟรชหน้าเว็บ
                                            </div>
                                        </>
                                    ) : (
                                        <>
                                            <div className="font-bold">
                                                ยังไม่ได้เปิด Storage Bucket บน Server (ตอนนี้จะบันทึกได้เฉพาะเครื่องที่อัปโหลด)
                                            </div>
                                            <div className="text-xs opacity-90 mt-0.5">
                                                วิธีเปิดใช้งาน (ทำครั้งเดียว 10 วินาที): กด <strong>&ldquo;คัดลอก SQL&rdquo;</strong> แล้วนำไปวางกด Run ใน <strong>Supabase Dashboard → SQL Editor</strong> (หรือเปิดใช้ Vercel Blob ในหน้า Storage ของ Vercel)
                                            </div>
                                        </>
                                    )}
                                </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                                {!videoCaps.serverReady && (
                                    <button
                                        type="button"
                                        onClick={() => void handleCopyStorageSql()}
                                        className="inline-flex items-center gap-1.5 bg-[#D8B584] hover:brightness-105 text-[#38291A] font-semibold px-3.5 py-2 rounded-xl text-xs transition-all"
                                    >
                                        <Copy size={13} /> คัดลอก SQL เปิด Server Storage
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={() => void refreshData()}
                                    className="inline-flex items-center gap-1.5 bg-white/90 hover:bg-white text-[#5B5268] border border-[#E2D9E7] font-semibold px-3 py-2 rounded-xl text-xs transition-colors"
                                >
                                    <RefreshCw size={13} /> ตรวจสอบสถานะ
                                </button>
                            </div>
                        </div>
                    )}

                    {/* Active Video Preview */}
                    <div className="grid grid-cols-1 lg:grid-cols-5 gap-5 items-stretch">
                        <div className="lg:col-span-3 rounded-2xl overflow-hidden border border-[#E5DCE9] bg-gradient-to-br from-[#231F32] via-[#312D46] to-[#243247] relative aspect-video flex items-center justify-center shadow-inner">
                            {activePreviewSrc ? (
                                <video
                                    key={activePreviewSrc}
                                    src={activePreviewSrc}
                                    autoPlay
                                    loop
                                    muted
                                    playsInline
                                    className="w-full h-full object-cover"
                                />
                            ) : (
                                <div className="text-center px-6">
                                    <Video className="w-10 h-10 text-white/45 mx-auto mb-2" />
                                    <div className="text-white/90 font-semibold text-base">
                                        ปิดการใช้งาน VDO พื้นหลังอยู่
                                    </div>
                                    <p className="text-white/60 text-xs mt-1">
                                        หน้าจอ Presentation จะแสดงพื้นหลังสีเข้มสุภาพแทน
                                    </p>
                                </div>
                            )}
                            <div className="absolute top-3 left-3 px-3 py-1 rounded-full bg-black/50 backdrop-blur-md text-white text-xs font-semibold border border-white/20">
                                พรีวิวพื้นหลังปัจจุบัน:{' '}
                                {drawState.backgroundVideoUrl
                                    ? drawState.backgroundVideoName || 'Custom VDO'
                                    : 'ไม่มี VDO'}
                            </div>
                        </div>

                        <div className="lg:col-span-2 bg-[#FAF7FB] border border-[#EAE2EE] rounded-2xl p-5 flex flex-col justify-between gap-4">
                            <div className="space-y-3">
                                <h3 className="font-bold text-[#2E2936] text-base">อัปโหลดหรือเปลี่ยน VDO พื้นหลัง</h3>
                                <p className="text-xs text-[#7D758A] leading-relaxed">
                                    อัปโหลดไฟล์วิดีโอขึ้น Server เพื่อเปลี่ยนพื้นหลังทุกหน้าจอเหมือนไฟล์ตั้งต้น <code className="bg-white px-1.5 py-0.5 rounded border border-[#E5DCE9] text-[#8E5B75]">HNY.mp4</code> หรือวางลิงก์วิดีโอโดยตรงก็ได้
                                </p>
                            </div>

                            <div className="space-y-2.5">
                                <label
                                    className={`w-full cursor-pointer border-2 border-dashed border-[#D6C3DB] hover:border-[#A97590] bg-white/90 hover:bg-[#FCF7FA] rounded-2xl p-4 flex flex-col items-center justify-center gap-1.5 text-center transition-colors ${
                                        isUploadingVideo ? 'opacity-60 pointer-events-none' : ''
                                    }`}
                                >
                                    <Upload size={22} className="text-[#9E6B84]" />
                                    <span className="text-sm font-bold text-[#4A4256]">
                                        {isUploadingVideo
                                            ? uploadProgress
                                                ? `${uploadProgress.detail} (${uploadProgress.percent}%)`
                                                : 'กำลังอัปโหลดไฟล์ขึ้น Server...'
                                            : 'คลิกเพื่ออัปโหลดไฟล์ VDO ขึ้น Server'}
                                    </span>
                                    {isUploadingVideo && uploadProgress ? (
                                        <div className="w-full max-w-xs h-2 bg-[#EFE6F2] rounded-full overflow-hidden mt-1">
                                            <div
                                                className="h-full bg-gradient-to-r from-[#A97590] to-[#8C88B8] transition-all duration-200"
                                                style={{ width: `${uploadProgress.percent}%` }}
                                            />
                                        </div>
                                    ) : (
                                        <span className="text-[11px] text-[#8E859B]">
                                            รองรับ .mp4, .webm, .mov (แนะนำ 1920x1080 Full HD ไม่เกิน 50MB)
                                        </span>
                                    )}
                                    <input
                                        type="file"
                                        accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                                        className="hidden"
                                        disabled={isUploadingVideo}
                                        onChange={handleVideoUpload}
                                    />
                                </label>

                                <form onSubmit={handleApplyCustomVideoUrl} className="flex gap-2">
                                    <div className="relative flex-1">
                                        <Link2
                                            size={14}
                                            className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9B93A7]"
                                        />
                                        <input
                                            type="text"
                                            value={customVideoUrlInput}
                                            onChange={(e) => setCustomVideoUrlInput(e.target.value)}
                                            placeholder="หรือวาง URL วิดีโอ https://.../bg.mp4"
                                            className="w-full bg-white border border-[#E2D9E7] rounded-xl pl-8 pr-3 py-2 text-xs text-[#2E2936] placeholder:text-[#ABA3B6] focus:outline-none focus:border-[#A8758E]"
                                        />
                                    </div>
                                    <button
                                        type="submit"
                                        className="bg-[#EEF0FA] hover:bg-[#E2E5F6] text-[#5B649B] border border-[#D8DCF2] font-semibold px-3 py-2 rounded-xl text-xs shrink-0 transition-colors"
                                    >
                                        ใช้ลิงก์นี้
                                    </button>
                                </form>

                                <button
                                    type="button"
                                    onClick={() => handleSelectVideo(DEFAULT_VIDEO_URL, DEFAULT_VIDEO_NAME)}
                                    disabled={drawState.backgroundVideoUrl === DEFAULT_VIDEO_URL}
                                    className="w-full bg-[#F6EEF3] hover:bg-[#EDE0E8] text-[#8F5C76] font-semibold py-2.5 px-4 rounded-xl text-xs sm:text-sm border border-[#E7D3DF] disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                                >
                                    กลับไปใช้ HNY.mp4 (ค่าเริ่มต้น)
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Video Library List */}
                    <div className="space-y-3">
                        <h3 className="text-sm font-bold text-[#5B5268]">
                            รายการวิดีโอพื้นหลังทั้งหมด ({videos.length + 1} รายการ)
                        </h3>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                            {/* Built-in Default HNY.mp4 */}
                            <div
                                className={`rounded-2xl p-4 border flex items-center justify-between gap-3 transition-colors ${
                                    drawState.backgroundVideoUrl === DEFAULT_VIDEO_URL
                                        ? 'bg-[#FBF4F8] border-[#C69BB1] shadow-xs'
                                        : 'bg-white border-[#EAE2EE]'
                                }`}
                            >
                                <div className="flex items-center gap-3 min-w-0">
                                    <div className="w-11 h-11 rounded-xl bg-[#F6EEF3] text-[#9E6B84] flex items-center justify-center shrink-0">
                                        <Video size={20} />
                                    </div>
                                    <div className="min-w-0">
                                        <div className="font-bold text-sm text-[#2E2936] truncate">
                                            {DEFAULT_VIDEO_NAME}
                                        </div>
                                        <div className="text-xs text-[#867D92] flex items-center gap-2 mt-0.5">
                                            <span className="bg-[#EEF0FA] text-[#5B649B] px-2 py-0.5 rounded-full text-[10px] font-semibold">
                                                ไฟล์ในระบบ
                                            </span>
                                            <span>พร้อมใช้งานเสมอ</span>
                                        </div>
                                    </div>
                                </div>

                                <div className="flex items-center gap-2 shrink-0">
                                    {drawState.backgroundVideoUrl === DEFAULT_VIDEO_URL ? (
                                        <span className="bg-[#ECF6F2] text-[#3F7362] border border-[#CDE6DD] font-semibold px-3 py-1.5 rounded-xl text-xs">
                                            กำลังใช้งาน
                                        </span>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={() => handleSelectVideo(DEFAULT_VIDEO_URL, DEFAULT_VIDEO_NAME)}
                                            className="bg-[#F6EEF3] hover:bg-[#ECDBE5] text-[#945F79] font-semibold px-3.5 py-1.5 rounded-xl text-xs border border-[#E7D4DF] transition-colors"
                                        >
                                            เลือกใช้งาน
                                        </button>
                                    )}
                                </div>
                            </div>

                            {/* Uploaded Custom Videos */}
                            {videos.map((item) => {
                                const isActive = drawState.backgroundVideoUrl === item.url;
                                return (
                                    <div
                                        key={item.id}
                                        className={`rounded-2xl p-4 border flex items-center justify-between gap-3 transition-colors ${
                                            isActive
                                                ? 'bg-[#FBF4F8] border-[#C69BB1] shadow-xs'
                                                : 'bg-white border-[#EAE2EE]'
                                        }`}
                                    >
                                        <div className="flex items-center gap-3 min-w-0">
                                            <div className="w-11 h-11 rounded-xl bg-[#F2F3FB] text-[#6E77AD] flex items-center justify-center shrink-0">
                                                <Video size={20} />
                                            </div>
                                            <div className="min-w-0">
                                                <div className="font-bold text-sm text-[#2E2936] truncate">
                                                    {item.name}
                                                </div>
                                                <div className="text-xs text-[#867D92] flex flex-wrap items-center gap-1.5 mt-0.5">
                                                    {item.source === 'cloud' ? (
                                                        <span className="inline-flex items-center gap-1 bg-[#ECF6F2] text-[#3F7362] px-2 py-0.5 rounded-full text-[10px] font-semibold">
                                                            <Cloud size={10} /> Cloud Server
                                                        </span>
                                                    ) : item.source === 'server' ? (
                                                        <span className="inline-flex items-center gap-1 bg-[#EEF0FA] text-[#5B649B] px-2 py-0.5 rounded-full text-[10px] font-semibold">
                                                            <Server size={10} /> Server
                                                        </span>
                                                    ) : (
                                                        <span className="inline-flex items-center gap-1 bg-[#FCF2DF] text-[#9A6D3B] px-2 py-0.5 rounded-full text-[10px] font-semibold">
                                                            <HardDrive size={10} /> ในเครื่องนี้เท่านั้น
                                                        </span>
                                                    )}
                                                    {item.size > 0 && <span>{formatFileSize(item.size)}</span>}
                                                </div>
                                            </div>
                                        </div>

                                        <div className="flex items-center gap-2 shrink-0">
                                            {isActive ? (
                                                <span className="bg-[#ECF6F2] text-[#3F7362] border border-[#CDE6DD] font-semibold px-3 py-1.5 rounded-xl text-xs">
                                                    กำลังใช้งาน
                                                </span>
                                            ) : (
                                                <button
                                                    type="button"
                                                    onClick={() => handleSelectVideo(item.url, item.name)}
                                                    className="bg-[#F6EEF3] hover:bg-[#ECDBE5] text-[#945F79] font-semibold px-3.5 py-1.5 rounded-xl text-xs border border-[#E7D4DF] transition-colors"
                                                >
                                                    เลือกใช้งาน
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => handleDeleteVideo(item)}
                                                className="text-[#C46E7D] hover:text-[#A54B5A] bg-[#FDF1F3] hover:bg-[#F9E3E7] p-2 rounded-xl transition-colors border border-[#F2D5DB]"
                                                aria-label={`ลบวิดีโอ ${item.name}`}
                                                title="ลบวิดีโอนี้"
                                            >
                                                <Trash2 size={15} />
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </div>
            )}
            {/* ================= SLA TAB (Password: love) ================= */}
            {activeTab === 'SLA' && (
                <SlaPanel
                    participants={participants}
                    drawLogs={drawLogs}
                    slaConfig={slaConfig}
                    slaSyncStatus={slaSyncStatus}
                    slaLastSyncedAt={slaLastSyncedAt}
                    isDrawing={isDrawing || isPreparingDraw}
                    onChangeConfig={updateSlaConfig}
                    onForcePull={forcePullSlaConfig}
                    onLock={async () => {
                        await flushPendingSlaWrites();
                        setActiveTab('CONTROL');
                        swalToast('info', 'ล็อกเมนู SLA เรียบร้อยแล้ว');
                    }}
                />
            )}
        </div>
    );
}
