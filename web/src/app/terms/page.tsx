import Link from 'next/link';

export const metadata = {
  title: 'Terms of Use | FloodGuard Mumbai',
  description: 'Terms and limitations for the FloodGuard Mumbai urban flood screening research prototype.',
};

export default function TermsPage() {
  return (
    <main className="min-h-screen bg-[var(--fg-canvas)] text-[var(--fg-ink)] py-10 px-4">
      <div className="mx-auto max-w-3xl rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-6 sm:p-8 space-y-5 text-sm">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--fg-border)] pb-4">
          <h1 className="font-heading text-2xl font-bold text-[var(--fg-ink)]">Terms of Use</h1>
          <Link href="/" className="text-xs font-semibold text-[var(--fg-teal)] hover:underline">
            Back to Home
          </Link>
        </div>
        <p className="text-xs text-[var(--fg-secondary)]">Last updated: 2026-12-05</p>

        <section className="space-y-2 text-xs text-[var(--fg-secondary)] leading-relaxed">
          <h2 className="text-sm font-bold text-[var(--fg-ink)]">1. Research Prototype</h2>
          <p>
            FloodGuard Mumbai is an informational research prototype. It is not an official Brihanmumbai Municipal Corporation (BMC), India Meteorological Department (IMD), or 108 emergency dispatch system.
          </p>
        </section>

        <section className="space-y-2 text-xs text-[var(--fg-secondary)] leading-relaxed">
          <h2 className="text-sm font-bold text-[var(--fg-ink)]">2. No Guarantee of Accuracy or Passability</h2>
          <p>
            Modelled risk scores, exposure comparisons, and hospital approach screenings are heuristic estimates only. They do not guarantee road passability, dry tarmac, live hospital bed availability, or emergency dispatch.
          </p>
        </section>

        <section className="space-y-2 text-xs text-[var(--fg-secondary)] leading-relaxed">
          <h2 className="text-sm font-bold text-[var(--fg-ink)]">3. User Content &amp; Liability</h2>
          <p>
            You are responsible for ensuring any waterlogging observations you submit reflect genuine conditions you observed. To the maximum extent permitted by law, FloodGuard Mumbai contributors are not liable for travel or operational decisions made using this prototype.
          </p>
        </section>
      </div>
    </main>
  );
}
