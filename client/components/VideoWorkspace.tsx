import type { RefObject } from 'react';
import { AlertTriangle, CameraOff, Loader2, RefreshCw, Video } from 'lucide-react';
import type { HealthResponse, ResolutionKey } from '../types';
import { RESOLUTIONS } from '../types';

interface VideoWorkspaceProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  outputCanvasRef: RefObject<HTMLCanvasElement | null>;
  cameraActive: boolean;
  cameraError: string | null;
  mirror: boolean;
  resolution: ResolutionKey;
  hasOutputFrame: boolean;
  hasSourceFace: boolean;
  fps: number;
  latencyMs: number | null;
  health: HealthResponse | null;
  wsReconnecting: boolean;
  isRecording: boolean;
  recordingSeconds: number;
  onRetryCamera: () => void;
}

function formatDuration(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function VideoWorkspace({
  videoRef,
  outputCanvasRef,
  cameraActive,
  cameraError,
  mirror,
  resolution,
  hasOutputFrame,
  hasSourceFace,
  fps,
  latencyMs,
  health,
  wsReconnecting,
  isRecording,
  recordingSeconds,
  onRetryCamera,
}: VideoWorkspaceProps) {
  const dims = RESOLUTIONS[resolution];

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      {/* Live Camera Feed */}
      <section className="flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#11141A]">
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-2.5">
          <div className="flex items-center gap-2">
            <Video className="h-4 w-4 text-zinc-400" />
            <h2 className="font-display text-sm font-semibold text-zinc-100">Live Camera</h2>
          </div>
          <span className="font-mono text-xs tabular-nums text-zinc-400">
            {dims.width}×{dims.height} {mirror ? '· Mirrored' : ''}
          </span>
        </div>

        <div className="relative aspect-[4/3] w-full bg-[#090B0E]">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className={`h-full w-full object-contain transition-transform ${
              mirror ? '-scale-x-100' : ''
            } ${cameraActive ? 'opacity-100' : 'opacity-0'}`}
          />

          {!cameraActive && !cameraError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-white/[0.08] bg-[#11141A] text-zinc-400">
                <CameraOff className="h-5 w-5" />
              </div>
              <p className="text-sm font-medium text-zinc-200">Camera standby</p>
              <p className="max-w-xs text-xs text-zinc-400">
                Confirm usage consent and press Start Camera to begin capturing live frames.
              </p>
            </div>
          )}

          {cameraError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/85 p-6 text-center backdrop-blur-sm">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-red-500/30 bg-red-500/10 text-red-400">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="max-w-sm space-y-1">
                <p className="text-sm font-semibold text-red-200">Camera access unavailable</p>
                <p className="text-xs leading-relaxed text-zinc-300">{cameraError}</p>
              </div>
              <button
                type="button"
                onClick={onRetryCamera}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#181C24] px-3.5 py-2 text-xs font-medium text-zinc-100 transition-colors hover:bg-[#222834]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Retry Camera</span>
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Swapped Output Feed */}
      <section className="flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-[#11141A]">
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-2.5">
          <div className="flex items-center gap-2.5">
            <h2 className="font-display text-sm font-semibold text-zinc-100">Swapped Output</h2>
            {isRecording && (
              <span className="inline-flex items-center gap-1.5 rounded bg-red-500/15 px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-red-300 border border-red-500/30">
                <span className="h-1.5 w-1.5 rounded-full bg-red-400 animate-pulse" />
                REC {formatDuration(recordingSeconds)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-3 font-mono text-xs tabular-nums text-zinc-300">
            <span>{fps} fps</span>
            <span className="text-zinc-600" aria-hidden="true">
              /
            </span>
            <span>{latencyMs !== null ? `${latencyMs} ms` : '— ms'}</span>
          </div>
        </div>

        <div className="relative aspect-[4/3] w-full bg-[#090B0E]">
          <canvas
            ref={outputCanvasRef}
            width={dims.width}
            height={dims.height}
            className={`h-full w-full object-contain ${hasOutputFrame ? 'opacity-100' : 'opacity-0'}`}
          />

          {/* Model loading overlay */}
          {health && !health.ready && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/75 p-6 text-center backdrop-blur-sm">
              <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
              <div className="w-full max-w-xs space-y-2">
                <p className="text-sm font-medium text-zinc-100">
                  {health.status === 'error' ? 'Engine error' : 'Preparing swap models'}
                </p>
                <p className="text-xs text-zinc-300">{health.message}</p>
                {health.status !== 'error' && (
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                    <div
                      className="h-full bg-emerald-500 transition-all duration-300"
                      style={{ width: `${Math.max(4, Math.min(100, health.progress))}%` }}
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Idle / Waiting for stream overlay */}
          {(!health || health.ready) && !hasOutputFrame && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center">
              <p className="text-sm font-medium text-zinc-200">
                {cameraActive
                  ? 'Waiting for first processed frame...'
                  : hasSourceFace
                    ? 'Source face ready — press Start Camera'
                    : 'Upload or select a source face'}
              </p>
              <p className="max-w-xs text-xs text-zinc-400">
                Frames stream over WebSocket with single-frame-in-flight pacing to keep latency
                predictable.
              </p>
            </div>
          )}

          {/* WebSocket reconnect toast */}
          {cameraActive && wsReconnecting && (
            <div className="absolute inset-x-3 top-3 flex items-center justify-center">
              <div className="inline-flex items-center gap-2 rounded-lg border border-amber-500/30 bg-black/85 px-3 py-1.5 text-xs font-medium text-amber-200 backdrop-blur-sm">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
                <span>Socket dropped — reconnecting automatically...</span>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
