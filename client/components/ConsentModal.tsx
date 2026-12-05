import { ShieldAlert, ShieldCheck, X } from 'lucide-react';

interface ConsentModalProps {
  open: boolean;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  onConfirm: () => void;
  onDismiss: () => void;
  canDismiss: boolean;
}

export function ConsentModal({
  open,
  checked,
  onCheckedChange,
  onConfirm,
  onDismiss,
  canDismiss,
}: ConsentModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="consent-modal-title"
    >
      <div className="w-full max-w-md rounded-xl border border-white/[0.1] bg-[#11141A] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
              {checked ? (
                <ShieldCheck className="h-5 w-5" />
              ) : (
                <ShieldAlert className="h-5 w-5 text-amber-400" />
              )}
            </div>
            <div>
              <h2
                id="consent-modal-title"
                className="font-display text-lg font-semibold text-zinc-100"
              >
                Responsible Use Confirmation
              </h2>
              <p className="text-xs text-zinc-400">
                Required before starting live camera processing
              </p>
            </div>
          </div>

          {canDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Close modal"
              className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-white/5 hover:text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="mt-4 space-y-3 text-sm leading-relaxed text-zinc-300">
          <p>
            DNYF Facer processes frames solely in volatile memory and adds an optional disclosure
            watermark to generated video output.
          </p>
          <p className="text-xs text-zinc-400">
            No source photos or camera frames are stored to disk. Confirm permission before
            continuing.
          </p>
        </div>

        <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-lg border border-white/[0.08] bg-[#181C24] p-3.5 transition-colors hover:border-white/[0.16]">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => onCheckedChange(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 rounded border-zinc-600 bg-zinc-900 text-emerald-500 focus:ring-emerald-500 focus:ring-offset-0"
          />
          <span className="text-sm font-medium leading-snug text-zinc-100">
            I confirm the source face is my own or I have the person&apos;s explicit permission.
          </span>
        </label>

        <div className="mt-5 flex items-center justify-end gap-3">
          {canDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="rounded-lg border border-white/[0.08] px-4 py-2 text-sm font-medium text-zinc-300 transition-colors hover:bg-white/5 whitespace-nowrap"
            >
              Cancel
            </button>
          )}
          <button
            type="button"
            disabled={!checked}
            onClick={onConfirm}
            className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            Continue to Studio
          </button>
        </div>
      </div>
    </div>
  );
}
