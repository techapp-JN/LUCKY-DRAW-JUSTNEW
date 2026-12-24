import { supabase, isSupabaseConfigured } from './supabase';
import { isSystemConfigPrizeRow } from './remoteConfigService';

export type DrawMode = 'COUNT' | 'PRIZE';
export type RoundType = 'NORMAL' | 'SPECIAL';

export type Participant = {
    id: string;
    name: string;
    department?: string;
    category?: string;
    status: 'Active' | 'Winner';
};

export type ParticipantImportRow = {
    id: string;
    name: string;
    department?: string;
    category?: string;
};

export type Prize = {
    id: string;
    name: string;
    description: string;
    total_amount: number;
    drawn_amount: number;
    draw_order: number;
    status: 'Ready' | 'Completed';
};

export type DrawLog = {
    id: string;
    prize_id: string | null;
    participant_id: string;
    participant_name: string;
    participant_department?: string;
    prize_name?: string | null;
    round_number: number;
    round_type: RoundType;
    draw_mode: DrawMode;
    drawn_at: string;
};

export type RecordDrawRoundInput = {
    winners: Participant[];
    roundType: RoundType;
    drawMode: DrawMode;
    prizeId?: string | null;
    prizeName?: string | null;
};

export type RecordDrawRoundResult = {
    roundNumber: number;
    logs: DrawLog[];
};

const STORAGE_KEYS = {
    PARTICIPANTS: 'luckydraw_participants_v2',
    PRIZES: 'luckydraw_prizes_v2',
    DRAW_LOGS: 'luckydraw_draw_logs_v2',
} as const;

const OPERATOR_META_PREFIX = 'LDMETA:';

type EncodedRoundMeta = {
    r: number;
    t: RoundType;
    m: DrawMode;
    p?: string | null;
    n?: string;
    d?: string;
};

function encodeOperatorMeta(meta: EncodedRoundMeta): string {
    return `${OPERATOR_META_PREFIX}${JSON.stringify(meta)}`;
}

function decodeOperatorMeta(operatorValue?: string | null): Partial<EncodedRoundMeta> | null {
    if (!operatorValue || !operatorValue.startsWith(OPERATOR_META_PREFIX)) {
        return null;
    }
    try {
        const parsed = JSON.parse(operatorValue.slice(OPERATOR_META_PREFIX.length)) as Partial<EncodedRoundMeta>;
        if (parsed && typeof parsed === 'object') {
            return parsed;
        }
        return null;
    } catch {
        return null;
    }
}

const DEFAULT_MOCK_PARTICIPANTS: Participant[] = [
    { id: '001', name: 'สมชาย ใจดี', department: 'IT', status: 'Active' },
    { id: '002', name: 'สมหญิง รักดี', department: 'HR', status: 'Active' },
    { id: '003', name: 'วิชัย ทองดี', department: 'Finance', status: 'Active' },
    { id: '004', name: 'สุภาวดี สีสด', department: 'Marketing', status: 'Active' },
    { id: '005', name: 'กิตติพงษ์ มั่นคง', department: 'Sales', status: 'Active' },
    { id: '006', name: 'ประเสริฐ เลิศสกุล', department: 'Admin', status: 'Active' },
    { id: '007', name: 'อนงค์ วงศ์ษา', department: 'IT', status: 'Active' },
    { id: '008', name: 'ณัฐพล เจริญสุข', department: 'Engineering', status: 'Active' },
    { id: '009', name: 'พิมพ์ชนก แสงจันทร์', department: 'Design', status: 'Active' },
    { id: '010', name: 'ธนากร ศรีสุวรรณ', department: 'Operations', status: 'Active' },
    { id: '011', name: 'กัญญารัตน์ บุญมี', department: 'Accounting', status: 'Active' },
    { id: '012', name: 'ธีรภัทร พงศ์ไพบูลย์', department: 'Sales', status: 'Active' },
    { id: '013', name: 'วราภรณ์ สุขสวัสดิ์', department: 'HR', status: 'Active' },
    { id: '014', name: 'อนุชา กิตติชัย', department: 'Logistics', status: 'Active' },
    { id: '015', name: 'ปิยะธิดา วัฒนากูล', department: 'Marketing', status: 'Active' },
];

