import Link from 'next/link';
import { Sparkles, ExternalLink } from 'lucide-react';

export default function AdminLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    return (
        <div className="min-h-screen bg-gradient-to-br from-[#FBF7F9] via-[#F5F3FA] to-[#F1F6FA] text-text-main relative">
            {/* Subtle ambient pastel aura */}
            <div
                aria-hidden="true"
                className="no-print pointer-events-none fixed inset-0 overflow-hidden -z-0"
            >
                <div className="absolute -top-28 -left-24 w-96 h-96 rounded-full bg-[#F3DCE8]/45 blur-3xl" />
                <div className="absolute top-1/3 -right-24 w-[28rem] h-[28rem] rounded-full bg-[#DCE4F7]/45 blur-3xl" />
                <div className="absolute -bottom-24 left-1/3 w-96 h-96 rounded-full bg-[#F5E6D3]/40 blur-3xl" />
            </div>

            <nav className="no-print border-b border-[#EAE2EC] bg-white/75 backdrop-blur-xl px-4 sm:px-6 py-3.5 sticky top-0 z-50 shadow-[0_2px_18px_rgba(148,136,166,0.06)]">
                <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#C894AD] via-[#A996C8] to-[#D9BC96] text-white flex items-center justify-center shadow-sm">
                            <Sparkles size={18} />
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[#3C3346] font-bold text-lg sm:text-xl tracking-wide">
                                LUCKY DRAW
                            </span>
                            <span className="bg-[#F6EEF3] text-[#96617B] border border-[#EAD9E3] px-2.5 py-0.5 rounded-full text-[11px] font-semibold tracking-wide">
                                Event Studio
                            </span>
                        </div>
                    </div>

                    <div className="flex gap-3 items-center">
                        <Link
                            href="/admin"
                            className="text-[#6E667A] hover:text-[#96617B] font-medium text-sm transition-colors hidden sm:inline"
                        >
                            Dashboard
                        </Link>
                        <a
                            href="/"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="bg-[#ECF6F2] hover:bg-[#DFEFE9] text-[#3F7362] border border-[#CDE6DD] text-sm font-semibold flex gap-1.5 items-center transition-colors px-3.5 py-2 rounded-xl shadow-xs"
                        >
                            <span>Open Presentation</span>
                            <ExternalLink size={14} />
                        </a>
                    </div>
                </div>
            </nav>

            <main className="relative z-10 max-w-7xl mx-auto p-4 sm:p-8">
                {children}
            </main>
        </div>
    );
}
