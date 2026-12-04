import Link from 'next/link';

export const metadata = {
  title: 'Privacy Policy | FloodGuard Mumbai',
  description: 'How FloodGuard Mumbai handles anonymous waterlogging reports, optional GPS, and third-party services.',
};

export default function PrivacyPage() {
  const contactEmail = process.env.NEXT_PUBLIC_CONTACT_EMAIL;

  return (
    <main className="min-h-screen bg-[var(--fg-canvas)] text-[var(--fg-ink)] py-10 px-4">
      <div className="mx-auto max-w-3xl rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-6 sm:p-8 space-y-5 text-sm">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--fg-border)] pb-4">
          <h1 className="font-heading text-2xl font-bold text-[var(--fg-ink)]">Privacy Policy</h1>
          <Link href="/" className="text-xs font-semibold text-[var(--fg-teal)] hover:underline">
            Back to Home
          </Link>
        </div>
        <p className="text-xs text-[var(--fg-secondary)]">Last updated: 2026-12-05</p>

        <section className="space-y-2 text-xs text-[var(--fg-secondary)] leading-relaxed">
          <h2 className="text-sm font-bold text-[var(--fg-ink)]">1. Information Collected</h2>
          <p>
            Citizen flood reports are anonymous: FloodGuard Mumbai does not collect your name or phone number on report submissions. Uploaded photographs have EXIF and PNG metadata stripped before storage.
          </p>
          <p>
            A hashed device identifier (cookie) is used to prevent duplicate confirmations on the same report. GPS coordinates are accessed only after your explicit tap and browser permission. Notification preferences and ward subscriptions are stored to deliver requested in-app or push updates.
          </p>
        </section>

        <section className="space-y-2 text-xs text-[var(--fg-secondary)] leading-relaxed">
          <h2 className="text-sm font-bold text-[var(--fg-ink)]">2. Third-Party Services</h2>
          <p>
            FloodGuard Mumbai relies on Open-Meteo (weather and marine model forecasts), Carto basemap tiles (MapLibre GL map rendering), Supabase (database and optional authentication), Vercel (web hosting), and Render (API hosting).
          </p>
        </section>

        <section className="space-y-2 text-xs text-[var(--fg-secondary)] leading-relaxed">
          <h2 className="text-sm font-bold text-[var(--fg-ink)]">3. Data Retention</h2>
          <p>
            Active citizen reports expire from public feeds after 3 hours and simulated sensor overlays expire after 2 hours. Long-term retention schedules for archived records are not yet formally defined in this research prototype.
          </p>
        </section>

        {contactEmail && (
          <section className="space-y-1 text-xs text-[var(--fg-secondary)]">
            <h2 className="text-sm font-bold text-[var(--fg-ink)]">4. Contact</h2>
            <p>
              Questions:{' '}
              <a href={`mailto:${contactEmail}`} className="text-[var(--fg-teal)] hover:underline">
                {contactEmail}
              </a>
            </p>
          </section>
        )}
      </div>
    </main>
  );
}
