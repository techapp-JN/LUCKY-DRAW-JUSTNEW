'use client';

import { useMemo, useState } from 'react';
import {
    Ban,
    Building2,
    Check,
    CheckCircle2,
    ChevronDown,
    ChevronUp,
    Cloud,
    CloudOff,
    Lock,
    Percent,
    RefreshCw,
    RotateCcw,
    Scale,
    Search,
    ShieldCheck,
    Shuffle,
    Sparkles,
    Target,
    UserCheck,
    UserX,
    Users,
    X,
} from 'lucide-react';
import type { DrawLog, Participant } from '@/lib/dataService';
import {
    buildDepartmentGroups,
    computeDefaultDepartmentPercentages,
    computeEqualDepartmentPercentages,
    normalizeDepartment,
    normalizeDepartmentPercentages,
    SLA_MODE_INFO,
    type SlaConfig,
    type SlaMode,
} from '@/lib/slaEngine';
import { swalConfirm, swalToast } from '@/lib/sweetAlert';
import type { SlaSyncStatus } from '@/lib/useSlaConfig';

type SlaPanelProps = {
    participants: Participant[];
    drawLogs: DrawLog[];
    slaConfig: SlaConfig;
    slaSyncStatus: SlaSyncStatus;
    slaLastSyncedAt: string | null;
    isDrawing: boolean;
    onChangeConfig: (
        updater: (prev: SlaConfig) => SlaConfig,
        options?: { immediate?: boolean }
    ) => void;
    onForcePull: () => Promise<void>;
    onLock: () => void;
};

const MODE_ORDER: SlaMode[] = [
    'RANDOM',
    'ROUND_ROBIN_DEPT',
    'DEPT_PERCENTAGE',
    'SPECIFIC_DEPT',
    'SPECIFIC_PEOPLE',
];

