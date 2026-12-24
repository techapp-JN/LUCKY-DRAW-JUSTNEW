import type { DrawLog, Participant, RoundType } from './dataService';

export type SlaMode =
    | 'RANDOM'
    | 'ROUND_ROBIN_DEPT'
    | 'DEPT_PERCENTAGE'
    | 'SPECIFIC_DEPT'
    | 'SPECIFIC_PEOPLE';

export type SlaConfig = {
    mode: SlaMode;
    selectedParticipantIds: string[];
    excludedParticipantIds: string[];
    fillRemainingRandomly: boolean;
    departmentPercentages: Record<string, number>;
    selectedDepartments: string[];
    roundRobinVisitedNormal: string[];
    roundRobinVisitedSpecial: string[];
};

export const SLA_STORAGE_KEY = 'luckydraw_sla_config_v1';
export const SLA_ACCESS_PASSWORD = 'love';
export const UNSPECIFIED_DEPARTMENT = 'ไม่ระบุแผนก';

export const DEFAULT_SLA_CONFIG: SlaConfig = {
    mode: 'RANDOM',
    selectedParticipantIds: [],
    excludedParticipantIds: [],
    fillRemainingRandomly: true,
    departmentPercentages: {},
    selectedDepartments: [],
    roundRobinVisitedNormal: [],
    roundRobinVisitedSpecial: [],
};

export const SLA_MODE_INFO: Record<
    SlaMode,
    { label: string; shortLabel: string; description: string }
> = {
    RANDOM: {
        label: 'คืนค่าปกติ (สุ่มแบบมั่วไม่มีแบบแผน)',
        shortLabel: 'สุ่มปกติ',
        description: 'สุ่มอิสระเท่าเทียมกันทุกคน ไม่มีเงื่อนไขแผนกหรือบุคคล',
    },
    ROUND_ROBIN_DEPT: {
        label: 'วนจนครบทุกแผนก',
        shortLabel: 'วนครบทุกแผนก',
        description: 'กระจายรางวัลให้ครบทุกแผนกก่อน แล้วจึงเริ่มวนรอบใหม่โดยไม่ซ้ำคนเดิม',
    },
    DEPT_PERCENTAGE: {
        label: 'เลือกตาม % ที่กำหนด',
        shortLabel: 'ตาม % แผนก',
        description:
            'สุ่มตาม % จากฐานรายชื่อเต็มของทั้งแผนก (รวมทุกแผนก 100% คงที่ไม่เปลี่ยนตามคนที่เหลือในแผนก) พร้อมเฉลี่ยสถิติให้ตรงเป้า',
    },
    SPECIFIC_DEPT: {
        label: 'เลือกเฉพาะเจาะจงแผนก',
        shortLabel: 'เฉพาะแผนก',
        description: 'สุ่มเฉพาะผู้มีสิทธิ์ที่อยู่ในแผนกที่ติ๊กเลือกไว้เท่านั้น',
    },
    SPECIFIC_PEOPLE: {
        label: 'เลือกเฉพาะคนได้',
        shortLabel: 'เฉพาะบุคคล',
        description: 'กำหนดรายชื่อผู้ที่จะได้รับรางวัลจากช่องที่ 1 (ไม่ซ้ำคนที่ได้ไปแล้ว)',
    },
};

export function normalizeDepartment(department?: string | null): string {
    const trimmed = (department || '').trim();
    return trimmed.length > 0 ? trimmed : UNSPECIFIED_DEPARTMENT;
}

export function pickRandomUnique<T>(pool: T[], count: number): T[] {
    const copy = [...pool];
    const limit = Math.min(Math.max(0, count), copy.length);
    for (let i = 0; i < limit; i++) {
        const j = i + Math.floor(Math.random() * (copy.length - i));
        const temp = copy[i];
        copy[i] = copy[j];
        copy[j] = temp;
    }
    return copy.slice(0, limit);
}

/**
 * Largest-remainder (Hamilton) rounding to 0.1% precision so values always sum to exactly 100.0%
 * while every department stays within ±0.1% of its exact ratio.
 */
