import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'FloodGuard Mumbai — Predictive Waterlogging & Emergency Response',
  description:
    'Real-time Tidal-Lock Hydrology, Vehicle-Clearance Safe Routing & Emergency Medical Isolation Command Centre for Greater Mumbai.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="font-sans bg-slate-950 text-slate-100 antialiased selection:bg-sky-500/30">
        {children}
      </body>
    </html>
  );
}
