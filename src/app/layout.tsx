import type { Metadata } from 'next';
import { Prompt } from 'next/font/google';
import './globals.css';

const prompt = Prompt({
  weight: ['300', '400', '500', '600', '700'],
  subsets: ['latin', 'thai'],
  variable: '--font-prompt',
});

export const metadata: Metadata = {
  title: 'LUCKY DRAW — THE MOMENT OF WIN',
  description: 'Premium Digital Lucky Draw System',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="th" className={`${prompt.variable}`}>
      <body className="bg-bg-main min-h-screen">
        {children}
      </body>
    </html>
  );
}