function roundSharesTo100(
    entries: Array<{ key: string; weight: number; tieBreakCount?: number }>
): Record<string, number> {
    if (entries.length === 0) return {};
    const totalWeight = entries.reduce((acc, e) => acc + Math.max(0, e.weight), 0);
    if (totalWeight <= 0) {
        return computeEqualDepartmentPercentages(entries.map((e) => e.key));
    }

    const TOTAL_TENTHS = 1000; // 100.0% in 0.1% units
    const computed = entries.map((e) => {
        const exactTenths = (Math.max(0, e.weight) / totalWeight) * TOTAL_TENTHS;
        const floorTenths = Math.floor(exactTenths);
        return {
            key: e.key,
            floorTenths,
            remainder: exactTenths - floorTenths,
            tieBreakCount: e.tieBreakCount ?? e.weight,
        };
    });

    let remainingTenths =
        TOTAL_TENTHS - computed.reduce((acc, item) => acc + item.floorTenths, 0);

    const byRemainder = [...computed].sort((a, b) => {
        if (Math.abs(b.remainder - a.remainder) > 1e-9) return b.remainder - a.remainder;
        if (b.tieBreakCount !== a.tieBreakCount) return b.tieBreakCount - a.tieBreakCount;
        return a.key.localeCompare(b.key, 'th');
    });

    const bonusSet = new Set<string>();
    for (let i = 0; i < byRemainder.length && remainingTenths > 0; i++) {
        bonusSet.add(byRemainder[i].key);
        remainingTenths -= 1;
    }

    const result: Record<string, number> = {};
    for (const item of computed) {
        const tenths = item.floorTenths + (bonusSet.has(item.key) ? 1 : 0);
        result[item.key] = tenths / 10;
    }
    return result;
}

/**
 * Default percentage per department calculated strictly from the FULL participant roster:
 *   defaultPct(dept) = (fullHeadcount(dept) / fullTotalParticipants) * 100
 * Larger departments get proportionally higher %, smaller departments get proportionally lower %,
 * rounded via Largest-Remainder method to sum to exactly 100.0%.
 */
export function computeDefaultDepartmentPercentages(
    participants: Participant[]
): Record<string, number> {
    if (participants.length === 0) return {};

    const counts = new Map<string, number>();
    for (const p of participants) {
        const dept = normalizeDepartment(p.department);
        counts.set(dept, (counts.get(dept) || 0) + 1);
    }

    const entries = Array.from(counts.entries())
        .sort((a, b) => {
            if (b[1] !== a[1]) return b[1] - a[1];
            return a[0].localeCompare(b[0], 'th');
        })
        .map(([dept, count]) => ({
            key: dept,
            weight: count,
            tieBreakCount: count,
        }));

    return roundSharesTo100(entries);
}

export function computeEqualDepartmentPercentages(departments: string[]): Record<string, number> {
    if (departments.length === 0) return {};
    return roundSharesTo100(departments.map((dept) => ({ key: dept, weight: 1 })));
}

export function normalizeDepartmentPercentages(
    current: Record<string, number>,
    departments: string[]
): Record<string, number> {
    if (departments.length === 0) return {};
    const entries = departments.map((dept) => ({
        key: dept,
        weight: Math.max(0, Number(current[dept]) || 0),
    }));
    return roundSharesTo100(entries);
}

export function normalizeSlaConfig(raw: unknown): SlaConfig {
    if (!raw || typeof raw !== 'object') {
        return { ...DEFAULT_SLA_CONFIG };
    }
    const parsed = raw as Partial<SlaConfig>;
    const validModes: SlaMode[] = [
        'RANDOM',
        'ROUND_ROBIN_DEPT',
        'DEPT_PERCENTAGE',
        'SPECIFIC_DEPT',
        'SPECIFIC_PEOPLE',
    ];
    const mode: SlaMode =
        parsed.mode && validModes.includes(parsed.mode) ? parsed.mode : 'RANDOM';

    const cleanPcts: Record<string, number> = {};
    if (parsed.departmentPercentages && typeof parsed.departmentPercentages === 'object') {
        for (const [k, v] of Object.entries(parsed.departmentPercentages)) {
            if (typeof v === 'number' && Number.isFinite(v)) {
                cleanPcts[k] = Math.max(0, Math.min(100, v));
            }
        }
    }

    return {
        mode,
        selectedParticipantIds: Array.isArray(parsed.selectedParticipantIds)
            ? parsed.selectedParticipantIds.filter((x): x is string => typeof x === 'string')
            : [],
        excludedParticipantIds: Array.isArray(parsed.excludedParticipantIds)
            ? parsed.excludedParticipantIds.filter((x): x is string => typeof x === 'string')
            : [],
        fillRemainingRandomly:
            typeof parsed.fillRemainingRandomly === 'boolean'
                ? parsed.fillRemainingRandomly
                : true,
        departmentPercentages: cleanPcts,
        selectedDepartments: Array.isArray(parsed.selectedDepartments)
            ? parsed.selectedDepartments.filter((x): x is string => typeof x === 'string')
            : [],
        roundRobinVisitedNormal: Array.isArray(parsed.roundRobinVisitedNormal)
            ? parsed.roundRobinVisitedNormal.filter((x): x is string => typeof x === 'string')
            : [],
        roundRobinVisitedSpecial: Array.isArray(parsed.roundRobinVisitedSpecial)
            ? parsed.roundRobinVisitedSpecial.filter((x): x is string => typeof x === 'string')
            : [],
    };
}

