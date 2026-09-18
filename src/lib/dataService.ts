import { supabase } from './supabase';

export type Participant = {
    id: string;
    name: string;
    department?: string;
    category?: string;
    status: 'Active' | 'Winner';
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
    prize_id: string;
    participant_id: string;
    prize?: Prize;
    participant?: Participant;
    drawn_at: string;
};

// In-memory fallback if Supabase is not configured
let mockParticipants: Participant[] = [
    { id: '1', name: 'สมชาย ใจดี', department: 'IT', status: 'Active' },
    { id: '2', name: 'สมหญิง รักดี', department: 'HR', status: 'Active' },
    { id: '3', name: 'วิชัย ทองดี', department: 'Finance', status: 'Active' },
    { id: '4', name: 'สุภาวดี สีสด', department: 'Marketing', status: 'Active' },
    { id: '5', name: 'กิตติพงษ์ มั่นคง', department: 'Sales', status: 'Active' },
    { id: '6', name: 'ประเสริฐ เลิศสกุล', department: 'Admin', status: 'Active' },
    { id: '7', name: 'อนงค์ วงศ์ษา', department: 'IT', status: 'Active' },
];

let mockPrizes: Prize[] = [
    { id: 'p1', name: 'รางวัลที่ 1: MacBook Pro', description: 'M2 Chip, 16GB RAM', total_amount: 1, drawn_amount: 0, draw_order: 1, status: 'Ready' },
    { id: 'p2', name: 'รางวัลที่ 2: iPad Pro', description: '11 inch, 256GB', total_amount: 3, drawn_amount: 0, draw_order: 2, status: 'Ready' },
];

let mockDrawLogs: DrawLog[] = [];

const isSupabaseConfigured = process.env.NEXT_PUBLIC_LUCKYDRAW_SUPABASE_URL && process.env.NEXT_PUBLIC_LUCKYDRAW_SUPABASE_URL !== 'https://mock.supabase.co';

export const dataService = {
    getParticipants: async (): Promise<Participant[]> => {
        if (isSupabaseConfigured) {
            const { data } = await supabase.from('participants').select('*');
            return data || [];
        }
        return [...mockParticipants];
    },

    getPrizes: async (): Promise<Prize[]> => {
        if (isSupabaseConfigured) {
            const { data } = await supabase.from('prizes').select('*').order('draw_order');
            return data || [];
        }
        return [...mockPrizes];
    },

    getActiveParticipants: async (): Promise<Participant[]> => {
        if (isSupabaseConfigured) {
            const { data } = await supabase.from('participants').select('*').eq('status', 'Active');
            return data || [];
        }
        return mockParticipants.filter(p => p.status === 'Active');
    },

    recordWinner: async (participantId: string, prizeId: string): Promise<void> => {
        if (isSupabaseConfigured) {
            await supabase.from('participants').update({ status: 'Winner' }).eq('id', participantId);

            const { data: prizeData } = await supabase.from('prizes').select('drawn_amount, total_amount').eq('id', prizeId).single();
            if (prizeData) {
                const newDrawnAmount = prizeData.drawn_amount + 1;
                const newStatus = newDrawnAmount >= prizeData.total_amount ? 'Completed' : 'Ready';
                await supabase.from('prizes').update({ drawn_amount: newDrawnAmount, status: newStatus }).eq('id', prizeId);
            }

            await supabase.from('draw_logs').insert([{ prize_id: prizeId, participant_id: participantId }]);
        } else {
            const p = mockParticipants.find(p => p.id === participantId);
            if (p) p.status = 'Winner';

            const pr = mockPrizes.find(p => p.id === prizeId);
            if (pr) {
                pr.drawn_amount += 1;
                if (pr.drawn_amount >= pr.total_amount) pr.status = 'Completed';
            }

            mockDrawLogs.push({
                id: Math.random().toString(),
                prize_id: prizeId,
                participant_id: participantId,
                drawn_at: new Date().toISOString()
            });
        }
    },

    importParticipants: async (csvData: any[]) => {
        if (isSupabaseConfigured) {
            // clear existing or upsert
            const { error } = await supabase.from('participants').upsert(csvData);
            if (error) {
                console.error("Supabase Error importing participants:", error);
                alert("❌ เกิดข้อผิดพลาดตอนบันทึกรายชื่อลงฐานข้อมูล: " + error.message);
            }
        } else {
            mockParticipants = csvData.map(c => ({
                id: c.id,
                name: c.name,
                department: c.department || '',
                status: 'Active'
            }));
        }
    },

    resetDraw: async () => {
        if (isSupabaseConfigured) {
            await supabase.from('participants').update({ status: 'Active' }).neq('id', 'mock');
            await supabase.from('prizes').update({ drawn_amount: 0, status: 'Ready' }).neq('id', 'mock');
            await supabase.from('draw_logs').delete().neq('id', 'mock');
        } else {
            mockParticipants.forEach(p => p.status = 'Active');
            mockPrizes.forEach(p => { p.drawn_amount = 0; p.status = 'Ready'; });
            mockDrawLogs = [];
        }
    },

    clearAllParticipants: async () => {
        if (isSupabaseConfigured) {
            await supabase.from('participants').delete().neq('id', 'mock');
            await supabase.from('draw_logs').delete().neq('id', 'mock'); // Also clear draw logs as participants are gone
        } else {
            mockParticipants = [];
            mockDrawLogs = [];
        }
    },

    // Prize Management
    addPrize: async (prize: Omit<Prize, 'id' | 'drawn_amount' | 'status' | 'draw_order'>) => {
        if (isSupabaseConfigured) {
            alert("DB Configured. Executing Supabase Insert...");
            const { error } = await supabase.from('prizes').insert([{
                name: prize.name,
                description: prize.description || '',
                total_amount: prize.total_amount,
                drawn_amount: 0,
                status: 'Ready',
                draw_order: 99
            }]);
            if (error) {
                console.error("Supabase Error adding prize:", error);
                alert("Failed to add prize! Error: " + error.message);
            }
        } else {
            mockPrizes.push({
                id: Math.random().toString(36).substring(7),
                ...prize,
                drawn_amount: 0,
                status: 'Ready',
                draw_order: mockPrizes.length + 1
            });
        }
    },

    updatePrizeAmount: async (id: string, newTotal: number) => {
        if (isSupabaseConfigured) {
            const { data, error: selectErr } = await supabase.from('prizes').select('drawn_amount').eq('id', id).single();
            if (selectErr) {
                console.error("Select error:", selectErr);
                return;
            }
            if (data) {
                const newStatus = (data.drawn_amount >= newTotal && newTotal > 0) ? 'Completed' : 'Ready';
                const { error: upErr } = await supabase.from('prizes').update({ total_amount: newTotal, status: newStatus }).eq('id', id);
                if (upErr) alert("Error updating: " + upErr.message);
            }
        } else {
            const p = mockPrizes.find(x => x.id === id);
            if (p) {
                p.total_amount = newTotal;
                p.status = (p.drawn_amount >= p.total_amount && p.total_amount > 0) ? 'Completed' : 'Ready';
            }
        }
    },

    deletePrize: async (id: string) => {
        if (isSupabaseConfigured) {
            await supabase.from('prizes').delete().eq('id', id);
        } else {
            mockPrizes = mockPrizes.filter(x => x.id !== id);
        }
    },

    clearAllPrizes: async () => {
        if (isSupabaseConfigured) {
            await supabase.from('prizes').delete().neq('id', 'mock');
        } else {
            mockPrizes = [];
        }
    }
};
