'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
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

  const handleManualClose = useCallback(() => {
    if (typeof window !== 'undefined' && window.history.state?.floodguardAiOpen) {
      window.history.back();
    }
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!open) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    if (!window.history.state?.floodguardAiOpen) {
      window.history.pushState({ floodguardAiOpen: true }, '');
    }

    const onPopState = () => {
      onClose();
    };
    window.addEventListener('popstate', onPopState);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('popstate', onPopState);
    };
  }, [open, onClose]);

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
      onClick={handleManualClose}
      className="fixed inset-0 z-[100] flex items-end md:items-center md:justify-end bg-slate-900/50 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="FloodGuard AI Assistant"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full md:w-[420px] md:mr-4 md:h-[min(82dvh,680px)] max-h-[85dvh] flex flex-col rounded-t-3xl md:rounded-3xl border-t border-slate-200 md:border bg-white text-slate-900 shadow-2xl overflow-hidden pb-4"
        style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom, 1rem))' }}
      >
        {/* Mobile Drag Handle */}
        <div className="w-10 h-1.5 rounded-full bg-slate-300 mx-auto mt-2.5 mb-0.5 md:hidden shrink-0" />

        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="relative w-8 h-8 rounded-full p-[2px] bg-white shadow-sm border border-slate-200 shrink-0 overflow-hidden">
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
                <h2 className="text-sm font-bold text-slate-900 truncate">
                  FloodGuard AI
                </h2>
                <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                  {engine === 'n8n_agent' ? 'n8n AI Agent' : 'Live Mumbai Data'}
                </span>
              </div>
              {activeWard && (
                <p className="text-[11px] text-slate-500 truncate">
                  Context: Ward {activeWard}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={handleManualClose}
            aria-label="Close AI assistant"
            className="w-8 h-8 rounded-full flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition text-base font-semibold leading-none shrink-0"
          >
            ✕
          </button>
        </div>

        {/* Chat Stream */}
        <div
          ref={scrollRef}
          className="flex-1 overflow-y-auto px-4 py-3 space-y-3 bg-white"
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
                    ? 'bg-blue-600 text-white rounded-br-sm shadow-sm'
                    : 'bg-slate-100 text-slate-900 border border-slate-200 rounded-bl-sm'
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
                          className="inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-medium bg-white text-slate-600 border border-slate-200"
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
                            handleManualClose();
                          }}
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold bg-white text-blue-700 border border-blue-200 hover:bg-blue-50 transition"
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
              <div className="rounded-2xl rounded-bl-sm px-3.5 py-2.5 border border-slate-200 bg-slate-100 text-xs text-slate-600 animate-pulse">
                Checking live Mumbai telemetry...
              </div>
            </div>
          )}
        </div>

        {/* 1-Tap Quick Prompt Chips */}
        <div className="px-4 pt-2 pb-1.5 border-t border-slate-200 bg-white flex gap-1.5 overflow-x-auto no-scrollbar shrink-0">
          {QUICK_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              disabled={loading}
              onClick={() => handleSend(prompt)}
              className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-blue-300 hover:text-blue-700 hover:bg-blue-50 transition disabled:opacity-50"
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
          className="px-4 py-2 flex items-center gap-2 bg-white shrink-0"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about rain, trains, routes, or SOS..."
            className="flex-1 min-w-0 rounded-full border border-slate-300 bg-slate-100 px-3.5 py-2 text-xs text-slate-900 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/40 focus:bg-white"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="shrink-0 rounded-full bg-blue-600 text-white px-4 py-2 text-xs font-semibold hover:bg-blue-700 active:scale-95 transition disabled:opacity-40"
          >
            Send
          </button>
        </form>

        {/* Footer Safety Line */}
        <div className="px-4 pt-0.5 text-center bg-white shrink-0">
          <p className="text-[10px] text-slate-500">
            Live decision support only — verify official alerts via BMC 1916 / 112.
          </p>
        </div>
      </div>
    </div>
  );
}
