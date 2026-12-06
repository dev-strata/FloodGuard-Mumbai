'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  sendAssistantChat,
  type AssistantChatMessage,
  type AssistantQuickAction,
} from '@/lib/api';

interface CitizenAiAssistantProps {
  open: boolean;
  onClose: () => void;
  activeWard?: string;
  onNavigateTab: (tab: AssistantQuickAction['tab']) => void;
}

const QUICK_PROMPTS = [
  'Weather & tide right now',
  'Waterlogging near Dadar',
  'Dadar to Andheri: Road vs Train',
  'Nearest hospitals in my ward',
];

export default function CitizenAiAssistant({
  open,
  onClose,
  activeWard,
  onNavigateTab,
}: CitizenAiAssistantProps) {
  const [messages, setMessages] = useState<AssistantChatMessage[]>([
    {
      role: 'assistant',
      content:
        'Ask me about live Mumbai weather, tide levels, waterlogging hotspots, Western/Central/Harbour rail status, or ward rescue helplines.',
      sources: ['FloodGuard Live Telemetry'],
      quickActions: [
        { label: 'Live Flood Map', tab: 'home' },
        { label: 'Live Rail Status', tab: 'transit' },
      ],
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [engine, setEngine] = useState<
    'n8n_agent' | 'fastapi_gemini_grounded' | 'fastapi_live_grounded'
  >('fastapi_live_grounded');
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, loading, open]);

  if (!open) return null;

  async function handleSend(text: string) {
    const trimmed = text.trim();
    if (!trimmed || loading) return;

    const userMsg: AssistantChatMessage = { role: 'user', content: trimmed };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setLoading(true);

    try {
      const res = await sendAssistantChat({
        message: trimmed,
        ward: activeWard,
        history: nextHistory.slice(-6).map((m) => ({
          role: m.role,
          content: m.content,
        })),
      });
      setEngine(res.engine);
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: res.reply,
          sources: res.sources,
          quickActions: res.quickActions,
          engine: res.engine,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content:
            'Unable to reach FloodGuard AI right now. For emergencies call BMC 1916, Emergency 112, or Ambulance 108.',
          sources: ['Offline Safety Fallback'],
          quickActions: [{ label: 'Rescue & SOS', tab: 'rescue' }],
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-center md:justify-end bg-slate-950/45 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="FloodGuard AI Assistant"
    >
      <div
        className="w-full md:w-[420px] md:mr-4 md:h-[min(82dvh,680px)] max-h-[82dvh] flex flex-col rounded-t-3xl md:rounded-3xl border border-[var(--fg-border)] bg-[var(--fg-surface)]/95 backdrop-blur-2xl shadow-2xl overflow-hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-[var(--fg-border)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="relative w-8 h-8 rounded-full p-[2px] bg-white shadow-sm shrink-0 overflow-hidden">
              <div
                className="w-full h-full rounded-full"
                style={{
                  background:
                    'conic-gradient(from 0deg, #2563EB, #7C3AED, #F43F5E, #06B6D4, #2563EB)',
                  animation: 'fg-ai-orb-spin 6s linear infinite',
                }}
              />
              <div className="absolute inset-[3px] rounded-full bg-slate-950/80 flex items-center justify-center">
                <span className="w-2 h-2 rounded-full bg-white" />
              </div>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-[var(--fg-text)] truncate">
                  FloodGuard AI
                </h2>
                <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold bg-blue-500/10 text-blue-600 dark:text-blue-300 border border-blue-500/20">
                  {engine === 'n8n_agent' ? 'n8n AI Agent' : 'Live Mumbai Data'}
                </span>
              </div>
              {activeWard && (
                <p className="text-[11px] text-[var(--fg-muted)] truncate">
                  Context: Ward {activeWard}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close FloodGuard AI Assistant"
            className="w-8 h-8 rounded-full flex items-center justify-center text-[var(--fg-muted)] hover:text-[var(--fg-text)] hover:bg-slate-500/10 transition text-lg leading-none"
          >
            ×
          </button>
        </div>

        {/* Chat Stream */}
        <div
          ref={scrollRef}
          className="flex-1 overflow-y-auto px-4 py-3 space-y-3"
        >
          {messages.map((msg, idx) => (
            <div
              key={idx}
              className={`flex flex-col ${
                msg.role === 'user' ? 'items-end' : 'items-start'
              }`}
            >
              <div
                className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                  msg.role === 'user'
                    ? 'bg-[#2563EB] text-white rounded-br-sm shadow-sm'
                    : 'bg-[var(--fg-surface-elevated,rgba(15,23,42,0.05))] border border-[var(--fg-border)] text-[var(--fg-text)] rounded-bl-sm'
                }`}
              >
                <p className="whitespace-pre-wrap">{msg.content}</p>

                {msg.role === 'assistant' &&
                  msg.sources &&
                  msg.sources.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {msg.sources.map((src, sIdx) => (
                        <span
                          key={sIdx}
                          className="inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-medium bg-slate-500/10 text-[var(--fg-muted)]"
                        >
                          {src}
                        </span>
                      ))}
                    </div>
                  )}

                {msg.role === 'assistant' &&
                  msg.quickActions &&
                  msg.quickActions.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {msg.quickActions.map((qa, qIdx) => (
                        <button
                          key={qIdx}
                          type="button"
                          onClick={() => {
                            onNavigateTab(qa.tab);
                            onClose();
                          }}
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold bg-[#2563EB]/10 text-[#2563EB] dark:text-blue-300 hover:bg-[#2563EB]/20 transition"
                        >
                          {qa.label} →
                        </button>
                      ))}
                    </div>
                  )}
              </div>
            </div>
          ))}

          {loading && (
            <div className="flex items-start">
              <div className="rounded-2xl rounded-bl-sm px-3.5 py-2.5 border border-[var(--fg-border)] bg-slate-500/5 text-xs text-[var(--fg-muted)] animate-pulse">
                Checking live Mumbai telemetry...
              </div>
            </div>
          )}
        </div>

        {/* 1-Tap Quick Prompt Chips */}
        <div className="px-4 pt-2 pb-1.5 border-t border-[var(--fg-border)] flex gap-1.5 overflow-x-auto no-scrollbar">
          {QUICK_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              disabled={loading}
              onClick={() => handleSend(prompt)}
              className="shrink-0 rounded-full border border-[var(--fg-border)] bg-[var(--fg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--fg-text)] hover:border-[#2563EB]/50 hover:text-[#2563EB] transition disabled:opacity-50"
            >
              {prompt}
            </button>
          ))}
        </div>

        {/* Input Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend(input);
          }}
          className="px-4 py-2 flex items-center gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about rain, trains, routes, or SOS..."
            className="flex-1 min-w-0 rounded-full border border-[var(--fg-border)] bg-transparent px-3.5 py-2 text-xs text-[var(--fg-text)] placeholder:text-[var(--fg-muted)] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="shrink-0 rounded-full bg-[#2563EB] text-white px-4 py-2 text-xs font-semibold hover:bg-blue-700 active:scale-95 transition disabled:opacity-40"
          >
            Send
          </button>
        </form>

        {/* Footer Safety Line */}
        <div className="px-4 pb-2.5 text-center">
          <p className="text-[10px] text-[var(--fg-muted)]">
            Live decision support only — verify official alerts via BMC 1916 / 112.
          </p>
        </div>
      </div>
    </div>
  );
}
