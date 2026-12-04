'use client';

import React, { useEffect, useState } from 'react';
import { motion, useReducedMotion, type HTMLMotionProps } from 'framer-motion';
import { ArrowRight, Check, Loader2 } from 'lucide-react';
import { MOTION_SPRINGS } from '@/styles/tokens';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'amber';
export type ButtonSize = 'md' | 'sm' | 'lg';

export interface ButtonProps extends Omit<HTMLMotionProps<'button'>, 'children'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  /** Only set true after genuine backend-confirmed persistence (never for local offline queue). */
  success?: boolean;
  trailingArrow?: boolean;
  leftIcon?: React.ReactNode;
  children?: React.ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-[var(--fg-teal)] text-white shadow-sm hover:bg-[var(--fg-teal-hover)] hover:shadow-md',
  secondary:
    'bg-[var(--fg-surface)] text-[var(--fg-ink)] border border-[var(--fg-border)] shadow-sm hover:bg-[var(--fg-subtle)] hover:shadow-md',
  ghost:
    'bg-transparent text-[var(--fg-secondary)] hover:text-[var(--fg-ink)] hover:bg-[var(--fg-subtle)]',
  danger:
    'bg-[var(--fg-crimson)] text-white shadow-sm hover:bg-[#A63838] hover:shadow-md',
  amber:
    'bg-[var(--fg-amber)] text-white shadow-sm hover:bg-[#9B580E] hover:shadow-md',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'min-h-[44px] px-3.5 text-xs rounded-md',
  md: 'min-h-[44px] px-4 py-2 text-sm rounded-md',
  lg: 'min-h-[48px] px-5 py-2.5 text-sm rounded-md',
};

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  success = false,
  trailingArrow = false,
  leftIcon,
  disabled,
  className = '',
  children,
  ...rest
}: ButtonProps) {
  const prefersReducedMotion = useReducedMotion();
  const [showSuccess, setShowSuccess] = useState(false);

  useEffect(() => {
    if (!success) {
      setShowSuccess(false);
      return;
    }
    setShowSuccess(true);
    const timer = setTimeout(() => setShowSuccess(false), 1200);
    return () => clearTimeout(timer);
  }, [success]);

  const isDisabled = Boolean(disabled || loading);

  return (
    <motion.button
      disabled={isDisabled}
      aria-busy={loading || undefined}
      whileHover={isDisabled || prefersReducedMotion ? undefined : { y: -2 }}
      whileTap={isDisabled || prefersReducedMotion ? undefined : { scale: 0.98 }}
      transition={prefersReducedMotion ? { duration: 0 } : MOTION_SPRINGS.button}
      className={`group inline-flex items-center justify-center gap-2 font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fg-teal)] focus-visible:ring-offset-2 disabled:opacity-50 disabled:pointer-events-none ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {loading ? (
        <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
      ) : showSuccess ? (
        <span
          className="inline-flex h-4 w-4 items-center justify-center rounded-md bg-[var(--fg-safe)] text-white shrink-0"
          aria-hidden="true"
        >
          <Check className="h-3 w-3" />
        </span>
      ) : leftIcon ? (
        <span className="shrink-0">{leftIcon}</span>
      ) : null}

      <span className="truncate">{children}</span>

      {trailingArrow && !loading && !showSuccess ? (
        <ArrowRight
          className={`h-4 w-4 shrink-0 ${
            prefersReducedMotion ? '' : 'transition-transform duration-150 group-hover:translate-x-0.5'
          }`}
          aria-hidden="true"
        />
      ) : null}
    </motion.button>
  );
}

export const AnimatedButton = Button;
