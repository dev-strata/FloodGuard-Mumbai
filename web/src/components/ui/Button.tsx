'use client';

import React from 'react';
import { motion, useReducedMotion, type HTMLMotionProps } from 'framer-motion';
import { ArrowRight, Loader2 } from 'lucide-react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'amber';
export type ButtonSize = 'md' | 'sm' | 'lg';

export interface ButtonProps extends Omit<HTMLMotionProps<'button'>, 'children'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  success?: boolean;
  trailingArrow?: boolean;
  leftIcon?: React.ReactNode;
  children?: React.ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-gradient-to-r from-teal-600 to-cyan-700 text-white shadow-[0_1px_0_rgba(255,255,255,0.22)_inset,0_6px_18px_-6px_rgba(13,148,136,0.55)] hover:from-teal-700 hover:to-cyan-800',
  secondary:
    'bg-[var(--fg-surface)] text-[var(--fg-ink)] border border-[var(--fg-border)] shadow-sm hover:bg-[var(--fg-subtle)]',
  ghost:
    'bg-transparent text-[var(--fg-muted)] hover:text-[var(--fg-ink)] hover:bg-[var(--fg-subtle)]',
  danger:
    'bg-[#DC2626] text-white shadow-[0_6px_16px_-6px_rgba(220,38,38,0.55)] hover:bg-[#B91C1C]',
  amber:
    'bg-[#D97706] text-white shadow-[0_6px_16px_-6px_rgba(217,119,6,0.5)] hover:bg-[#B45309]',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'min-h-[44px] px-3.5 text-xs rounded-xl',
  md: 'min-h-[44px] px-4 py-2.5 text-sm rounded-xl',
  lg: 'min-h-[48px] px-5 py-3 text-sm rounded-2xl',
};

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  trailingArrow = false,
  leftIcon,
  disabled,
  className = '',
  children,
  ...rest
}: ButtonProps) {
  const prefersReducedMotion = useReducedMotion();
  const isDisabled = Boolean(disabled || loading);

  return (
    <motion.button
      disabled={isDisabled}
      whileHover={prefersReducedMotion || isDisabled ? undefined : { y: -1.5, scale: 1.01 }}
      whileTap={prefersReducedMotion || isDisabled ? undefined : { scale: 0.96 }}
      transition={{ type: 'spring', stiffness: 450, damping: 28, mass: 0.6 }}
      className={`group inline-flex items-center justify-center gap-2 font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-2 disabled:opacity-50 disabled:pointer-events-none ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {loading ? (
        <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
      ) : leftIcon ? (
        <span className="shrink-0">{leftIcon}</span>
      ) : null}
      <span className="truncate">{children}</span>
      {trailingArrow && !loading ? (
        <ArrowRight
          className="h-4 w-4 shrink-0 transition-transform duration-200 group-hover:translate-x-1"
          aria-hidden="true"
        />
      ) : null}
    </motion.button>
  );
}

export const MotionButton = Button;
export const AnimatedButton = Button;
