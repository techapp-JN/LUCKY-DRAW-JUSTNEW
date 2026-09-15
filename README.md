# LUCKY DRAW — THE MOMENT OF WIN

Premium Casino / Game Show + Corporate Event Lucky Draw application built with **Next.js (App Router)** and **Supabase**.

## Features include:
- **Presentation Screen** (Front Office): Stunning UI with state-machine driven slot-machine animation, countdown, and 4K confetti. 
- **Admin Dashboard** (Back Office): Professional digital control dashboard, CSV Upload with Papaparse, and realtime cross-tab synchronization.
- **Supabase Integration**: Ready for scaling up with backend database storing history and audits.

## 🚀 Getting Started

### 1. Database Setup (Supabase)
The app uses Supabase for storing participants and prizes. To set it up:
1. Create a new project in [Supabase](https://supabase.com).
2. Go to the SQL Editor and run the script found in `supabase/migrations/000000_init.sql`.

### 2. Environment Variables
Create a `.env.local` file in the root directory:
```env
NEXT_PUBLIC_SUPABASE_URL=your_supabase_project_url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key
```
*(If you do not set these, the app will gracefully fall back to an In-Memory mock mode for quick testing!)*

### 3. Run Development Server
```bash
npm run dev
```

### 4. How to use
- **Presentation Screen**: Open `http://localhost:3000/`. Put this on the projector fullscreen.
- **Admin Dashboard**: Open `http://localhost:3000/admin`. Use this on your control laptop.

*Note: In mock mode, the states sync instantly across browser tabs using LocalStorage Events!*

## 🎨 Theme & Typography
- **Primary Colors**: Midnight Black (`#0B0D12`), Deep Navy (`#111827`), Gold (`#D4AF37`)
- **Typography**: Prompt (Google Fonts)
- **Effects**: Framer Motion for buttery smooth draw states, Canvas Confetti for winning moment.
