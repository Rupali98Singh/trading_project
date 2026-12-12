import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'TrAIde.Online — Broker, Risk, Dealer & Super Admin Portal',
  description: 'Multi-tenant broker administration, dealer operations, risk management, connector control plane, and partner portal.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#070B14] text-slate-100 antialiased selection:bg-cyan-500/30">
        {children}
      </body>
    </html>
  );
}