export function loadSlaConfig(): SlaConfig {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
        return { ...DEFAULT_SLA_CONFIG };
    }
    try {
        const raw = window.localStorage.getItem(SLA_STORAGE_KEY);
        if (!raw) return { ...DEFAULT_SLA_CONFIG };
        const parsed = JSON.parse(raw) as unknown;
        // Support both legacy plain SlaConfig and versioned { config, version } envelope
        if (
            parsed &&
            typeof parsed === 'object' &&
            'config' in parsed &&
            typeof (parsed as { config?: unknown }).config === 'object'
        ) {
            return normalizeSlaConfig((parsed as { config: unknown }).config);
        }
        return normalizeSlaConfig(parsed);
    } catch {
        return { ...DEFAULT_SLA_CONFIG };
    }
}

export function saveSlaConfig(config: SlaConfig): void {
    if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
        return;
    }
    try {
        window.localStorage.setItem(SLA_STORAGE_KEY, JSON.stringify(config));
    } catch (error) {
        console.error('Failed to persist SLA config:', error);
    }
}

export type DepartmentGroupSummary = {
    department: string;
    totalCount: number;
    excludedCount: number;
    eligibleNormalCount: number;
    eligibleSpecialCount: number;
    normalWonCount: number;
    specialWonCount: number;
    defaultPercentage: number;
    members: Participant[];
};

export function buildDepartmentGroups(
    participants: Participant[],
    drawLogs: DrawLog[],
    specialWinnerIds: Set<string>,
    excludedIds: Set<string> = new Set()
): DepartmentGroupSummary[] {
    const defaults = computeDefaultDepartmentPercentages(participants);

    const normalWinsByDept = new Map<string, number>();
    const specialWinsByDept = new Map<string, number>();
    const participantDeptById = new Map<string, string>();
    for (const p of participants) {
        participantDeptById.set(p.id, normalizeDepartment(p.department));
    }

    for (const log of drawLogs) {
        const dept = normalizeDepartment(
            log.participant_department || participantDeptById.get(log.participant_id)
        );
        if (log.round_type === 'SPECIAL') {
            specialWinsByDept.set(dept, (specialWinsByDept.get(dept) || 0) + 1);
        } else {
            normalWinsByDept.set(dept, (normalWinsByDept.get(dept) || 0) + 1);
        }
    }

    const bucketMap = new Map<string, Participant[]>();
    for (const p of participants) {
        const dept = normalizeDepartment(p.department);
        const list = bucketMap.get(dept);
        if (list) {
            list.push(p);
        } else {
            bucketMap.set(dept, [p]);
        }
    }

    const groups: DepartmentGroupSummary[] = Array.from(bucketMap.entries()).map(
        ([department, members]) => {
            let excludedCount = 0;
            let eligibleNormalCount = 0;
            let eligibleSpecialCount = 0;
            for (const m of members) {
                if (excludedIds.has(m.id)) {
                    excludedCount += 1;
                    continue;
                }
                if (m.status === 'Active') eligibleNormalCount += 1;
                if (!specialWinnerIds.has(m.id)) eligibleSpecialCount += 1;
            }
            return {
                department,
                totalCount: members.length,
                excludedCount,
                eligibleNormalCount,
                eligibleSpecialCount,
                normalWonCount: normalWinsByDept.get(department) || 0,
                specialWonCount: specialWinsByDept.get(department) || 0,
                defaultPercentage: defaults[department] ?? 0,
                members,
            };
        }
    );

    groups.sort((a, b) => {
        if (b.totalCount !== a.totalCount) return b.totalCount - a.totalCount;
        return a.department.localeCompare(b.department, 'th');
    });

    return groups;
}

