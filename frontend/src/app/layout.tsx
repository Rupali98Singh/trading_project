import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'TrAIde.Online — Multi-Broker Trading Terminal (DEMO)',
  description: 'Institutional multi-broker trading platform, Trade Core engine, and AI Trading Copilot in simulated demo mode.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#070B14] text-slate-100 antialiased selection:bg-emerald-500/30">
        {children}
      </body>
    </html>
  );
}
