'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from 'framer-motion';
import { ChevronDown, Info, Moon, Sun, X } from 'lucide-react';

export function MotionRoot({ children }: { children: React.ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}

export function FadeInSection({
  children,
  className = '',
  delay = 0,
}: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, delay, ease: 'easeOut' }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function StaggerGrid({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <motion.div
      initial="hidden"
      animate="visible"
      variants={{
        hidden: {},
        visible: { transition: { staggerChildren: 0.04 } },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <motion.div
      variants={{
        hidden: { opacity: 0, y: 8 },
        visible: { opacity: 1, y: 0, transition: { duration: 0.18, ease: 'easeOut' } },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function SlidingTabPill({
  layoutId,
  className = '',
}: {
  layoutId: string;
  className?: string;
}) {
  const prefersReducedMotion = useReducedMotion();
  return (
    <motion.span
      layoutId={prefersReducedMotion ? undefined : layoutId}
      transition={prefersReducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34 }}
      className={`absolute inset-0 rounded-md bg-[var(--fg-surface)] shadow-sm border border-[var(--fg-border)] -z-10 ${className}`}
    />
  );
}

export interface SegmentedTabItem<T extends string = string> {
  id: T;
  label: string;
  icon?: React.ReactNode;
  badge?: number | string;
}

export function SegmentedTabs<T extends string = string>({
  items,
  value,
  onChange,
  ariaLabel = 'Tabs',
  layoutId,
  className = '',
}: {
  items: SegmentedTabItem<T>[];
  value: T;
  onChange: (id: T) => void;
  ariaLabel?: string;
  layoutId?: string;
  className?: string;
}) {
  const autoId = useId();
  const groupLayoutId = layoutId || `fg-tabs-${autoId}`;
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let nextIdx = idx;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % items.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + items.length) % items.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = items.length - 1;
    else return;

    e.preventDefault();
    const target = items[nextIdx];
    if (target) {
      onChange(target.id);
      tabRefs.current[nextIdx]?.focus();
    }
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex flex-wrap items-center gap-1 rounded-md bg-[var(--fg-subtle)] p-1 border border-[var(--fg-border)] ${className}`}
    >
      {items.map((item, idx) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            ref={(el) => {
              tabRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(item.id)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={`relative z-10 inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold min-h-[44px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fg-teal)] ${
              active
                ? 'text-[var(--fg-ink)]'
                : 'text-[var(--fg-secondary)] hover:text-[var(--fg-ink)]'
            }`}
          >
            {active && <SlidingTabPill layoutId={groupLayoutId} />}
            {item.icon}
            <span className="whitespace-nowrap">{item.label}</span>
            {item.badge !== undefined && (
              <span className="rounded-md bg-[var(--fg-crimson-tint)] px-1.5 py-0.5 text-[10px] font-mono text-[var(--fg-crimson-ink)]">
                {item.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function CollapsibleMethodology({
  title = 'Methodology & Provenance',
  children,
  className = '',
}: {
  title?: string;
  children: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div
      className={`rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/60 ${className}`}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full min-h-[44px] px-3.5 py-2 flex items-center justify-between gap-2 text-xs font-semibold text-[var(--fg-muted)] hover:text-[var(--fg-ink)] transition-colors"
        aria-expanded={open}
      >
        <span className="inline-flex items-center gap-1.5">
          <Info className="h-3.5 w-3.5 text-[#0D9488]" />
          {title}
        </span>
        <ChevronDown
          className={`h-4 w-4 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
        />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden"
          >
            <div className="px-3.5 pb-3 pt-1 text-xs text-[var(--fg-muted)] leading-relaxed border-t border-[var(--fg-border)]">
              {children}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function ModalOrBottomSheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-sm"
          />
          <motion.div
            initial={{ opacity: 0, y: 32, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 360, damping: 32 }}
            className="relative z-10 w-full md:max-w-xl max-h-[90vh] overflow-y-auto rounded-t-3xl md:rounded-2xl bg-[var(--fg-surface)] border border-[var(--fg-border)] shadow-2xl p-5 md:p-6"
          >
            <div className="md:hidden mx-auto mb-3 h-1.5 w-12 rounded-full bg-slate-300 dark:bg-slate-600" />
            <div className="flex items-center justify-between gap-3 mb-4">
              <h2 className="text-lg font-bold text-[var(--fg-ink)]">{title}</h2>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-[var(--fg-muted)] hover:bg-[var(--fg-subtle)]"
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

export function ThemeToggle({ className = '' }: { className?: string }) {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      setDark(document.documentElement.classList.contains('dark'));
    }
  }, []);

  const toggle = () => {
    if (typeof document === 'undefined') return;
    const next = !dark;
    document.documentElement.classList.toggle('dark', next);
    try {
      localStorage.setItem('fg_theme', next ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
    setDark(next);
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
      className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-[var(--fg-border)] bg-[var(--fg-surface)] text-[var(--fg-muted)] hover:text-[var(--fg-ink)] hover:bg-[var(--fg-subtle)] transition-colors ${className}`}
    >
      {dark ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
    </button>
  );
}