export type SelectWinnersParams = {
    allParticipants: Participant[];
    eligiblePool: Participant[];
    requestedCount: number;
    roundType: RoundType;
    slaConfig: SlaConfig;
    drawLogs: DrawLog[];
};

export type SelectWinnersResult =
    | {
          ok: true;
          winners: Participant[];
          nextRoundRobinVisited?: string[];
          shouldResetModeToRandom?: boolean;
      }
    | {
          ok: false;
          errorMessage: string;
      };

function pickWeightedItem<T>(items: Array<{ item: T; weight: number }>): T {
    const totalWeight = items.reduce((acc, entry) => acc + Math.max(0, entry.weight), 0);
    if (totalWeight <= 0) {
        return items[Math.floor(Math.random() * items.length)].item;
    }
    let roll = Math.random() * totalWeight;
    for (const entry of items) {
        roll -= Math.max(0, entry.weight);
        if (roll <= 0) {
            return entry.item;
        }
    }
    return items[items.length - 1].item;
}

function buildDeptWinCounts(
    drawLogs: DrawLog[],
    allParticipants: Participant[],
    roundType: RoundType
): Map<string, number> {
    const deptById = new Map<string, string>();
    for (const p of allParticipants) {
        deptById.set(p.id, normalizeDepartment(p.department));
    }
    const counts = new Map<string, number>();
    for (const log of drawLogs) {
        if (log.round_type !== roundType) continue;
        const dept = normalizeDepartment(
            log.participant_department || deptById.get(log.participant_id)
        );
        counts.set(dept, (counts.get(dept) || 0) + 1);
    }
    return counts;
}

/**
 * Selects unique winners strictly from `eligiblePool` according to the active SLA mode.
 * No-duplicate guarantee: every returned winner comes exclusively from `eligiblePool`
 * (which already excludes previous Normal winners for NORMAL rounds and previous Special winners for SPECIAL rounds)
 * and no participant can ever be picked twice.
 */
