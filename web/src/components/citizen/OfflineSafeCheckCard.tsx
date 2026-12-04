'use client';

import React, { useState } from 'react';
import { Check, Copy, MapPin, MessageSquare, Send, ShieldAlert } from 'lucide-react';
import { AnimatedButton } from '@/components/ui/Button';

interface OfflineSafeCheckCardProps {
  ward: string;
  nearestLandmark: string;
  nearestHospitalName?: string | null;
}

export function OfflineSafeCheckCard({
  ward,
  nearestLandmark,
  nearestHospitalName,
}: OfflineSafeCheckCardProps) {
  const [statusChoice, setStatusChoice] = useState<'Safe' | 'Need Help' | null>(null);
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsNote, setGpsNote] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [draftMessage, setDraftMessage] = useState('');

  const buildMessage = (choice: 'Safe' | 'Need Help', coords: { lat: number; lng: number } | null) => {
    const timeStr = new Date().toLocaleString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: 'short',
      hour12: false,
    });
    const lines = [
      'FloodGuard Safe-Check',
      '',
      `Status: ${choice}`,
      `Ward: ${ward || 'Mumbai (cached)'}`,
      `Location: ${coords ? `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}` : 'GPS not shared'}`,
      `Nearest Landmark: ${nearestLandmark || 'Unavailable'}`,
      `Time: ${timeStr} IST`,
    ];
    if (nearestHospitalName) {
      lines.push(`Nearest Graph-Screened Hospital: ${nearestHospitalName}`);
    }
    return lines.join('\n');
  };

  const selectStatus = (choice: 'Safe' | 'Need Help') => {
    setStatusChoice(choice);
    setCopied(false);
    setDraftMessage(buildMessage(choice, gpsCoords));
  };

  const requestGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsNote('GPS is not supported on this browser.');
      return;
    }
    setGpsNote('Requesting location permission...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setGpsCoords(coords);
        setGpsNote('GPS coordinates attached to your message preview.');
        if (statusChoice) {
          setDraftMessage(buildMessage(statusChoice, coords));
        }
      },
      () => {
        setGpsNote('Location permission denied or unavailable.');
      },
      { enableHighAccuracy: true, timeout: 7000 }
    );
  };

  const handleCopy = async () => {
    if (!draftMessage || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(draftMessage);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const encoded = encodeURIComponent(draftMessage);

  return (
    <section
      aria-label="Offline Safe-Check"
      className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-4"
    >
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-[var(--fg-teal)]" />
          <h2 className="font-heading text-base font-bold text-[var(--fg-ink)]">
            Offline Safe-Check
          </h2>
        </div>
        <p className="text-xs text-[var(--fg-secondary)]">
          Prepares a lightweight SMS or WhatsApp message locally on your device without waiting for the backend.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <AnimatedButton
          variant={statusChoice === 'Safe' ? 'primary' : 'secondary'}
          size="md"
          onClick={() => selectStatus('Safe')}
        >
          I&apos;m safe
        </AnimatedButton>
        <AnimatedButton
          variant={statusChoice === 'Need Help' ? 'danger' : 'amber'}
          size="md"
          onClick={() => selectStatus('Need Help')}
        >
          I need help
        </AnimatedButton>
      </div>

      {statusChoice && (
        <div className="space-y-3 rounded-md bg-[var(--fg-subtle)] p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--fg-ink)]">
              Review message before sending
            </span>
            <AnimatedButton
              size="sm"
              variant="secondary"
              leftIcon={<MapPin className="w-3.5 h-3.5" />}
              onClick={requestGps}
            >
              {gpsCoords ? 'Refresh GPS' : 'Use GPS (asks permission)'}
            </AnimatedButton>
          </div>

          {gpsNote && <p className="text-[11px] text-[var(--fg-secondary)]">{gpsNote}</p>}

          <textarea
            aria-label="Safe-Check message preview"
            rows={6}
            value={draftMessage}
            onChange={(e) => setDraftMessage(e.target.value)}
            className="w-full rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-3 font-mono text-xs text-[var(--fg-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fg-teal)]"
          />

          <div className="flex flex-wrap gap-2">
            <a
              href={`sms:?body=${encoded}`}
              className="min-h-[44px] px-4 py-2 rounded-md bg-[var(--fg-teal)] text-white text-xs font-semibold inline-flex items-center gap-2 hover:bg-[var(--fg-teal-hover)] transition-colors"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              SMS
            </a>
            <a
              href={`https://wa.me/?text=${encoded}`}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-4 py-2 rounded-md bg-[var(--fg-surface)] border border-[var(--fg-border)] text-[var(--fg-ink)] text-xs font-semibold inline-flex items-center gap-2 hover:bg-[var(--fg-subtle)] transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              WhatsApp
            </a>
            <AnimatedButton
              size="sm"
              variant="secondary"
              leftIcon={copied ? <Check className="w-3.5 h-3.5 text-[var(--fg-safe)]" /> : <Copy className="w-3.5 h-3.5" />}
              onClick={handleCopy}
            >
              {copied ? 'Copied' : 'Copy'}
            </AnimatedButton>
          </div>

          <p className="text-[11px] leading-snug text-[var(--fg-secondary)]">
            Opening a message does not mean it was delivered. This does not alert emergency services. Dial 112 or 108 for emergencies.
          </p>
        </div>
      )}
    </section>
  );
}
