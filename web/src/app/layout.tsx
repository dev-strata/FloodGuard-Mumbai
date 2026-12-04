import type { Metadata } from 'next';
import { Inter, JetBrains_Mono, Plus_Jakarta_Sans } from 'next/font/google';
import { MotionRoot } from '@/components/ui/MotionPrimitives';
import './globals.css';

const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  variable: '--font-jakarta',
  display: 'swap',
});

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'FloodGuard Mumbai: Urban Flood Risk Screening & Routing',
  description:
    'Ward-level flood risk screening for mapped Mumbai arterial roads, journey exposure comparison, anonymous waterlogging reports, and hospital approach screening.',
  openGraph: {
    title: 'FloodGuard Mumbai: Urban Flood Risk Screening & Routing',
    description:
      'Ward-level flood risk screening for mapped Mumbai arterial roads, journey exposure comparison, and anonymous waterlogging reports.',
    type: 'website',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${jakarta.variable} ${inter.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <body className="font-sans bg-[var(--fg-canvas)] text-[var(--fg-ink)] antialiased selection:bg-[#0D9488]/15 selection:text-[#0C2D48] dark:selection:text-teal-200">
        <MotionRoot>{children}</MotionRoot>
      </body>
    </html>
  );
}