export function selectWinnersWithSla(params: SelectWinnersParams): SelectWinnersResult {
    const { allParticipants, eligiblePool, requestedCount, roundType, slaConfig, drawLogs } =
        params;

    // Deduplicate eligiblePool defensively by ID AND strictly strip out excluded participants
    const excludedSet = new Set(slaConfig.excludedParticipantIds);
    const seenInputIds = new Set<string>();
    const uniqueEligibleMap = new Map<string, Participant>();
    for (const p of eligiblePool) {
        if (seenInputIds.has(p.id)) continue;
        seenInputIds.add(p.id);
        if (excludedSet.has(p.id)) {
            continue;
        }
        uniqueEligibleMap.set(p.id, p);
    }
    const uniqueEligible = Array.from(uniqueEligibleMap.values());

    if (requestedCount <= 0) {
        return { ok: false, errorMessage: 'กรุณาระบุจำนวนผู้โชคดีอย่างน้อย 1 คน' };
    }
    if (uniqueEligible.length < requestedCount) {
        // Keep message completely neutral — never expose SLA or exclusion details to regular admins
        return {
            ok: false,
            errorMessage:
                roundType === 'SPECIAL'
                    ? 'จำนวนผู้มีสิทธิ์สุ่มรอบพิเศษในรอบนี้ไม่เพียงพอ กรุณาลดจำนวนคนที่จะสุ่ม'
                    : 'จำนวนผู้มีสิทธิ์สุ่มรอบปกติในรอบนี้ไม่เพียงพอ กรุณาลดจำนวนคนที่จะสุ่ม',
        };
    }

    // 1. RANDOM (คืนค่าปกติ — สุ่มแบบมั่วไม่มีแบบแผน)
    if (slaConfig.mode === 'RANDOM') {
        return {
            ok: true,
            winners: pickRandomUnique(uniqueEligible, requestedCount),
        };
    }

    // 2. SPECIFIC_PEOPLE (เลือกเฉพาะคนได้ — ช่องที่ 1)
    // Stealth behavior: if no eligible selected people remain (all have already won),
    // silently fall back to normal random and auto-reset mode to RANDOM with ZERO alerts.
    if (slaConfig.mode === 'SPECIFIC_PEOPLE') {
        const seenSelected = new Set<string>();
        const eligibleSelected: Participant[] = [];
        for (const id of slaConfig.selectedParticipantIds) {
            if (seenSelected.has(id)) continue;
            seenSelected.add(id);
            const found = uniqueEligibleMap.get(id);
            if (found) {
                eligibleSelected.push(found);
            }
        }

        if (eligibleSelected.length === 0) {
            return {
                ok: true,
                winners: pickRandomUnique(uniqueEligible, requestedCount),
                shouldResetModeToRandom: true,
            };
        }

        if (eligibleSelected.length >= requestedCount) {
            const chosen = eligibleSelected.slice(0, requestedCount);
            const remainingSelectedAfterDraw = eligibleSelected.length - chosen.length;
            return {
                ok: true,
                winners: pickRandomUnique(chosen, chosen.length),
                shouldResetModeToRandom: remainingSelectedAfterDraw === 0,
            };
        }

        // Fewer eligible selected people than requestedCount:
        // include all remaining selected people and silently fill the rest randomly,
        // then auto-reset mode back to RANDOM since all selected people will have won.
        const selectedIdSet = new Set(eligibleSelected.map((p) => p.id));
        const remainingPool = uniqueEligible.filter((p) => !selectedIdSet.has(p.id));
        const extraWinners = pickRandomUnique(
            remainingPool,
            requestedCount - eligibleSelected.length
        );
        const combined = [...eligibleSelected, ...extraWinners];
        return {
            ok: true,
            winners: pickRandomUnique(combined, combined.length),
            shouldResetModeToRandom: true,
        };
    }

    // 3. SPECIFIC_DEPT (เลือกเฉพาะเจาะจงแผนก)
    // Stealth behavior: if selected departments are empty or exhausted, silently fill/fallback to RANDOM.
    if (slaConfig.mode === 'SPECIFIC_DEPT') {
        const selectedDeptSet = new Set(slaConfig.selectedDepartments);
        const deptPool = uniqueEligible.filter((p) =>
            selectedDeptSet.has(normalizeDepartment(p.department))
        );

        if (deptPool.length === 0) {
            return {
                ok: true,
                winners: pickRandomUnique(uniqueEligible, requestedCount),
                shouldResetModeToRandom: true,
            };
        }

        if (deptPool.length >= requestedCount) {
            return {
                ok: true,
                winners: pickRandomUnique(deptPool, requestedCount),
                shouldResetModeToRandom: deptPool.length === requestedCount,
            };
        }

        const deptPoolIds = new Set(deptPool.map((p) => p.id));
        const remainingPool = uniqueEligible.filter((p) => !deptPoolIds.has(p.id));
        const extraWinners = pickRandomUnique(remainingPool, requestedCount - deptPool.length);
        const combined = [...deptPool, ...extraWinners];
        return {
            ok: true,
            winners: pickRandomUnique(combined, combined.length),
            shouldResetModeToRandom: true,
        };
    }

    // Group eligible participants by department for ROUND_ROBIN_DEPT & DEPT_PERCENTAGE
    const deptBuckets = new Map<string, Participant[]>();
    for (const p of uniqueEligible) {
        const dept = normalizeDepartment(p.department);
        const list = deptBuckets.get(dept);
        if (list) {
            list.push(p);
        } else {
            deptBuckets.set(dept, [p]);
        }
    }

    const wonByDept = buildDeptWinCounts(drawLogs, allParticipants, roundType);

    // 4. ROUND_ROBIN_DEPT (วนจนครบทุกแผนก)
    if (slaConfig.mode === 'ROUND_ROBIN_DEPT') {
        const visited = new Set<string>(
            roundType === 'SPECIAL'
                ? slaConfig.roundRobinVisitedSpecial
                : slaConfig.roundRobinVisitedNormal
        );
        const winners: Participant[] = [];

        for (let step = 0; step < requestedCount; step++) {
            const availDepts = Array.from(deptBuckets.entries())
                .filter(([, list]) => list.length > 0)
                .map(([dept]) => dept);
            if (availDepts.length === 0) break;

            let unvisitedDepts = availDepts.filter((dept) => !visited.has(dept));
            if (unvisitedDepts.length === 0) {
                visited.clear();
                unvisitedDepts = availDepts;
            }

            // Among unvisited departments, prefer those with the lowest cumulative wins (ties broken randomly)
            let minWins = Infinity;
            for (const dept of unvisitedDepts) {
                const count = wonByDept.get(dept) || 0;
                if (count < minWins) minWins = count;
            }
            const candidateDepts = unvisitedDepts.filter(
                (dept) => (wonByDept.get(dept) || 0) === minWins
            );
            const chosenDept =
                candidateDepts[Math.floor(Math.random() * candidateDepts.length)];

            const bucket = deptBuckets.get(chosenDept)!;
            const pickIdx = Math.floor(Math.random() * bucket.length);
            const [picked] = bucket.splice(pickIdx, 1);

            winners.push(picked);
            visited.add(chosenDept);
            wonByDept.set(chosenDept, (wonByDept.get(chosenDept) || 0) + 1);
        }

        return {
            ok: true,
            winners: pickRandomUnique(winners, winners.length),
            nextRoundRobinVisited: Array.from(visited),
        };
    }

    // 5. DEPT_PERCENTAGE (เลือกตาม % ที่กำหนดจากฐานรายชื่อเต็มของทั้งแผนก + เก็บสถิติเฉลี่ยแบบไม่บิดเบือน %)
    // Key invariants:
    // - Each department's configured % represents the WHOLE department's fixed share of all prizes
    //   (based on the full roster, NEVER scaled down by how many members remain in that department).
    // - Zero-sum cumulative residual balancing:
    //     residual(d) = availWonSoFar * targetShare(d) - actualWins(d)
    //   On Pick 1 (availWonSoFar = 0), residual(d) === 0 for every department, so Pick 1 probability
    //   equals the exact configured % (e.g. 1% is literally 1.00%, never distorted).
    //   Over multiple picks/rounds, lagging departments smoothly catch up and leading ones ease off.
    const defaultPcts = computeDefaultDepartmentPercentages(allParticipants);
    const getDeptWeight = (dept: string): number => {
        const configured = slaConfig.departmentPercentages[dept];
        if (typeof configured === 'number' && Number.isFinite(configured)) {
            return Math.max(0, configured);
        }
        return Math.max(0, defaultPcts[dept] ?? 0);
    };

    const winners: Participant[] = [];
    let exhaustedPositiveDepts = false;

    for (let step = 0; step < requestedCount; step++) {
        const availPositiveDepts = Array.from(deptBuckets.entries())
            .filter(([dept, list]) => list.length > 0 && getDeptWeight(dept) > 0)
            .map(([dept]) => dept);

        if (availPositiveDepts.length === 0) {
            // Silently fall back to remaining eligible participants from any department without alerting
            exhaustedPositiveDepts = true;
            const remainingOthers = Array.from(deptBuckets.values()).flat();
            const needed = requestedCount - winners.length;
            const extra = pickRandomUnique(remainingOthers, needed);
            winners.push(...extra);
            break;
        }

        const sumWeight = availPositiveDepts.reduce((acc, d) => acc + getDeptWeight(d), 0);
        // Count cumulative wins strictly among currently-available positive departments
        // so exhausted departments never skew remaining departments' expected counts
        const availWonSoFar = availPositiveDepts.reduce(
            (acc, d) => acc + (wonByDept.get(d) || 0),
            0
        );

        const BALANCE_STRENGTH = 0.6;
        const weightedEntries = availPositiveDepts.map((dept) => {
            const targetShare = getDeptWeight(dept) / sumWeight;
            const expectedSoFar = availWonSoFar * targetShare;
            const actualWins = wonByDept.get(dept) || 0;
            const residual = expectedSoFar - actualWins;

            // Additive zero-sum residual keeps exact configured % unbiased at start
            // and tightly converges cumulative wins to the exact configured % across rounds
            const effectiveWeight = Math.max(
                targetShare + BALANCE_STRENGTH * residual,
                targetShare * 0.05
            );

            return { item: dept, weight: effectiveWeight };
        });

        const chosenDept = pickWeightedItem(weightedEntries);
        const bucket = deptBuckets.get(chosenDept)!;
        const pickIdx = Math.floor(Math.random() * bucket.length);
        const [picked] = bucket.splice(pickIdx, 1);

        winners.push(picked);
        wonByDept.set(chosenDept, (wonByDept.get(chosenDept) || 0) + 1);
    }

    return {
        ok: true,
        winners: pickRandomUnique(winners, winners.length),
        shouldResetModeToRandom: exhaustedPositiveDepts || undefined,
    };
}
