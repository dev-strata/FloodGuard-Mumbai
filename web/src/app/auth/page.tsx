'use client';

import React, { Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { CitizenAuthCard } from '@/components/auth/CitizenAuthCard';

function AuthPageInner() {
  const router = useRouter();
  const params = useSearchParams();
  const mode = params.get('mode') === 'signup' ? 'signup' : 'signin';

  return (
    <CitizenAuthCard
      initialMode={mode}
      onSuccess={() => {
        router.replace('/citizen');
      }}
    />
  );
}

export default function AuthPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[var(--fg-canvas)]" />}>
      <AuthPageInner />
    </Suspense>
  );
}