const DEFAULT_MOCK_PRIZES: Prize[] = [
    { id: 'p1', name: 'รางวัลที่ 1: MacBook Pro', description: 'M4 Chip, 16GB RAM', total_amount: 1, drawn_amount: 0, draw_order: 1, status: 'Ready' },
    { id: 'p2', name: 'รางวัลที่ 2: iPad Pro', description: '11 inch, 256GB', total_amount: 3, drawn_amount: 0, draw_order: 2, status: 'Ready' },
    { id: 'p3', name: 'รางวัลที่ 3: AirPods Pro', description: 'USB-C', total_amount: 5, drawn_amount: 0, draw_order: 3, status: 'Ready' },
];

// Fallback in-memory stores for SSR
let memoryParticipants: Participant[] = DEFAULT_MOCK_PARTICIPANTS.map((p) => ({ ...p }));
let memoryPrizes: Prize[] = DEFAULT_MOCK_PRIZES.map((p) => ({ ...p }));
let memoryDrawLogs: DrawLog[] = [];

function canUseLocalStorage(): boolean {
    return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

function readLocal<T>(key: string, fallback: T): T {
    if (!canUseLocalStorage()) return fallback;
    try {
        const raw = window.localStorage.getItem(key);
        if (!raw) return fallback;
        return JSON.parse(raw) as T;
    } catch {
        return fallback;
    }
}

function writeLocal<T>(key: string, value: T): void {
    if (!canUseLocalStorage()) return;
    try {
        window.localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
        console.error(`Failed to write localStorage key ${key}:`, error);
    }
}

function loadMockParticipants(): Participant[] {
    if (!canUseLocalStorage()) return memoryParticipants.map((p) => ({ ...p }));
    const raw = window.localStorage.getItem(STORAGE_KEYS.PARTICIPANTS);
    if (raw === null) {
        const seeded = DEFAULT_MOCK_PARTICIPANTS.map((p) => ({ ...p }));
        writeLocal(STORAGE_KEYS.PARTICIPANTS, seeded);
        return seeded;
    }
    return readLocal<Participant[]>(STORAGE_KEYS.PARTICIPANTS, []);
}

function saveMockParticipants(data: Participant[]): void {
    memoryParticipants = data.map((p) => ({ ...p }));
    writeLocal(STORAGE_KEYS.PARTICIPANTS, memoryParticipants);
}

function loadMockPrizes(): Prize[] {
    if (!canUseLocalStorage()) return memoryPrizes.map((p) => ({ ...p }));
    const raw = window.localStorage.getItem(STORAGE_KEYS.PRIZES);
    if (raw === null) {
        const seeded = DEFAULT_MOCK_PRIZES.map((p) => ({ ...p }));
        writeLocal(STORAGE_KEYS.PRIZES, seeded);
        return seeded;
    }
    return readLocal<Prize[]>(STORAGE_KEYS.PRIZES, []);
}

function saveMockPrizes(data: Prize[]): void {
    memoryPrizes = data.map((p) => ({ ...p }));
    writeLocal(STORAGE_KEYS.PRIZES, memoryPrizes);
}

function loadMockDrawLogs(): DrawLog[] {
    if (!canUseLocalStorage()) return memoryDrawLogs.map((l) => ({ ...l }));
    return readLocal<DrawLog[]>(STORAGE_KEYS.DRAW_LOGS, []);
}

function saveMockDrawLogs(data: DrawLog[]): void {
    memoryDrawLogs = data.map((l) => ({ ...l }));
    writeLocal(STORAGE_KEYS.DRAW_LOGS, memoryDrawLogs);
}

function generateId(prefix = 'id'): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Bucket timestamps to 1-second resolution so legacy rows drawn together in the same batch
 * automatically receive the exact same round number.
 */
function getBatchTimeKey(iso: string): string {
    const ms = new Date(iso).getTime();
    if (!Number.isFinite(ms)) return iso;
    return String(Math.floor(ms / 1000));
}

type RawSupabaseDrawLog = {
    id: string;
    prize_id: string | null;
    participant_id: string;
    operator?: string | null;
    participant_name?: string | null;
    participant_department?: string | null;
    prize_name?: string | null;
    round_number?: number | null;
    round_type?: string | null;
    draw_mode?: string | null;
    drawn_at: string;
};

export const dataService = {
    isSupabaseConfigured,

    getParticipants: async (): Promise<Participant[]> => {
        if (isSupabaseConfigured) {
            const { data, error } = await supabase
                .from('participants')
                .select('*')
                .order('id', { ascending: true });
            if (error) {
                console.error('Supabase getParticipants error:', error);
                throw new Error(error.message);
            }
            return (data as Participant[]) || [];
        }
        return loadMockParticipants();
    },

    getPrizes: async (): Promise<Prize[]> => {
        if (isSupabaseConfigured) {
            const { data, error } = await supabase
                .from('prizes')
                .select('*')
                .gte('draw_order', 0)
                .order('draw_order', { ascending: true });
            if (error) {
                console.error('Supabase getPrizes error:', error);
                throw new Error(error.message);
            }
            return ((data as Prize[]) || []).filter((row) => !isSystemConfigPrizeRow(row));
        }
        return loadMockPrizes().sort((a, b) => a.draw_order - b.draw_order);
    },

    getDrawLogs: async (): Promise<DrawLog[]> => {
        if (isSupabaseConfigured) {
            const [{ data: logsData, error }, participants, prizes] = await Promise.all([
                supabase.from('draw_logs').select('*').order('drawn_at', { ascending: true }),
                dataService.getParticipants(),
                dataService.getPrizes(),
            ]);

            if (error) {
                console.error('Supabase getDrawLogs error:', error);
                throw new Error(error.message);
            }

            const participantMap = new Map(participants.map((p) => [p.id, p]));
            const prizeMap = new Map(prizes.map((p) => [p.id, p]));

            // Group any legacy rows (without explicit round_number or operator LDMETA)
            // by their draw batch timestamp so all winners drawn together share the exact same round number!
            const legacyNormalBatchMap = new Map<string, number>();
            const legacySpecialBatchMap = new Map<string, number>();
            let legacyNormalCounter = 0;
            let legacySpecialCounter = 0;

            const normalizedChronological: DrawLog[] = ((logsData as RawSupabaseDrawLog[]) || []).map((row) => {
                const participant = participantMap.get(row.participant_id);
                const prize = row.prize_id ? prizeMap.get(row.prize_id) : undefined;
                const opMeta = decodeOperatorMeta(row.operator);

                const resolvedRoundType: RoundType =
                    row.round_type === 'SPECIAL' || opMeta?.t === 'SPECIAL' ? 'SPECIAL' : 'NORMAL';

                const resolvedDrawMode: DrawMode =
                    row.draw_mode === 'PRIZE' || opMeta?.m === 'PRIZE'
                        ? 'PRIZE'
                        : row.draw_mode === 'COUNT' || opMeta?.m === 'COUNT'
                        ? 'COUNT'
                        : row.prize_id
                        ? 'PRIZE'
                        : 'COUNT';

                let resolvedRoundNumber: number;
                if (typeof row.round_number === 'number' && row.round_number >= 1) {
                    resolvedRoundNumber = row.round_number;
                    if (resolvedRoundType === 'SPECIAL') {
                        legacySpecialCounter = Math.max(legacySpecialCounter, resolvedRoundNumber);
                    } else {
                        legacyNormalCounter = Math.max(legacyNormalCounter, resolvedRoundNumber);
                    }
                } else if (typeof opMeta?.r === 'number' && opMeta.r >= 1) {
                    resolvedRoundNumber = opMeta.r;
                    if (resolvedRoundType === 'SPECIAL') {
                        legacySpecialCounter = Math.max(legacySpecialCounter, resolvedRoundNumber);
                    } else {
                        legacyNormalCounter = Math.max(legacyNormalCounter, resolvedRoundNumber);
                    }
                } else {
                    const batchKey = `${resolvedRoundType}:${getBatchTimeKey(row.drawn_at)}:${row.prize_id || ''}`;
                    if (resolvedRoundType === 'SPECIAL') {
                        const existing = legacySpecialBatchMap.get(batchKey);
                        if (existing !== undefined) {
                            resolvedRoundNumber = existing;
                        } else {
                            legacySpecialCounter += 1;
                            legacySpecialBatchMap.set(batchKey, legacySpecialCounter);
                            resolvedRoundNumber = legacySpecialCounter;
                        }
                    } else {
                        const existing = legacyNormalBatchMap.get(batchKey);
                        if (existing !== undefined) {
                            resolvedRoundNumber = existing;
                        } else {
                            legacyNormalCounter += 1;
                            legacyNormalBatchMap.set(batchKey, legacyNormalCounter);
                            resolvedRoundNumber = legacyNormalCounter;
                        }
                    }
                }

                return {
                    id: row.id,
                    prize_id: row.prize_id ?? null,
                    participant_id: row.participant_id,
                    participant_name:
                        row.participant_name || opMeta?.n || participant?.name || row.participant_id,
                    participant_department:
                        row.participant_department || opMeta?.d || participant?.department || '',
                    prize_name: row.prize_name ?? opMeta?.p ?? prize?.name ?? null,
                    round_number: resolvedRoundNumber,
                    round_type: resolvedRoundType,
                    draw_mode: resolvedDrawMode,
                    drawn_at: row.drawn_at,
                };
            });

            // Return newest first for display consistency
            return normalizedChronological.reverse();
        }

        const logs = loadMockDrawLogs();
        return logs.sort((a, b) => new Date(b.drawn_at).getTime() - new Date(a.drawn_at).getTime());
    },

    getNextRoundNumbers: async (): Promise<{ nextNormalRound: number; nextSpecialRound: number }> => {
        const logs = await dataService.getDrawLogs();
        let maxNormal = 0;
        let maxSpecial = 0;
        for (const log of logs) {
            if (log.round_type === 'SPECIAL') {
                if (log.round_number > maxSpecial) maxSpecial = log.round_number;
            } else {
                if (log.round_number > maxNormal) maxNormal = log.round_number;
            }
        }
        return {
            nextNormalRound: maxNormal + 1,
            nextSpecialRound: maxSpecial + 1,
        };
    },

    recordDrawRound: async (input: RecordDrawRoundInput): Promise<RecordDrawRoundResult> => {
        const { winners, roundType, drawMode, prizeId = null, prizeName = null } = input;
        if (winners.length === 0) {
            return { roundNumber: 0, logs: [] };
        }

        const { nextNormalRound, nextSpecialRound } = await dataService.getNextRoundNumbers();
        const roundNumber = roundType === 'SPECIAL' ? nextSpecialRound : nextNormalRound;
        const drawnAt = new Date().toISOString();

        const newLogs: DrawLog[] = winners.map((winner) => ({
            id: generateId('log'),
            prize_id: prizeId,
            participant_id: winner.id,
            participant_name: winner.name,
            participant_department: winner.department || '',
            prize_name: prizeName,
            round_number: roundNumber,
            round_type: roundType,
            draw_mode: drawMode,
            drawn_at: drawnAt,
        }));

        if (isSupabaseConfigured) {
            // Only mark participants as Winner on Normal rounds so Special rounds don't reduce normal eligibility
            if (roundType === 'NORMAL') {
                const winnerIds = winners.map((w) => w.id);
                const { error: partErr } = await supabase
                    .from('participants')
                    .update({ status: 'Winner' })
                    .in('id', winnerIds);
                if (partErr) {
                    throw new Error(`บันทึกสถานะผู้โชคดีไม่สำเร็จ: ${partErr.message}`);
                }
            }

            if (drawMode === 'PRIZE' && prizeId) {
                const { data: prizeData, error: prizeFetchErr } = await supabase
                    .from('prizes')
                    .select('drawn_amount, total_amount')
                    .eq('id', prizeId)
                    .single();
                if (prizeFetchErr) {
                    throw new Error(`อ่านข้อมูลรางวัลไม่สำเร็จ: ${prizeFetchErr.message}`);
                }
                if (prizeData) {
                    const newDrawnAmount = prizeData.drawn_amount + winners.length;
                    const newStatus = newDrawnAmount >= prizeData.total_amount ? 'Completed' : 'Ready';
                    const { error: prizeUpdErr } = await supabase
                        .from('prizes')
                        .update({ drawn_amount: newDrawnAmount, status: newStatus })
                        .eq('id', prizeId);
                    if (prizeUpdErr) {
                        throw new Error(`อัปเดตจำนวนรางวัลไม่สำเร็จ: ${prizeUpdErr.message}`);
                    }
                }
            }

            // Always encode round metadata into `operator` (which exists on all versions of draw_logs)
            // so round_number and SPECIAL status persist accurately even if 000001_add_round_columns.sql wasn't applied!
            const fullRows = newLogs.map((l) => ({
                prize_id: l.prize_id,
                participant_id: l.participant_id,
                operator: encodeOperatorMeta({
                    r: l.round_number,
                    t: l.round_type,
                    m: l.draw_mode,
                    p: l.prize_name,
                    n: l.participant_name,
                    d: l.participant_department || '',
                }),
                participant_name: l.participant_name,
                participant_department: l.participant_department || '',
                prize_name: l.prize_name,
                round_number: l.round_number,
                round_type: l.round_type,
                draw_mode: l.draw_mode,
                drawn_at: l.drawn_at,
            }));

            const { error: logErr } = await supabase.from('draw_logs').insert(fullRows);
            if (logErr) {
                // Fallback for original 000000_init.sql schema: still saves full round & SPECIAL info in `operator`!
                console.warn('Extended draw_logs insert failed, saving round metadata via operator column:', logErr.message);
                const compatRows = newLogs.map((l) => ({
                    prize_id: l.prize_id,
                    participant_id: l.participant_id,
                    operator: encodeOperatorMeta({
                        r: l.round_number,
                        t: l.round_type,
                        m: l.draw_mode,
                        p: l.prize_name,
                        n: l.participant_name,
                        d: l.participant_department || '',
                    }),
                    drawn_at: l.drawn_at,
                }));
                const { error: compatErr } = await supabase.from('draw_logs').insert(compatRows);
                if (compatErr) {
                    throw new Error(`บันทึกประวัติการสุ่มไม่สำเร็จ: ${compatErr.message}`);
                }
            }

            return { roundNumber, logs: newLogs };
        }

        // LocalStorage-backed Mock Mode
        const participants = loadMockParticipants();
        if (roundType === 'NORMAL') {
            const winnerIdSet = new Set(winners.map((w) => w.id));
            for (const p of participants) {
                if (winnerIdSet.has(p.id)) {
                    p.status = 'Winner';
                }
            }
            saveMockParticipants(participants);
        }

        if (drawMode === 'PRIZE' && prizeId) {
            const prizes = loadMockPrizes();
            const targetPrize = prizes.find((pr) => pr.id === prizeId);
            if (targetPrize) {
                targetPrize.drawn_amount += winners.length;
                targetPrize.status = targetPrize.drawn_amount >= targetPrize.total_amount ? 'Completed' : 'Ready';
                saveMockPrizes(prizes);
            }
        }

        const existingLogs = loadMockDrawLogs();
        saveMockDrawLogs([...newLogs, ...existingLogs]);

        return { roundNumber, logs: newLogs };
    },

    importParticipants: async (csvData: ParticipantImportRow[]): Promise<number> => {
        const uniqueMap = new Map<string, Participant>();
        for (const row of csvData) {
            const cleanId = String(row.id).trim();
            const cleanName = String(row.name).trim();
            if (!cleanId || !cleanName) continue;
            uniqueMap.set(cleanId, {
                id: cleanId,
                name: cleanName,
                department: row.department ? String(row.department).trim() : '',
                category: row.category ? String(row.category).trim() : '',
                status: 'Active',
            });
        }

        const cleaned = Array.from(uniqueMap.values());
        if (cleaned.length === 0) return 0;

        if (isSupabaseConfigured) {
            const { error } = await supabase.from('participants').upsert(cleaned, { onConflict: 'id' });
            if (error) {
                console.error('Supabase Error importing participants:', error);
                throw new Error(error.message);
            }
            return cleaned.length;
        }

        saveMockParticipants(cleaned);
        return cleaned.length;
    },

    resetDraw: async (): Promise<void> => {
        if (isSupabaseConfigured) {
            const { error: logErr } = await supabase.from('draw_logs').delete().not('id', 'is', null);
            if (logErr) throw new Error(`ลบประวัติการสุ่มไม่สำเร็จ: ${logErr.message}`);

            const { error: partErr } = await supabase
                .from('participants')
                .update({ status: 'Active' })
                .not('id', 'is', null);
            if (partErr) throw new Error(`รีเซ็ตสถานะผู้เข้าร่วมไม่สำเร็จ: ${partErr.message}`);

            const { error: prizeErr } = await supabase
                .from('prizes')
                .update({ drawn_amount: 0, status: 'Ready' })
                .gte('draw_order', 0);
            if (prizeErr) throw new Error(`รีเซ็ตสถานะรางวัลไม่สำเร็จ: ${prizeErr.message}`);
            return;
        }

        const participants = loadMockParticipants().map((p) => ({ ...p, status: 'Active' as const }));
        const prizes = loadMockPrizes().map((p) => ({ ...p, drawn_amount: 0, status: 'Ready' as const }));
        saveMockParticipants(participants);
        saveMockPrizes(prizes);
        saveMockDrawLogs([]);
    },

    clearAllParticipants: async (): Promise<void> => {
        if (isSupabaseConfigured) {
            const { error: logErr } = await supabase.from('draw_logs').delete().not('id', 'is', null);
            if (logErr) throw new Error(`ลบประวัติการสุ่มไม่สำเร็จ: ${logErr.message}`);

            const { error: partErr } = await supabase.from('participants').delete().not('id', 'is', null);
            if (partErr) throw new Error(`ลบรายชื่อผู้เข้าร่วมไม่สำเร็จ: ${partErr.message}`);
            return;
        }

        saveMockParticipants([]);
        saveMockDrawLogs([]);
    },

    addPrize: async (prize: Omit<Prize, 'id' | 'drawn_amount' | 'status' | 'draw_order'>): Promise<void> => {
        const safeAmount = Math.max(1, Number(prize.total_amount) || 1);
        const existingPrizes = await dataService.getPrizes();
        const nextOrder = existingPrizes.reduce((max, p) => Math.max(max, p.draw_order || 0), 0) + 1;

        if (isSupabaseConfigured) {
            const { error } = await supabase.from('prizes').insert([
                {
                    name: prize.name.trim(),
                    description: (prize.description || '').trim(),
                    total_amount: safeAmount,
                    drawn_amount: 0,
                    status: 'Ready',
                    draw_order: nextOrder,
                },
            ]);
            if (error) {
                console.error('Supabase Error adding prize:', error);
                throw new Error(error.message);
            }
            return;
        }

        existingPrizes.push({
            id: generateId('prize'),
            name: prize.name.trim(),
            description: (prize.description || '').trim(),
            total_amount: safeAmount,
            drawn_amount: 0,
            status: 'Ready',
            draw_order: nextOrder,
        });
        saveMockPrizes(existingPrizes);
    },

    updatePrizeAmount: async (id: string, newTotal: number): Promise<void> => {
        const safeTotal = Math.max(1, Number(newTotal) || 1);

        if (isSupabaseConfigured) {
            const { data, error: selectErr } = await supabase
                .from('prizes')
                .select('drawn_amount')
                .eq('id', id)
                .single();
            if (selectErr) {
                throw new Error(selectErr.message);
            }
            if (data) {
                const newStatus = data.drawn_amount >= safeTotal ? 'Completed' : 'Ready';
                const { error: upErr } = await supabase
                    .from('prizes')
                    .update({ total_amount: safeTotal, status: newStatus })
                    .eq('id', id);
                if (upErr) throw new Error(upErr.message);
            }
            return;
        }

        const prizes = loadMockPrizes();
        const target = prizes.find((x) => x.id === id);
        if (target) {
            target.total_amount = safeTotal;
            target.status = target.drawn_amount >= target.total_amount ? 'Completed' : 'Ready';
            saveMockPrizes(prizes);
        }
    },

    deletePrize: async (id: string): Promise<void> => {
        if (isSupabaseConfigured) {
            const { error } = await supabase.from('prizes').delete().eq('id', id);
            if (error) throw new Error(error.message);
            return;
        }

        const prizes = loadMockPrizes().filter((x) => x.id !== id);
        saveMockPrizes(prizes);
    },

    clearAllPrizes: async (): Promise<void> => {
        if (isSupabaseConfigured) {
            const { error } = await supabase.from('prizes').delete().gte('draw_order', 0);
            if (error) throw new Error(error.message);
            return;
        }

        saveMockPrizes([]);
    },
};
