import {
  Camera,
  CircleDot,
  FlipHorizontal2,
  Play,
  Radio,
  Sparkles,
  Square,
  Stamp,
  UserCheck,
} from 'lucide-react';
import type { CameraDevice, ResolutionKey } from '../types';
import { RESOLUTIONS } from '../types';

interface ControlBarProps {
  cameraActive: boolean;
  consentConfirmed: boolean;
  devices: CameraDevice[];
  selectedDeviceId: string;
  mirror: boolean;
  resolution: ResolutionKey;
  targetFps: number;
  enhance: boolean;
  watermark: boolean;
  largestOnly: boolean;
  isRecording: boolean;
  canRecord: boolean;
  udpDestination: string;
  udpStreaming: boolean;
  onToggleCamera: () => void;
  onSelectDevice: (deviceId: string) => void;
  onToggleMirror: () => void;
  onSelectResolution: (res: ResolutionKey) => void;
  onChangeTargetFps: (fps: number) => void;
  onToggleEnhance: () => void;
  onToggleWatermark: () => void;
  onToggleLargestOnly: () => void;
  onToggleRecording: () => void;
  onUdpDestinationChange: (val: string) => void;
  onToggleUdpStreaming: () => void;
}

export function ControlBar({
  cameraActive,
  consentConfirmed,
  devices,
  selectedDeviceId,
  mirror,
  resolution,
  targetFps,
  enhance,
  watermark,
  largestOnly,
  isRecording,
  canRecord,
  udpDestination,
  udpStreaming,
  onToggleCamera,
  onSelectDevice,
  onToggleMirror,
  onSelectResolution,
  onChangeTargetFps,
  onToggleEnhance,
  onToggleWatermark,
  onToggleLargestOnly,
  onToggleRecording,
  onUdpDestinationChange,
  onToggleUdpStreaming,
}: ControlBarProps) {
  const dims = RESOLUTIONS[resolution];

  return (
    <section
      aria-label="Studio Controls"
      className="flex flex-col gap-4 rounded-xl border border-white/[0.08] bg-[#11141A] p-4"
    >
      {/* Top row: Primary Start/Stop, Camera Selector, Resolution, Record */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onToggleCamera}
            aria-disabled={!cameraActive && !consentConfirmed}
            className={`inline-flex min-h-[42px] items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
              cameraActive
                ? 'bg-red-600 text-white hover:bg-red-500'
                : consentConfirmed
                  ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                  : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700 border border-amber-500/40'
            }`}
          >
            {cameraActive ? (
              <>
                <Square className="h-4 w-4 fill-current" />
                <span>Stop Camera</span>
              </>
            ) : (
              <>
                <Play className="h-4 w-4 fill-current" />
                <span>{consentConfirmed ? 'Start Camera' : 'Confirm Consent to Start'}</span>
              </>
            )}
          </button>

          {/* Camera Dropdown */}
          <div className="relative flex items-center">
            <Camera className="pointer-events-none absolute left-3 h-4 w-4 text-zinc-400" />
            <select
              aria-label="Camera device"
              value={selectedDeviceId}
              onChange={(e) => onSelectDevice(e.target.value)}
              className="min-h-[42px] max-w-[230px] rounded-lg border border-white/[0.1] bg-[#181C24] pl-9 pr-8 py-2 text-xs font-medium text-zinc-100 focus:border-emerald-500 focus:outline-none truncate"
            >
              {devices.length === 0 ? (
                <option value="">Default Camera</option>
              ) : (
                devices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label}
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Resolution Segmented Control */}
          <div
            role="group"
            aria-label="Capture resolution"
            className="inline-flex items-center rounded-lg border border-white/[0.1] bg-[#090B0E] p-1"
          >
            {(['480p', '720p'] as ResolutionKey[]).map((res) => (
              <button
                key={res}
                type="button"
                onClick={() => onSelectResolution(res)}
                className={`rounded-md px-3 py-1.5 font-mono text-xs font-medium transition-colors whitespace-nowrap ${
                  resolution === res
                    ? 'bg-[#181C24] text-emerald-300 shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {res}
              </button>
            ))}
          </div>
        </div>

        {/* Record Output Button */}
        <button
          type="button"
          onClick={onToggleRecording}
          disabled={!canRecord && !isRecording}
          title={
            canRecord || isRecording
              ? 'Record swapped output canvas to WebM video'
              : 'Start streaming frames before recording'
          }
          className={`inline-flex min-h-[42px] items-center gap-2 rounded-lg border px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
            isRecording
              ? 'border-red-500/40 bg-red-500/15 text-red-200 hover:bg-red-500/25'
              : 'border-white/[0.1] bg-[#181C24] text-zinc-100 hover:bg-[#202632] disabled:cursor-not-allowed disabled:opacity-45'
          }`}
        >
          <CircleDot className={`h-4 w-4 ${isRecording ? 'text-red-400 animate-pulse' : 'text-zinc-400'}`} />
          <span>{isRecording ? 'Stop & Download' : 'Record Output'}</span>
        </button>
      </div>

      {/* MPEG-TS UDP Stream Output Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-3.5">
        <div className="flex flex-1 items-center gap-3 min-w-[280px]">
          <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-400 whitespace-nowrap">
            <Radio className="h-4 w-4 animate-pulse" />
            <span>Mpegts Output:</span>
          </div>
          <input
            type="text"
            value={udpDestination}
            onChange={(e) => onUdpDestinationChange(e.target.value)}
            disabled={udpStreaming}
            placeholder="udp://127.0.0.1:1234"
            className="flex-1 min-h-[38px] rounded-lg border border-white/[0.1] bg-[#090B0E] px-3 py-1.5 font-mono text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none disabled:opacity-60"
          />
        </div>

        <button
          type="button"
          onClick={onToggleUdpStreaming}
          disabled={!cameraActive && !udpStreaming}
          className={`inline-flex min-h-[38px] items-center gap-2 rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
            udpStreaming
              ? 'bg-red-600 text-white hover:bg-red-500'
              : 'bg-emerald-600 text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-45'
          }`}
        >
          <Radio className={`h-3.5 w-3.5 ${udpStreaming ? 'animate-ping' : ''}`} />
          <span>{udpStreaming ? 'Stop UDP Stream' : 'Start MPEG-TS UDP'}</span>
        </button>
      </div>

      {/* Bottom row: Target FPS Slider + Feature Toggles */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.08] pt-3.5">
        {/* Target FPS Slider */}
        <div className="flex min-w-[220px] flex-1 items-center gap-3 max-w-xs">
          <label
            htmlFor="target-fps-slider"
            className="text-xs font-medium text-zinc-300 whitespace-nowrap"
          >
            Target FPS
          </label>
          <input
            id="target-fps-slider"
            type="range"
            min={5}
            max={30}
            step={1}
            value={targetFps}
            onChange={(e) => onChangeTargetFps(Number(e.target.value))}
            className="studio-slider flex-1"
          />
          <span className="w-12 text-right font-mono text-xs tabular-nums text-zinc-200">
            {targetFps} fps
          </span>
        </div>

        {/* Toggles */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={mirror}
            onClick={onToggleMirror}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              mirror
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-white/[0.08] bg-[#181C24] text-zinc-300 hover:bg-[#202632]'
            }`}
          >
            <FlipHorizontal2 className="h-3.5 w-3.5" />
            <span>Mirror</span>
          </button>

          <button
            type="button"
            aria-pressed={enhance}
            onClick={onToggleEnhance}
            title="Apply GFPGAN face restoration (increases frame latency)"
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              enhance
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-white/[0.08] bg-[#181C24] text-zinc-300 hover:bg-[#202632]'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Face Enhancer {enhance ? 'On' : 'Off'}</span>
          </button>

          <button
            type="button"
            aria-pressed={largestOnly}
            onClick={onToggleLargestOnly}
            title="Swap only the largest detected face in frame"
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              largestOnly
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-white/[0.08] bg-[#181C24] text-zinc-300 hover:bg-[#202632]'
            }`}
          >
            <UserCheck className="h-3.5 w-3.5" />
            <span>Largest Face {largestOnly ? 'Only' : 'All'}</span>
          </button>

          <button
            type="button"
            aria-pressed={watermark}
            onClick={onToggleWatermark}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              watermark
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-white/[0.08] bg-[#181C24] text-zinc-300 hover:bg-[#202632]'
            }`}
          >
            <Stamp className="h-3.5 w-3.5" />
            <span>Watermark {watermark ? 'On' : 'Off'}</span>
          </button>
        </div>
      </div>
    </section>
  );
}
