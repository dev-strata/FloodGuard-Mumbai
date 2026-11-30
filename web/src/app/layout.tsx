import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'FloodGuard Mumbai — Citizen Urban Flood Intelligence & Response',
  description:
    'Know before you go. Report what you see. Help your community respond. Citizen-first urban waterlogging intelligence, exposure routing, and verified incident assessment for Greater Mumbai.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans bg-[#F3F6F8] text-[#172B3A] antialiased selection:bg-[#176B70]/15 selection:text-[#102A43]">
        {children}
      </body>
    </html>
  );
}
