import { ShieldCheck } from 'lucide-react';
import type { ConnectionPillState, HealthResponse } from '../types';

interface HeaderProps {
  connectionState: ConnectionPillState;
  health: HealthResponse | null;
  consentConfirmed: boolean;
  onOpenConsent: () => void;
}

export function Header({
  connectionState,
  health,
  consentConfirmed,
  onOpenConsent,
}: HeaderProps) {
  const pillStyle =
    connectionState === 'Processing'
      ? 'bg-amber-500/10 text-amber-300 border-amber-500/30'
      : connectionState === 'Connected'
        ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
        : 'bg-zinc-800/80 text-zinc-400 border-white/10';

  const dotColor =
    connectionState === 'Processing'
      ? 'bg-amber-400 animate-pulse'
      : connectionState === 'Connected'
        ? 'bg-emerald-400'
        : 'bg-zinc-500';

  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#090B0E]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3 shrink-0">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 font-display font-bold text-sm">
            DF
          </div>
          <span className="font-display text-lg font-semibold tracking-tight text-zinc-100 whitespace-nowrap">
            DNYF Facer
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {health && (
            <span className="hidden md:inline-block text-xs font-mono tabular-nums text-zinc-400 whitespace-nowrap">
              {health.ready
                ? `${health.provider} Engine`
                : `${health.message} (${health.progress}%)`}
            </span>
          )}

          <button
            type="button"
            onClick={onOpenConsent}
            title={consentConfirmed ? 'Usage consent confirmed' : 'Confirm usage consent'}
            className={`hidden sm:inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
              consentConfirmed
                ? 'border-white/[0.08] bg-[#11141A] text-zinc-300 hover:bg-[#181C24]'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/15'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>{consentConfirmed ? 'Consent Verified' : 'Consent Required'}</span>
          </button>

          <div
            role="status"
            aria-live="polite"
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${pillStyle}`}
          >
            <span className={`h-2 w-2 rounded-full ${dotColor}`} aria-hidden="true" />
            <span>{connectionState}</span>
          </div>
        </div>
      </div>
    </header>
  );
}