export function SlaPanel({
    participants,
    drawLogs,
    slaConfig,
    slaSyncStatus,
    slaLastSyncedAt,
    isDrawing,
    onChangeConfig,
    onForcePull,
    onLock,
}: SlaPanelProps) {
    const [isRefreshingSync, setIsRefreshingSync] = useState(false);
    // Channel 1 (ช่องที่ 1: เลือกคนให้ได้รางวัล / เลือกคนไม่มีสิทธิ์ได้รางวัล)
    const [personSubTab, setPersonSubTab] = useState<'INCLUDE' | 'EXCLUDE'>('INCLUDE');
    const [personSearch, setPersonSearch] = useState('');
    const [personDeptFilter, setPersonDeptFilter] = useState('ALL');
    const [personEligibilityFilter, setPersonEligibilityFilter] = useState<
        'ALL' | 'NORMAL_ELIGIBLE' | 'SPECIAL_ELIGIBLE' | 'SELECTED' | 'EXCLUDED'
    >('ALL');

    // Channel 2 (ช่องที่ 2: แผนก & %) expand members state
    const [expandedDepts, setExpandedDepts] = useState<Record<string, boolean>>({});

    const specialWinnerIds = useMemo(() => {
        const set = new Set<string>();
        for (const log of drawLogs) {
            if (log.round_type === 'SPECIAL') {
                set.add(log.participant_id);
            }
        }
        return set;
    }, [drawLogs]);

    const normalWinnerRoundMap = useMemo(() => {
        const map = new Map<string, number>();
        for (const log of drawLogs) {
            if (log.round_type === 'NORMAL' && !map.has(log.participant_id)) {
                map.set(log.participant_id, log.round_number);
            }
        }
        return map;
    }, [drawLogs]);

    const specialWinnerRoundMap = useMemo(() => {
        const map = new Map<string, number>();
        for (const log of drawLogs) {
            if (log.round_type === 'SPECIAL' && !map.has(log.participant_id)) {
                map.set(log.participant_id, log.round_number);
            }
        }
        return map;
    }, [drawLogs]);

    const selectedIdSet = useMemo(
        () => new Set(slaConfig.selectedParticipantIds),
        [slaConfig.selectedParticipantIds]
    );

    const excludedIdSet = useMemo(
        () => new Set(slaConfig.excludedParticipantIds),
        [slaConfig.excludedParticipantIds]
    );

    const departmentGroups = useMemo(
        () => buildDepartmentGroups(participants, drawLogs, specialWinnerIds, excludedIdSet),
        [participants, drawLogs, specialWinnerIds, excludedIdSet]
    );

    const allDepartmentNames = useMemo(
        () => departmentGroups.map((g) => g.department),
        [departmentGroups]
    );

    const participantById = useMemo(
        () => new Map(participants.map((p) => [p.id, p])),
        [participants]
    );

    const selectedDeptSet = useMemo(
        () => new Set(slaConfig.selectedDepartments),
        [slaConfig.selectedDepartments]
    );

    const visitedNormalSet = useMemo(
        () => new Set(slaConfig.roundRobinVisitedNormal),
        [slaConfig.roundRobinVisitedNormal]
    );

    const visitedSpecialSet = useMemo(
        () => new Set(slaConfig.roundRobinVisitedSpecial),
        [slaConfig.roundRobinVisitedSpecial]
    );

    // Overall effective eligibility counters (accounting for excluded participants)
    const eligibleNormalTotal = useMemo(
        () => participants.filter((p) => p.status === 'Active' && !excludedIdSet.has(p.id)).length,
        [participants, excludedIdSet]
    );
    const eligibleSpecialTotal = useMemo(
        () =>
            participants.filter((p) => !specialWinnerIds.has(p.id) && !excludedIdSet.has(p.id))
                .length,
        [participants, specialWinnerIds, excludedIdSet]
    );

    // Excluded people list (ไม่มีสิทธิ์ได้รับรางวัล)
    const excludedPeopleList = useMemo(() => {
        const result: Participant[] = [];
        const seen = new Set<string>();
        for (const id of slaConfig.excludedParticipantIds) {
            if (seen.has(id)) continue;
            seen.add(id);
            const p = participantById.get(id);
            if (p) result.push(p);
        }
        return result;
    }, [slaConfig.excludedParticipantIds, participantById]);

    // Selected people summary (Channel 1)
    const selectedPeopleList = useMemo(() => {
        const result: Participant[] = [];
        const seen = new Set<string>();
        for (const id of slaConfig.selectedParticipantIds) {
            if (seen.has(id) || excludedIdSet.has(id)) continue;
            seen.add(id);
            const p = participantById.get(id);
            if (p) result.push(p);
        }
        return result;
    }, [slaConfig.selectedParticipantIds, excludedIdSet, participantById]);

    const selectedEligibleNormalCount = useMemo(
        () => selectedPeopleList.filter((p) => p.status === 'Active').length,
        [selectedPeopleList]
    );

    const selectedEligibleSpecialCount = useMemo(
        () => selectedPeopleList.filter((p) => !specialWinnerIds.has(p.id)).length,
        [selectedPeopleList, specialWinnerIds]
    );

    // Filtered list for Channel 1
    const filteredParticipants = useMemo(() => {
        const q = personSearch.trim().toLowerCase();
        return participants.filter((p) => {
            const dept = normalizeDepartment(p.department);
            if (personDeptFilter !== 'ALL' && dept !== personDeptFilter) return false;
            if (
                personEligibilityFilter === 'NORMAL_ELIGIBLE' &&
                (p.status !== 'Active' || excludedIdSet.has(p.id))
            ) {
                return false;
            }
            if (
                personEligibilityFilter === 'SPECIAL_ELIGIBLE' &&
                (specialWinnerIds.has(p.id) || excludedIdSet.has(p.id))
            ) {
                return false;
            }
            if (personEligibilityFilter === 'SELECTED' && !selectedIdSet.has(p.id)) return false;
            if (personEligibilityFilter === 'EXCLUDED' && !excludedIdSet.has(p.id)) return false;
            if (q) {
                const hay = `${p.id} ${p.name} ${dept}`.toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
    }, [
        participants,
        personSearch,
        personDeptFilter,
        personEligibilityFilter,
        specialWinnerIds,
        selectedIdSet,
        excludedIdSet,
    ]);

    // Effective configured percentage helper & sum (Channel 2)
    const getDeptPct = (dept: string, fallback: number): number => {
        const val = slaConfig.departmentPercentages[dept];
        if (typeof val === 'number' && Number.isFinite(val)) {
            return Math.max(0, val);
        }
        return fallback;
    };

    const totalConfiguredPct = useMemo(() => {
        const sum = departmentGroups.reduce(
            (acc, g) => acc + getDeptPct(g.department, g.defaultPercentage),
            0
        );
        return Math.round(sum * 10) / 10;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [departmentGroups, slaConfig.departmentPercentages]);

    const totalNormalWins = useMemo(
        () => departmentGroups.reduce((acc, g) => acc + g.normalWonCount, 0),
        [departmentGroups]
    );

    const deptsWithEligibleNormal = useMemo(
        () => departmentGroups.filter((g) => g.eligibleNormalCount > 0),
        [departmentGroups]
    );

    const visitedNormalProgressCount = useMemo(
        () => deptsWithEligibleNormal.filter((g) => visitedNormalSet.has(g.department)).length,
        [deptsWithEligibleNormal, visitedNormalSet]
    );

    const deptsWithEligibleSpecial = useMemo(
        () => departmentGroups.filter((g) => g.eligibleSpecialCount > 0),
        [departmentGroups]
    );

    const visitedSpecialProgressCount = useMemo(
        () => deptsWithEligibleSpecial.filter((g) => visitedSpecialSet.has(g.department)).length,
        [deptsWithEligibleSpecial, visitedSpecialSet]
    );

    // Handlers
    const handleSelectMode = (mode: SlaMode) => {
        if (isDrawing) return;
        onChangeConfig((prev) => ({ ...prev, mode }));
        swalToast('success', `เปลี่ยนโหมดสุ่มเป็น "${SLA_MODE_INFO[mode].shortLabel}" แล้ว`);
    };

    const handleRestoreNormalRandom = async () => {
        if (isDrawing) return;
        const hasExclusions = excludedPeopleList.length > 0;
        if (slaConfig.mode === 'RANDOM' && !hasExclusions) {
            swalToast('info', 'ระบบอยู่ในโหมดสุ่มปกติ (สุ่มแบบมั่วไม่มีแบบแผน) อยู่แล้ว');
            return;
        }
        const ok = await swalConfirm({
            title: 'คืนค่าปกติ (สุ่มแบบมั่วไม่มีแบบแผน)?',
            text: hasExclusions
                ? `ระบบจะกลับไปสุ่มแบบอิสระเท่าเทียมกันทุกคน และล้างรายชื่อผู้ถูกตัดสิทธิ์ (${excludedPeopleList.length} คน) ออกทั้งหมด`
                : 'ระบบจะกลับไปสุ่มแบบอิสระเท่าเทียมกันทุกคนโดยไม่มีเงื่อนไข SLA (ค่า % แผนกที่ตั้งไว้จะยังเก็บไว้ให้เผื่อกลับมาใช้)',
            icon: 'question',
            confirmText: 'คืนค่าสุ่มปกติ',
        });
        if (!ok) return;
        onChangeConfig((prev) => ({
            ...prev,
            mode: 'RANDOM',
            excludedParticipantIds: [],
        }));
        swalToast('success', 'คืนค่าปกติแล้ว — ระบบจะสุ่มแบบมั่วไม่มีแบบแผนทุกคนเท่าเทียมกัน');
    };

    const handleToggleParticipant = (participantId: string) => {
        if (isDrawing) return;
        onChangeConfig((prev) => {
            const exists = prev.selectedParticipantIds.includes(participantId);
            const nextIds = exists
                ? prev.selectedParticipantIds.filter((id) => id !== participantId)
                : [...prev.selectedParticipantIds, participantId];
            // Mutually exclusive: selecting someone to win removes them from excluded list
            const nextExcluded = exists
                ? prev.excludedParticipantIds
                : prev.excludedParticipantIds.filter((id) => id !== participantId);
            return {
                ...prev,
                selectedParticipantIds: nextIds,
                excludedParticipantIds: nextExcluded,
            };
        });
    };

    const handleToggleExcludedParticipant = (participantId: string) => {
        if (isDrawing) return;
        onChangeConfig((prev) => {
            const exists = prev.excludedParticipantIds.includes(participantId);
            const nextExcluded = exists
                ? prev.excludedParticipantIds.filter((id) => id !== participantId)
                : [...prev.excludedParticipantIds, participantId];
            // Mutually exclusive: excluding someone removes them from selected winners list
            const nextSelected = exists
                ? prev.selectedParticipantIds
                : prev.selectedParticipantIds.filter((id) => id !== participantId);
            return {
                ...prev,
                excludedParticipantIds: nextExcluded,
                selectedParticipantIds: nextSelected,
            };
        });
    };

    const handleClearExcludedPeople = async () => {
        if (isDrawing || excludedPeopleList.length === 0) return;
        const ok = await swalConfirm({
            title: 'คืนสิทธิ์ให้ผู้ถูกตัดสิทธิ์ทั้งหมด?',
            text: `จะยกเลิกการตัดสิทธิ์ทั้ง ${excludedPeopleList.length} คน เพื่อให้กลับมามีสิทธิ์ลุ้นรางวัลตามปกติ`,
            icon: 'question',
            confirmText: 'คืนสิทธิ์ทั้งหมด',
        });
        if (!ok) return;
        onChangeConfig((prev) => ({ ...prev, excludedParticipantIds: [] }));
        swalToast('success', 'คืนสิทธิ์รับรางวัลให้ทุกคนเรียบร้อยแล้ว');
    };

    const handleClearSelectedPeople = async () => {
        if (isDrawing || slaConfig.selectedParticipantIds.length === 0) return;
        const ok = await swalConfirm({
            title: 'ล้างรายชื่อที่เลือกทั้งหมด?',
            text: `จะยกเลิกรายชื่อที่เลือกไว้ทั้ง ${selectedPeopleList.length} คนในช่องที่ 1`,
            icon: 'warning',
            confirmText: 'ล้างทั้งหมด',
            danger: true,
        });
        if (!ok) return;
        onChangeConfig((prev) => ({ ...prev, selectedParticipantIds: [] }));
        swalToast('info', 'ล้างรายชื่อที่เลือกในช่องที่ 1 เรียบร้อยแล้ว');
    };

    const handleDeptPctChange = (dept: string, rawVal: number, immediate = true) => {
        if (isDrawing) return;
        const clamped = Math.max(0, Math.min(100, Math.round((rawVal || 0) * 10) / 10));
        onChangeConfig(
            (prev) => {
                const base: Record<string, number> = {};
                for (const g of departmentGroups) {
                    base[g.department] = getDeptPct(g.department, g.defaultPercentage);
                }
                base[dept] = clamped;
                return {
                    ...prev,
                    departmentPercentages: base,
                };
            },
            { immediate }
        );
    };

    const handleResetDefaultPercentages = async () => {
        if (isDrawing) return;
        const ok = await swalConfirm({
            title: 'รีเซ็ต % แผนกเป็นค่าเริ่มต้น?',
            text: 'ระบบจะคำนวณ % ใหม่ตรงตามสัดส่วนฐานรายชื่อเต็มของแต่ละแผนก (จำนวนคนเต็มในแผนก ÷ จำนวนคนเต็มทั้งหมด × 100 รวม 100%)',
            icon: 'question',
            confirmText: 'รีเซ็ตเป็นค่าเริ่มต้น',
        });
        if (!ok) return;
        const defaults = computeDefaultDepartmentPercentages(participants);
        onChangeConfig((prev) => ({
            ...prev,
            departmentPercentages: defaults,
        }));
        swalToast('success', 'รีเซ็ต % ของทุกแผนกตามฐานรายชื่อเต็มเรียบร้อยแล้ว');
    };

    const handleEqualizePercentages = () => {
        if (isDrawing || allDepartmentNames.length === 0) return;
        const equalMap = computeEqualDepartmentPercentages(allDepartmentNames);
        onChangeConfig((prev) => ({
            ...prev,
            departmentPercentages: equalMap,
        }));
        swalToast('success', 'ปรับสัดส่วน % ให้เท่ากันทุกแผนกแล้ว');
    };

    const handleNormalizePercentages = () => {
        if (isDrawing || allDepartmentNames.length === 0) return;
        const currentMap: Record<string, number> = {};
        for (const g of departmentGroups) {
            currentMap[g.department] = getDeptPct(g.department, g.defaultPercentage);
        }
        const normalized = normalizeDepartmentPercentages(currentMap, allDepartmentNames);
        onChangeConfig((prev) => ({
            ...prev,
            departmentPercentages: normalized,
        }));
        swalToast('success', 'ปรับสัดส่วนรวมของทุกแผนกให้เท่ากับ 100% เรียบร้อย');
    };

    const handleToggleDepartment = (dept: string) => {
        if (isDrawing) return;
        onChangeConfig((prev) => {
            const exists = prev.selectedDepartments.includes(dept);
            const nextDepts = exists
                ? prev.selectedDepartments.filter((d) => d !== dept)
                : [...prev.selectedDepartments, dept];
            return {
                ...prev,
                selectedDepartments: nextDepts,
            };
        });
    };

    const handleSelectAllDepartments = () => {
        if (isDrawing) return;
        onChangeConfig((prev) => ({
            ...prev,
            selectedDepartments: [...allDepartmentNames],
        }));
        swalToast('info', `เลือกครบทั้ง ${allDepartmentNames.length} แผนกแล้ว`);
    };

    const handleClearSelectedDepartments = () => {
        if (isDrawing) return;
        onChangeConfig((prev) => ({
            ...prev,
            selectedDepartments: [],
        }));
        swalToast('info', 'ล้างการเลือกแผนกแล้ว');
    };

    const handleResetRoundRobin = async () => {
        if (isDrawing) return;
        const ok = await swalConfirm({
            title: 'รีเซ็ตคิววนทุกแผนก?',
            text: 'ระบบจะเริ่มนับรอบการวนครบทุกแผนกใหม่ตั้งแต่ต้น (ไม่ได้ลบประวัติผู้โชคดีเดิม)',
            icon: 'question',
            confirmText: 'รีเซ็ตคิววน',
        });
        if (!ok) return;
        onChangeConfig((prev) => ({
            ...prev,
            roundRobinVisitedNormal: [],
            roundRobinVisitedSpecial: [],
        }));
        swalToast('success', 'รีเซ็ตคิววนแผนกเรียบร้อยแล้ว');
    };

    const getModeIcon = (mode: SlaMode) => {
        switch (mode) {
            case 'RANDOM':
                return <Shuffle size={17} />;
            case 'ROUND_ROBIN_DEPT':
                return <RefreshCw size={17} />;
            case 'DEPT_PERCENTAGE':
                return <Percent size={17} />;
            case 'SPECIFIC_DEPT':
                return <Building2 size={17} />;
            case 'SPECIFIC_PEOPLE':
                return <UserCheck size={17} />;
        }
    };

    return (
        <div className="space-y-6">
            {/* SLA Top Control Header */}
            <div className="bg-white/90 backdrop-blur-md border border-[#EAE3EE] shadow-[0_8px_30px_rgba(148,136,166,0.08)] rounded-3xl p-5 sm:p-6 relative overflow-hidden">
                <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-[#9E6B84] via-[#7E87B8] to-[#C49A6C]" />

                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="flex items-start gap-3.5">
                        <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#9E6B84] to-[#7E87B8] text-white flex items-center justify-center shrink-0 shadow-sm">
                            <ShieldCheck size={23} />
                        </div>
                        <div>
                            <div className="flex flex-wrap items-center gap-2">
                                <h2 className="text-xl sm:text-2xl font-bold text-[#2E2936]">
                                    SLA — ตั้งค่าระบบควบคุมการสุ่ม
                                </h2>
                                <span
                                    className={`text-xs font-bold px-3 py-1 rounded-full border ${
                                        slaConfig.mode === 'RANDOM'
                                            ? 'bg-[#ECF6F2] text-[#3F7362] border-[#CDE6DD]'
                                            : 'bg-[#F9EEF3] text-[#945F79] border-[#E7CEDB]'
                                    }`}
                                >
                                    ใช้งานอยู่: {SLA_MODE_INFO[slaConfig.mode].shortLabel}
                                </span>
                                {excludedPeopleList.length > 0 && (
                                    <button
                                        type="button"
                                        onClick={() => setPersonSubTab('EXCLUDE')}
                                        className="inline-flex items-center gap-1 text-xs font-bold px-3 py-1 rounded-full bg-[#FDF1F3] text-[#B35867] border border-[#F0D1D7] hover:bg-[#F9E3E7] transition-colors"
                                    >
                                        <UserX size={12} />
                                        <span>ตัดสิทธิ์: {excludedPeopleList.length} คน</span>
                                    </button>
                                )}
                                <button
                                    type="button"
                                    disabled={isRefreshingSync}
                                    onClick={async () => {
                                        setIsRefreshingSync(true);
                                        try {
                                            await onForcePull();
                                            swalToast('success', 'ดึงค่า SLA ล่าสุดจากเซิร์ฟเวอร์แล้ว');
                                        } finally {
                                            setIsRefreshingSync(false);
                                        }
                                    }}
                                    title={
                                        slaLastSyncedAt
                                            ? `ซิงค์ล่าสุด: ${new Date(slaLastSyncedAt).toLocaleTimeString('th-TH')} (คลิกเพื่อดึงค่าล่าสุด)`
                                            : 'คลิกเพื่อซิงค์ค่าล่าสุดจากเซิร์ฟเวอร์'
                                    }
                                    className={`inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1 rounded-full border transition-colors ${
                                        slaSyncStatus === 'synced'
                                            ? 'bg-[#ECF6F2] text-[#356959] border-[#CDE6DD] hover:bg-[#DFF0EA]'
                                            : slaSyncStatus === 'syncing'
                                            ? 'bg-[#FCF4E8] text-[#9A6A32] border-[#EED7B4]'
                                            : slaSyncStatus === 'error'
                                            ? 'bg-[#FDF1F3] text-[#A54B5A] border-[#F0D1D7]'
                                            : 'bg-[#F4F2F8] text-[#6B6378] border-[#E4DCE8]'
                                    }`}
                                >
                                    {slaSyncStatus === 'offline' || slaSyncStatus === 'error' ? (
                                        <CloudOff size={12} />
                                    ) : (
                                        <Cloud
                                            size={12}
                                            className={
                                                slaSyncStatus === 'syncing' || isRefreshingSync
                                                    ? 'animate-pulse'
                                                    : ''
                                            }
                                        />
                                    )}
                                    <span>
                                        {isRefreshingSync || slaSyncStatus === 'syncing'
                                            ? 'กำลังซิงค์ทุกเครื่อง...'
                                            : slaSyncStatus === 'synced'
                                            ? 'ซิงค์ทุกเครื่องแล้ว ✓'
                                            : slaSyncStatus === 'error'
                                            ? 'ซิงค์มีปัญหา (แตะลองใหม่)'
                                            : 'โหมดในเครื่อง'}
                                    </span>
                                </button>
                            </div>
                            <p className="text-xs sm:text-sm text-[#787085] mt-1">
                                เลือกรูปแบบการสุ่ม กำหนดผู้มีสิทธิ์/ไม่มีสิทธิ์รับรางวัล หรือปรับ % โอกาสของแต่ละแผนกได้ทันที
                            </p>
                        </div>
                    </div>

                    <div className="flex flex-wrap gap-2.5">
                        <button
                            type="button"
                            disabled={isDrawing}
                            onClick={handleRestoreNormalRandom}
                            className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl font-semibold text-xs sm:text-sm transition-all border disabled:opacity-50 ${
                                slaConfig.mode === 'RANDOM' && excludedPeopleList.length === 0
                                    ? 'bg-[#ECF6F2] text-[#3F7362] border-[#CDE6DD]'
                                    : 'bg-gradient-to-r from-[#5A9381] to-[#4E8372] text-white border-transparent shadow-xs hover:brightness-105'
                            }`}
                        >
                            <Shuffle size={15} />
                            <span>คืนค่าปกติ (สุ่มแบบมั่วไม่มีแบบแผน)</span>
                        </button>
                        <button
                            type="button"
                            onClick={onLock}
                            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl font-semibold text-xs sm:text-sm bg-[#F6F2F7] hover:bg-[#ECE4F0] text-[#5B5268] border border-[#E4DCE8] transition-colors"
                        >
                            <Lock size={15} />
                            <span>ล็อกเมนู SLA</span>
                        </button>
                    </div>
                </div>

                {/* Strict No-Duplicate Rule Guarantee Banner */}
                <div className="mt-4 bg-[#FCF8F2] border border-[#EEDCC2] rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 text-[#7C5A34] font-semibold">
                        <Sparkles size={15} className="text-[#C49A6C] shrink-0" />
                        <span>
                            กฎป้องกันซ้ำทำงานทุกโหมด: ผู้ที่ได้รางวัลปกติแล้วจะไม่ได้ซ้ำในรอบปกติอีก • รอบพิเศษมีสิทธิ์ทุกคน แต่ผู้ที่ได้รางวัลพิเศษแล้วจะไม่ซ้ำในรอบพิเศษอีกเด็ดขาด
                        </span>
                    </div>
                    <div className="flex items-center gap-3 shrink-0 font-bold">
                        <span className="text-[#3F7362]">
                            เหลือรอบปกติ: {eligibleNormalTotal}/{participants.length}
                        </span>
                        <span className="text-[#B68652]">
                            เหลือรอบพิเศษ: {eligibleSpecialTotal}/{participants.length}
                        </span>
                    </div>
                </div>

                {/* 5-Function Mode Switcher */}
                <div className="mt-5">
                    <div className="text-xs font-bold uppercase tracking-wider text-[#8C8399] mb-2.5">
                        เลือกฟังก์ชันการสุ่มที่ต้องการใช้งาน (5 โหมด)
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                        {MODE_ORDER.map((mode) => {
                            const active = slaConfig.mode === mode;
                            const meta = SLA_MODE_INFO[mode];
                            return (
                                <button
                                    key={mode}
                                    type="button"
                                    disabled={isDrawing}
                                    onClick={() => handleSelectMode(mode)}
                                    className={`p-3.5 rounded-2xl border-2 text-left transition-all disabled:opacity-50 flex flex-col justify-between gap-2 ${
                                        active
                                            ? mode === 'RANDOM'
                                                ? 'border-[#5A9381] bg-[#EFF7F4] shadow-xs'
                                                : 'border-[#A97590] bg-[#FBF4F8] shadow-xs'
                                            : 'border-[#ECE6F0] bg-[#FAF8FB] hover:bg-white hover:border-[#D7C6DC]'
                                    }`}
                                >
                                    <div className="flex items-center justify-between gap-2">
                                        <span
                                            className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                                                active
                                                    ? mode === 'RANDOM'
                                                        ? 'bg-[#5A9381] text-white'
                                                        : 'bg-gradient-to-br from-[#A97590] to-[#8C88B8] text-white'
                                                    : 'bg-white text-[#7E768A] border border-[#E8E0EC]'
                                            }`}
                                        >
                                            {getModeIcon(mode)}
                                        </span>
                                        {active && (
                                            <span
                                                className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                                    mode === 'RANDOM'
                                                        ? 'bg-[#5A9381] text-white'
                                                        : 'bg-[#9E6B84] text-white'
                                                }`}
                                            >
                                                กำลังใช้งาน
                                            </span>
                                        )}
                                    </div>
                                    <div>
                                        <div className="font-bold text-sm text-[#2E2936] leading-snug">
                                            {meta.label}
                                        </div>
                                        <p className="text-[11px] text-[#7D758A] mt-1 leading-relaxed">
                                            {meta.description}
                                        </p>
                                    </div>
                                </button>
                            );
                        })}
                    </div>
                </div>
            </div>

            {/* TWO MAIN PANELS: ช่องที่ 1 (เลือกคน) + ช่องที่ 2 (จัดกรุ้ปแผนก & ตั้งค่า %) */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                {/* ================= ช่องที่ 1: เลือกได้ว่าใครจะได้รางวัล / ใครไม่มีสิทธิ์ได้รางวัล ================= */}
                <div
                    className={`xl:col-span-5 bg-white/90 backdrop-blur-md rounded-3xl p-5 sm:p-6 border-2 transition-colors shadow-[0_8px_30px_rgba(148,136,166,0.08)] space-y-4 ${
                        personSubTab === 'EXCLUDE'
                            ? 'border-[#DF9CA7]'
                            : slaConfig.mode === 'SPECIFIC_PEOPLE'
                            ? 'border-[#B887A0]'
                            : 'border-[#EAE3EE]'
                    }`}
                >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                            <div
                                className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-full mb-1.5 border ${
                                    personSubTab === 'EXCLUDE'
                                        ? 'text-[#B35867] bg-[#FDF1F3] border-[#F0D1D7]'
                                        : 'text-[#9E6B84] bg-[#F9EEF3] border-[#EAD4DF]'
                                }`}
                            >
                                {personSubTab === 'EXCLUDE' ? (
                                    <>
                                        <UserX size={12} /> ช่องที่ 1 • ตัดสิทธิ์รับรางวัล (มีผลทุกโหมด)
                                    </>
                                ) : (
                                    <>
                                        <Target size={12} /> ช่องที่ 1 • เลือกเฉพาะคน
                                    </>
                                )}
                            </div>
                            <h3 className="text-lg font-bold text-[#2E2936]">
                                {personSubTab === 'EXCLUDE'
                                    ? 'เลือกผู้ที่ไม่มีสิทธิ์ได้รับรางวัล'
                                    : 'ตั้งค่าเลือกผู้ที่จะได้รับรางวัล'}
                            </h3>
                            <p className="text-xs text-[#7D758A] mt-0.5">
                                {personSubTab === 'EXCLUDE'
                                    ? 'รายชื่อที่เลือกไว้จะไม่มีสิทธิ์ได้รับรางวัลทั้งรอบปกติและรอบพิเศษในทุกโหมดการสุ่ม'
                                    : 'เลือกรายชื่อคนที่ต้องการให้ได้รับรางวัล (ระบบจะข้ามคนที่ได้ไปแล้วอัตโนมัติ)'}
                            </p>
                        </div>

                        {personSubTab === 'INCLUDE' && slaConfig.mode !== 'SPECIFIC_PEOPLE' && (
                            <button
                                type="button"
                                disabled={isDrawing}
                                onClick={() => handleSelectMode('SPECIFIC_PEOPLE')}
                                className="text-xs font-semibold px-3 py-1.5 rounded-xl bg-[#F6EEF3] hover:bg-[#ECDBE5] text-[#945F79] border border-[#E7D3DF] transition-colors disabled:opacity-50"
                            >
                                เปิดใช้โหมดเลือกเฉพาะคน
                            </button>
                        )}
                    </div>

                    {/* Sub-tab Switcher: เลือกคนให้ได้รางวัล vs เลือกคนไม่มีสิทธิ์ได้รางวัล */}
                    <div className="grid grid-cols-2 gap-1.5 bg-[#F6F2F7] p-1 rounded-2xl border border-[#E6DEEB]">
                        <button
                            type="button"
                            onClick={() => setPersonSubTab('INCLUDE')}
                            className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold transition-all ${
                                personSubTab === 'INCLUDE'
                                    ? 'bg-[#9E6B84] text-white shadow-xs'
                                    : 'text-[#6A6276] hover:bg-white/70'
                            }`}
                        >
                            <UserCheck size={14} />
                            <span>เลือกให้ได้รางวัล ({selectedPeopleList.length})</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setPersonSubTab('EXCLUDE')}
                            className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold transition-all ${
                                personSubTab === 'EXCLUDE'
                                    ? 'bg-[#C86D7C] text-white shadow-xs'
                                    : 'text-[#8C525D] hover:bg-white/70'
                            }`}
                        >
                            <UserX size={14} />
                            <span>ไม่มีสิทธิ์ได้รางวัล ({excludedPeopleList.length})</span>
                        </button>
                    </div>

                    {personSubTab === 'INCLUDE' ? (
                        <>
                            {/* Stealth Auto-Fallback Info Note (Visible only to Super Admin inside SLA) */}
                            <div className="p-3 rounded-2xl bg-[#FAF7FB] border border-[#EAE2EE] text-xs leading-relaxed">
                                <div className="font-bold text-[#3C3346]">
                                    ทำงานแบบเงียบอัตโนมัติ (Stealth Auto-Fallback)
                                </div>
                                <div className="text-[#7D758A] mt-0.5">
                                    • หากเลือกไว้น้อยกว่าจำนวนที่สุ่ม ที่เหลือจะสุ่มเติมจากผู้มีสิทธิ์อัตโนมัติ<br />
                                    • เมื่อรายชื่อที่เลือกได้รับรางวัลครบแล้ว ระบบจะสลับกลับเป็นโหมดสุ่มปกติทันทีโดยไม่แสดงแจ้งเตือนใดๆ หน้า Live Control
                                </div>
                            </div>

                            {/* Selected People Queue Summary */}
                            <div className="bg-[#FBF4F8] border border-[#EADAE3] rounded-2xl p-3.5 space-y-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="text-xs font-bold text-[#6E445A]">
                                        เลือกไว้แล้ว {selectedPeopleList.length} คน{' '}
                                        <span className="font-medium text-[#8B6A7B]">
                                            (พร้อมรอบปกติ {selectedEligibleNormalCount} • พร้อมรอบพิเศษ{' '}
                                            {selectedEligibleSpecialCount})
                                        </span>
                                    </div>
                                    {selectedPeopleList.length > 0 && (
                                        <button
                                            type="button"
                                            disabled={isDrawing}
                                            onClick={handleClearSelectedPeople}
                                            className="text-[11px] font-semibold text-[#B35867] hover:underline disabled:opacity-50"
                                        >
                                            ล้างทั้งหมด
                                        </button>
                                    )}
                                </div>

                                {selectedPeopleList.length > 0 ? (
                                    <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto pr-1">
                                        {selectedPeopleList.map((p, idx) => {
                                            const wonNormal = p.status === 'Winner';
                                            const wonSpecial = specialWinnerIds.has(p.id);
                                            return (
                                                <span
                                                    key={p.id}
                                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-semibold border ${
                                                        wonNormal && wonSpecial
                                                            ? 'bg-[#F5F2F6] text-[#9B93A7] border-[#E4DCE8] line-through'
                                                            : 'bg-white text-[#2E2936] border-[#E5D3DF]'
                                                    }`}
                                                >
                                                    <span className="text-[10px] font-bold text-[#9E6B84]">
                                                        #{idx + 1}
                                                    </span>
                                                    <span>{p.name}</span>
                                                    <span className="text-[10px] text-[#8D8499]">
                                                        ({normalizeDepartment(p.department)})
                                                    </span>
                                                    {wonNormal && (
                                                        <span className="text-[9px] bg-[#F9EEF3] text-[#9E6B84] px-1.5 py-0.2 rounded-full">
                                                            ได้ปกติแล้ว
                                                        </span>
                                                    )}
                                                    {wonSpecial && (
                                                        <span className="text-[9px] bg-[#FCF2DF] text-[#9A6D3B] px-1.5 py-0.2 rounded-full">
                                                            ได้พิเศษแล้ว
                                                        </span>
                                                    )}
                                                    <button
                                                        type="button"
                                                        disabled={isDrawing}
                                                        onClick={() => handleToggleParticipant(p.id)}
                                                        className="text-[#9E95AA] hover:text-[#B35867] ml-0.5"
                                                        aria-label={`นำ ${p.name} ออก`}
                                                    >
                                                        <X size={13} />
                                                    </button>
                                                </span>
                                            );
                                        })}
                                    </div>
                                ) : (
                                    <div className="text-xs text-[#9C8492] py-1">
                                        ยังไม่ได้เลือกรายชื่อ — ติ๊กเลือกผู้เข้าร่วมจากรายการด้านล่างได้เลย
                                    </div>
                                )}
                            </div>
                        </>
                    ) : (
                        /* Excluded People Summary Box */
                        <div className="bg-[#FDF4F5] border border-[#F0D1D7] rounded-2xl p-3.5 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="text-xs font-bold text-[#A54B5A] flex items-center gap-1.5">
                                    <Ban size={13} />
                                    <span>ผู้ที่ไม่มีสิทธิ์ได้รับรางวัล ({excludedPeopleList.length} คน)</span>
                                </div>
                                {excludedPeopleList.length > 0 && (
                                    <button
                                        type="button"
                                        disabled={isDrawing}
                                        onClick={handleClearExcludedPeople}
                                        className="text-[11px] font-semibold text-[#B35867] hover:underline disabled:opacity-50"
                                    >
                                        คืนสิทธิ์ทั้งหมด
                                    </button>
                                )}
                            </div>

                            {excludedPeopleList.length > 0 ? (
                                <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto pr-1">
                                    {excludedPeopleList.map((p) => (
                                        <span
                                            key={p.id}
                                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-semibold bg-white text-[#9D4655] border border-[#F0CBD2]"
                                        >
                                            <Ban size={11} className="text-[#C86D7C] shrink-0" />
                                            <span>{p.name}</span>
                                            <span className="text-[10px] text-[#B27B85]">
                                                ({normalizeDepartment(p.department)})
                                            </span>
                                            <button
                                                type="button"
                                                disabled={isDrawing}
                                                onClick={() => handleToggleExcludedParticipant(p.id)}
                                                className="text-[#C86D7C] hover:text-[#8E3242] ml-0.5"
                                                aria-label={`คืนสิทธิ์ให้ ${p.name}`}
                                                title="คลิกเพื่อคืนสิทธิ์รับรางวัล"
                                            >
                                                <X size={13} />
                                            </button>
                                        </span>
                                    ))}
                                </div>
                            ) : (
                                <div className="text-xs text-[#A5707A] py-1">
                                    ยังไม่มีรายชื่อที่ถูกตัดสิทธิ์ — ติ๊กเลือกรายชื่อด้านล่างเพื่อตัดสิทธิ์ไม่ให้ได้รับรางวัลในทุกโหมด
                                </div>
                            )}
                        </div>
                    )}

                    {/* Search & Filter Controls */}
                    <div className="space-y-2.5">
                        <div className="relative">
                            <Search
                                size={15}
                                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#9B93A7]"
                            />
                            <input
                                type="text"
                                value={personSearch}
                                onChange={(e) => setPersonSearch(e.target.value)}
                                placeholder="ค้นหาชื่อ, รหัส หรือแผนก..."
                                className="w-full bg-[#FAF8FB] border border-[#E4DCE8] rounded-xl pl-9 pr-3.5 py-2 text-sm text-[#2E2936] placeholder:text-[#ABA3B6] focus:outline-none focus:border-[#A8758E] focus:bg-white"
                            />
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                            <select
                                value={personDeptFilter}
                                onChange={(e) => setPersonDeptFilter(e.target.value)}
                                className="bg-white border border-[#E4DCE8] rounded-xl px-3 py-1.5 text-xs font-medium text-[#4A4256] focus:outline-none focus:border-[#A8758E]"
                            >
                                <option value="ALL">ทุกแผนก ({allDepartmentNames.length})</option>
                                {allDepartmentNames.map((dept) => (
                                    <option key={dept} value={dept}>
                                        {dept}
                                    </option>
                                ))}
                            </select>

                            <select
                                value={personEligibilityFilter}
                                onChange={(e) =>
                                    setPersonEligibilityFilter(
                                        e.target.value as
                                            | 'ALL'
                                            | 'NORMAL_ELIGIBLE'
                                            | 'SPECIAL_ELIGIBLE'
                                            | 'SELECTED'
                                            | 'EXCLUDED'
                                    )
                                }
                                className="bg-white border border-[#E4DCE8] rounded-xl px-3 py-1.5 text-xs font-medium text-[#4A4256] focus:outline-none focus:border-[#A8758E]"
                            >
                                <option value="ALL">แสดงทุกคน ({participants.length})</option>
                                <option value="NORMAL_ELIGIBLE">
                                    มีสิทธิ์รอบปกติ ({eligibleNormalTotal})
                                </option>
                                <option value="SPECIAL_ELIGIBLE">
                                    มีสิทธิ์รอบพิเศษ ({eligibleSpecialTotal})
                                </option>
                                <option value="SELECTED">
                                    เฉพาะที่เลือกให้ได้ ({selectedPeopleList.length})
                                </option>
                                <option value="EXCLUDED">
                                    เฉพาะที่ไม่มีสิทธิ์ ({excludedPeopleList.length})
                                </option>
                            </select>
                        </div>
                    </div>

                    {/* Scrollable Participant Checklist */}
                    <div className="border border-[#EAE2EE] rounded-2xl overflow-hidden bg-white">
                        <div className="max-h-[470px] overflow-y-auto divide-y divide-[#F2ECF5]">
                            {filteredParticipants.map((p) => {
                                const isSelected = selectedIdSet.has(p.id);
                                const isExcluded = excludedIdSet.has(p.id);
                                const isChecked =
                                    personSubTab === 'EXCLUDE' ? isExcluded : isSelected;
                                const wonNormal = p.status === 'Winner';
                                const wonSpecial = specialWinnerIds.has(p.id);
                                const normalRound = normalWinnerRoundMap.get(p.id);
                                const specialRound = specialWinnerRoundMap.get(p.id);
                                return (
                                    <div
                                        key={p.id}
                                        className={`flex items-center gap-3 px-3.5 py-2.5 transition-colors ${
                                            isExcluded
                                                ? 'bg-[#FDF4F5]'
                                                : isSelected
                                                ? 'bg-[#FBF4F8]'
                                                : 'hover:bg-[#FAF7FB]'
                                        }`}
                                    >
                                        <label className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer">
                                            <input
                                                type="checkbox"
                                                disabled={isDrawing}
                                                checked={isChecked}
                                                onChange={() =>
                                                    personSubTab === 'EXCLUDE'
                                                        ? handleToggleExcludedParticipant(p.id)
                                                        : handleToggleParticipant(p.id)
                                                }
                                                className={`w-4 h-4 rounded shrink-0 ${
                                                    personSubTab === 'EXCLUDE'
                                                        ? 'accent-[#C86D7C]'
                                                        : 'accent-[#9E6B84]'
                                                }`}
                                            />
                                            <div className="min-w-0 flex-1">
                                                <div className="flex items-center gap-2">
                                                    <span
                                                        className={`font-semibold text-sm truncate ${
                                                            isExcluded
                                                                ? 'text-[#A54B5A] line-through'
                                                                : 'text-[#2E2936]'
                                                        }`}
                                                    >
                                                        {p.name}
                                                    </span>
                                                    <span className="text-[11px] font-mono text-[#968DA3] shrink-0">
                                                        {p.id}
                                                    </span>
                                                </div>
                                                <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                                                    <span className="text-[11px] font-medium text-[#6B6378] bg-[#F4F0F7] px-2 py-0.5 rounded-md">
                                                        {normalizeDepartment(p.department)}
                                                    </span>
                                                    {isExcluded ? (
                                                        <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-[#FCE5E9] text-[#B35867] border border-[#F2C6CE] px-2 py-0.5 rounded-full">
                                                            <Ban size={10} /> ไม่มีสิทธิ์ได้รางวัล
                                                        </span>
                                                    ) : wonNormal ? (
                                                        <span className="text-[10px] font-semibold bg-[#F9EEF3] text-[#98627C] px-2 py-0.5 rounded-full">
                                                            ได้ปกติแล้ว
                                                            {normalRound ? ` #${normalRound}` : ''}
                                                        </span>
                                                    ) : (
                                                        <span className="text-[10px] font-semibold bg-[#ECF6F2] text-[#3F7362] px-2 py-0.5 rounded-full">
                                                            พร้อมปกติ
                                                        </span>
                                                    )}
                                                    {!isExcluded && wonSpecial && (
                                                        <span className="text-[10px] font-semibold bg-[#FCF2DF] text-[#9A6D3B] px-2 py-0.5 rounded-full">
                                                            ได้พิเศษแล้ว
                                                            {specialRound ? ` #${specialRound}` : ''}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                        </label>

                                        {/* Quick inline toggle for Exclude / Restore */}
                                        <button
                                            type="button"
                                            disabled={isDrawing}
                                            onClick={() => handleToggleExcludedParticipant(p.id)}
                                            title={
                                                isExcluded
                                                    ? 'คลิกเพื่อคืนสิทธิ์รับรางวัล'
                                                    : 'คลิกเพื่อตัดสิทธิ์ไม่ให้ได้รับรางวัล'
                                            }
                                            className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors disabled:opacity-50 ${
                                                isExcluded
                                                    ? 'bg-[#C86D7C] text-white border-[#C86D7C] hover:bg-[#B45B6A]'
                                                    : 'bg-white text-[#9D6973] border-[#EED9DE] hover:bg-[#FDF1F3] hover:text-[#B35867]'
                                            }`}
                                        >
                                            {isExcluded ? 'คืนสิทธิ์' : 'ตัดสิทธิ์'}
                                        </button>
                                    </div>
                                );
                            })}
                            {filteredParticipants.length === 0 && (
                                <div className="py-10 text-center text-xs text-[#9E95AA] font-medium">
                                    ไม่พบรายชื่อผู้เข้าร่วมตามเงื่อนไขที่ค้นหา
                                </div>
                            )}
                        </div>
                    </div>
                </div>

                {/* ================= ช่องที่ 2: ดูแผนกทั้งหมดจัดกรุ้ป & ปรับ % + วนแผนก + เฉพาะแผนก ================= */}
                <div
                    className={`xl:col-span-7 bg-white/90 backdrop-blur-md rounded-3xl p-5 sm:p-6 border-2 transition-colors shadow-[0_8px_30px_rgba(148,136,166,0.08)] space-y-4 ${
                        slaConfig.mode === 'DEPT_PERCENTAGE' ||
                        slaConfig.mode === 'ROUND_ROBIN_DEPT' ||
                        slaConfig.mode === 'SPECIFIC_DEPT'
                            ? 'border-[#969CC9]'
                            : 'border-[#EAE3EE]'
                    }`}
                >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#5E6598] bg-[#EEF0FA] border border-[#D8DCF2] px-2.5 py-0.5 rounded-full mb-1.5">
                                <Building2 size={12} /> ช่องที่ 2 • จัดกลุ่มแผนกทั้งหมด & สัดส่วน %
                            </div>
                            <h3 className="text-lg font-bold text-[#2E2936]">
                                จัดการแผนก ({departmentGroups.length} แผนก • {participants.length} คน)
                            </h3>
                            <p className="text-xs text-[#7D758A] mt-0.5">
                                ปรับ % ของทั้งแผนกโดยคิดจากฐานรายชื่อเต็ม (คนเต็มในแผนก ÷ คนเต็มทั้งหมด × 100 คงที่ไม่เปลี่ยนตามคนที่เหลือในแผนก) และเลือกแผนกเฉพาะเจาะจงได้ทันที
                            </p>
                        </div>

                        {/* Total Percentage Indicator */}
                        <div
                            className={`px-3.5 py-2 rounded-2xl border text-right shrink-0 ${
                                Math.abs(totalConfiguredPct - 100) < 0.2
                                    ? 'bg-[#ECF6F2] border-[#CDE6DD] text-[#356959]'
                                    : 'bg-[#FCF4E8] border-[#EED7B4] text-[#9A6A32]'
                            }`}
                        >
                            <div className="text-[10px] font-bold uppercase">ผลรวม % ที่ตั้งไว้</div>
                            <div className="text-lg font-black leading-tight">
                                {totalConfiguredPct.toFixed(1)}%
                            </div>
                        </div>
                    </div>

                    {/* Action Toolbar for Channel 2 */}
                    <div className="flex flex-wrap items-center gap-2 bg-[#FAF7FB] border border-[#EAE2EE] p-3 rounded-2xl">
                        <button
                            type="button"
                            disabled={isDrawing || departmentGroups.length === 0}
                            onClick={handleResetDefaultPercentages}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-white hover:bg-[#F7F1F8] text-[#5B5268] border border-[#E2D9E7] transition-colors disabled:opacity-50"
                        >
                            <RotateCcw size={13} />
                            <span>รีเซ็ตค่าเริ่มต้น (ตามฐานรายชื่อเต็ม)</span>
                        </button>

                        <button
                            type="button"
                            disabled={isDrawing || departmentGroups.length === 0}
                            onClick={handleEqualizePercentages}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-white hover:bg-[#F7F1F8] text-[#5B5268] border border-[#E2D9E7] transition-colors disabled:opacity-50"
                        >
                            <Scale size={13} />
                            <span>เฉลี่ยเท่ากันทุกแผนก</span>
                        </button>

                        {Math.abs(totalConfiguredPct - 100) >= 0.2 && (
                            <button
                                type="button"
                                disabled={isDrawing || departmentGroups.length === 0}
                                onClick={handleNormalizePercentages}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-[#D8B584] hover:brightness-105 text-[#38291A] transition-all disabled:opacity-50"
                            >
                                <CheckCircle2 size={13} />
                                <span>ปรับรวมให้เป็น 100% อัตโนมัติ</span>
                            </button>
                        )}

                        <div className="ml-auto flex flex-wrap items-center gap-2">
                            {slaConfig.mode === 'ROUND_ROBIN_DEPT' && (
                                <button
                                    type="button"
                                    disabled={isDrawing}
                                    onClick={handleResetRoundRobin}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-[#F6EEF3] hover:bg-[#ECDBE5] text-[#945F79] border border-[#E7D3DF] transition-colors disabled:opacity-50"
                                >
                                    <RefreshCw size={13} />
                                    <span>รีเซ็ตคิววนแผนก</span>
                                </button>
                            )}

                            {slaConfig.mode === 'SPECIFIC_DEPT' && (
                                <>
                                    <button
                                        type="button"
                                        disabled={isDrawing}
                                        onClick={handleSelectAllDepartments}
                                        className="px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-[#EEF0FA] text-[#5B649B] border border-[#D8DCF2] hover:bg-[#E4E7F7] disabled:opacity-50"
                                    >
                                        เลือกทุกแผนก
                                    </button>
                                    <button
                                        type="button"
                                        disabled={isDrawing}
                                        onClick={handleClearSelectedDepartments}
                                        className="px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-white text-[#8C8399] border border-[#E2D9E7] hover:bg-[#FAF7FB] disabled:opacity-50"
                                    >
                                        ล้างการเลือก
                                    </button>
                                </>
                            )}
                        </div>
                    </div>

                    {/* Context Info Strip depending on active department mode */}
                    {slaConfig.mode === 'ROUND_ROBIN_DEPT' && (
                        <div className="bg-[#F5F3FC] border border-[#DDD8F3] rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#544E82]">
                            <span className="font-bold flex items-center gap-1.5">
                                <RefreshCw size={14} /> สถานะโหมดวนจนครบทุกแผนก:
                            </span>
                            <div className="flex flex-wrap gap-3 font-semibold">
                                <span>
                                    รอบปกติ: วนไปแล้ว{' '}
                                    <strong>
                                        {visitedNormalProgressCount}/{deptsWithEligibleNormal.length}
                                    </strong>{' '}
                                    แผนก
                                </span>
                                <span>•</span>
                                <span>
                                    รอบพิเศษ: วนไปแล้ว{' '}
                                    <strong>
                                        {visitedSpecialProgressCount}/{deptsWithEligibleSpecial.length}
                                    </strong>{' '}
                                    แผนก
                                </span>
                            </div>
                        </div>
                    )}

                    {slaConfig.mode === 'SPECIFIC_DEPT' && (
                        <div className="bg-[#F4F5FB] border border-[#D8DCF2] rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#4E568A]">
                            <span className="font-bold flex items-center gap-1.5">
                                <Building2 size={14} /> โหมดเลือกเฉพาะเจาะจงแผนก: ติ๊กเลือกแผนกด้านล่าง (เลือกแล้ว{' '}
                                {slaConfig.selectedDepartments.length} แผนก)
                            </span>
                            <span className="font-semibold">
                                ผู้มีสิทธิ์รวมในแผนกที่เลือก: รอบปกติ{' '}
                                <strong>
                                    {departmentGroups
                                        .filter((g) => selectedDeptSet.has(g.department))
                                        .reduce((acc, g) => acc + g.eligibleNormalCount, 0)}
                                </strong>{' '}
                                คน • รอบพิเศษ{' '}
                                <strong>
                                    {departmentGroups
                                        .filter((g) => selectedDeptSet.has(g.department))
                                        .reduce((acc, g) => acc + g.eligibleSpecialCount, 0)}
                                </strong>{' '}
                                คน
                            </span>
                        </div>
                    )}

                    {/* Grouped Department List */}
                    <div className="space-y-3 max-h-[600px] overflow-y-auto pr-1">
                        {departmentGroups.map((group) => {
                            const pct = getDeptPct(group.department, group.defaultPercentage);
                            const effectivePct =
                                totalConfiguredPct > 0
                                    ? Math.round(((pct / totalConfiguredPct) * 100) * 10) / 10
                                    : 0;
                            const actualNormalShare =
                                totalNormalWins > 0
                                    ? Math.round(((group.normalWonCount / totalNormalWins) * 100) * 10) /
                                      10
                                    : 0;
                            const isDeptSelected = selectedDeptSet.has(group.department);
                            const isVisitedNormal = visitedNormalSet.has(group.department);
                            const isExpanded = Boolean(expandedDepts[group.department]);

                            return (
                                <div
                                    key={group.department}
                                    className={`rounded-2xl border p-4 transition-all ${
                                        slaConfig.mode === 'SPECIFIC_DEPT' && isDeptSelected
                                            ? 'bg-[#F5F6FC] border-[#969CC9] shadow-xs'
                                            : 'bg-white border-[#EAE2EE] hover:border-[#D9CCE0]'
                                    }`}
                                >
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                        {/* Left: Checkbox + Dept Name + Stats */}
                                        <div className="flex items-start gap-3 min-w-0 flex-1">
                                            <button
                                                type="button"
                                                disabled={isDrawing}
                                                onClick={() => handleToggleDepartment(group.department)}
                                                title="ติ๊กเพื่อใช้กับโหมดเลือกเฉพาะเจาะจงแผนก"
                                                className={`mt-0.5 w-6 h-6 rounded-lg border-2 flex items-center justify-center shrink-0 transition-colors disabled:opacity-50 ${
                                                    isDeptSelected
                                                        ? 'bg-[#7E87B8] border-[#7E87B8] text-white'
                                                        : 'bg-white border-[#D6CCE0] hover:border-[#969CC9]'
                                                }`}
                                            >
                                                {isDeptSelected && <Check size={14} strokeWidth={3} />}
                                            </button>

                                            <div className="min-w-0 flex-1">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span className="font-bold text-base text-[#2E2936]">
                                                        {group.department}
                                                    </span>
                                                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold bg-[#F4F0F7] text-[#5B5268] px-2 py-0.5 rounded-full">
                                                        <Users size={11} /> {group.totalCount} คน
                                                    </span>
                                                    {slaConfig.mode === 'ROUND_ROBIN_DEPT' && (
                                                        <span
                                                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                                                group.eligibleNormalCount === 0
                                                                    ? 'bg-[#F4F0F7] text-[#9E95AA]'
                                                                    : isVisitedNormal
                                                                    ? 'bg-[#ECF6F2] text-[#3F7362]'
                                                                    : 'bg-[#FCF2DF] text-[#9A6D3B]'
                                                            }`}
                                                        >
                                                            {group.eligibleNormalCount === 0
                                                                ? 'ครบทุกคนแล้ว'
                                                                : isVisitedNormal
                                                                ? 'ได้แล้วในรอบวนนี้'
                                                                : 'รอวนถึง'}
                                                        </span>
                                                    )}
                                                </div>

                                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#7D758A] mt-1">
                                                    <span>
                                                        เหลือปกติ:{' '}
                                                        <strong className="text-[#3F7362]">
                                                            {group.eligibleNormalCount}
                                                        </strong>
                                                    </span>
                                                    <span>
                                                        เหลือพิเศษ:{' '}
                                                        <strong className="text-[#B68652]">
                                                            {group.eligibleSpecialCount}
                                                        </strong>
                                                    </span>
                                                    <span>
                                                        ได้ปกติแล้ว:{' '}
                                                        <strong className="text-[#9E6B84]">
                                                            {group.normalWonCount}
                                                        </strong>
                                                        {totalNormalWins > 0 && ` (${actualNormalShare}%)`}
                                                    </span>
                                                    {group.excludedCount > 0 && (
                                                        <span>
                                                            ตัดสิทธิ์:{' '}
                                                            <strong className="text-[#B35867]">
                                                                {group.excludedCount}
                                                            </strong>
                                                        </span>
                                                    )}
                                                    {group.specialWonCount > 0 && (
                                                        <span>
                                                            ได้พิเศษแล้ว:{' '}
                                                            <strong className="text-[#B68652]">
                                                                {group.specialWonCount}
                                                            </strong>
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                        </div>

                                        {/* Right: % Slider & Numeric Input */}
                                        <div className="flex items-center gap-2.5 sm:w-64 shrink-0">
                                            <div className="flex-1">
                                                <input
                                                    type="range"
                                                    min={0}
                                                    max={100}
                                                    step={0.5}
                                                    disabled={isDrawing}
                                                    value={pct}
                                                    onChange={(e) =>
                                                        handleDeptPctChange(
                                                            group.department,
                                                            parseFloat(e.target.value),
                                                            false
                                                        )
                                                    }
                                                    className="w-full accent-[#9E6B84] cursor-pointer disabled:opacity-50"
                                                />
                                                <div className="flex justify-between text-[10px] text-[#8E859B] -mt-0.5">
                                                    <span>ฐานเต็ม {group.defaultPercentage.toFixed(1)}%</span>
                                                    <span>สิทธิ์สุ่มจริง {effectivePct.toFixed(1)}%</span>
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-1 shrink-0">
                                                <input
                                                    type="number"
                                                    min={0}
                                                    max={100}
                                                    step={0.5}
                                                    disabled={isDrawing}
                                                    value={pct}
                                                    onChange={(e) =>
                                                        handleDeptPctChange(
                                                            group.department,
                                                            parseFloat(e.target.value)
                                                        )
                                                    }
                                                    className="w-16 text-center text-sm font-bold text-[#8E5B75] bg-[#FAF8FB] border border-[#DFCED8] rounded-xl py-1.5 px-1.5 focus:outline-none focus:border-[#9E6B84] focus:bg-white disabled:opacity-50"
                                                />
                                                <span className="text-xs font-bold text-[#6E667A]">%</span>
                                            </div>
                                        </div>
                                    </div>

                                    {/* Visual Progress Bar + Expand Members Toggle */}
                                    <div className="mt-3 flex items-center gap-3">
                                        <div className="flex-1 h-2 bg-[#F2ECF5] rounded-full overflow-hidden">
                                            <div
                                                className="h-full rounded-full bg-gradient-to-r from-[#B47E98] to-[#8789B8] transition-all duration-200"
                                                style={{ width: `${Math.min(100, effectivePct)}%` }}
                                            />
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() =>
                                                setExpandedDepts((prev) => ({
                                                    ...prev,
                                                    [group.department]: !prev[group.department],
                                                }))
                                            }
                                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#7E768A] hover:text-[#2E2936] shrink-0"
                                        >
                                            <span>{isExpanded ? 'ซ่อนรายชื่อ' : 'ดูรายชื่อ'}</span>
                                            {isExpanded ? (
                                                <ChevronUp size={13} />
                                            ) : (
                                                <ChevronDown size={13} />
                                            )}
                                        </button>
                                    </div>

                                    {/* Expandable Members Preview */}
                                    {isExpanded && (
                                        <div className="mt-3 pt-3 border-t border-[#F0EAF3] flex flex-wrap gap-1.5">
                                            {group.members.map((m) => {
                                                const wonNormal = m.status === 'Winner';
                                                const wonSpecial = specialWinnerIds.has(m.id);
                                                const isExcluded = excludedIdSet.has(m.id);
                                                return (
                                                    <span
                                                        key={m.id}
                                                        className={`text-[11px] px-2.5 py-1 rounded-lg border font-medium ${
                                                            isExcluded
                                                                ? 'bg-[#FDF1F3] text-[#B35867] border-[#F0D1D7] line-through'
                                                                : wonNormal
                                                                ? 'bg-[#F9EEF3] text-[#98627C] border-[#EAD5E0]'
                                                                : 'bg-[#FAF8FB] text-[#3C3346] border-[#EAE2EE]'
                                                        }`}
                                                    >
                                                        {m.name}
                                                        {isExcluded ? ' ✕ตัดสิทธิ์' : ''}
                                                        {!isExcluded && wonNormal ? ' ✓ปกติ' : ''}
                                                        {!isExcluded && wonSpecial ? ' ★พิเศษ' : ''}
                                                    </span>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            );
                        })}

                        {departmentGroups.length === 0 && (
                            <div className="py-12 text-center text-sm text-[#9E95AA] font-medium bg-[#FAF7FB] rounded-2xl border border-dashed border-[#DFD6E5]">
                                ยังไม่มีรายชื่อผู้เข้าร่วมในระบบ กรุณาอัปโหลดไฟล์ CSV ก่อนตั้งค่าแผนก
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
