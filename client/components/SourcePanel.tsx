import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { Camera, CheckCircle2, Loader2, Trash2, Upload, XCircle } from 'lucide-react';
import sampleOneUrl from '/src/assets/images/sample_face_studio_one_1796171952607.jpg';
import sampleTwoUrl from '/src/assets/images/sample_face_studio_two_1796171952852.jpg';

const SAMPLE_PRESETS = [
  { id: 'preset-user', label: 'Attached Face', url: '/assets/aistudio/dbff832f32d26b2fcc1f0845a584215ca3609484-1200x675_3e2ab436.png' },
  { id: 'preset-1', label: 'Studio Portrait A', url: sampleOneUrl },
  { id: 'preset-2', label: 'Studio Portrait B', url: sampleTwoUrl },
];

interface SourcePanelProps {
  previewUrl: string | null;
  faceDetected: boolean | null;
  statusMessage: string | null;
  uploading: boolean;
  cameraActive: boolean;
  modelsReady: boolean;
  onUploadFile: (file: File) => void;
  onCaptureFromCamera: () => void;
  onClearSource: () => void;
}

export function SourcePanel({
  previewUrl,
  faceDetected,
  statusMessage,
  uploading,
  cameraActive,
  modelsReady,
  onUploadFile,
  onCaptureFromCamera,
  onClearSource,
}: SourcePanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith('image/')) {
      onUploadFile(file);
    }
  };

  const handleSelectPreset = async (presetUrl: string, label: string) => {
    try {
      const resp = await fetch(presetUrl);
      const blob = await resp.blob();
      const file = new File([blob], `${label.toLowerCase().replace(/\s+/g, '_')}.jpg`, {
        type: blob.type || 'image/jpeg',
      });
      onUploadFile(file);
    } catch {
      // handled gracefully by upload handler
    }
  };

  return (
    <aside className="flex w-full flex-col gap-5 rounded-xl border border-white/[0.08] bg-[#11141A] p-4 lg:w-[296px] lg:shrink-0">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-base font-semibold text-zinc-100">Source Face</h2>
          <p className="text-xs text-zinc-400">Identity projected onto live video</p>
        </div>
        {previewUrl && (
          <button
            type="button"
            onClick={onClearSource}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-zinc-400 transition-colors hover:bg-white/5 hover:text-zinc-200 whitespace-nowrap"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Clear</span>
          </button>
        )}
      </div>

      {/* Preview / Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
        className={`relative aspect-square w-full overflow-hidden rounded-lg border transition-colors ${
          dragActive
            ? 'border-emerald-400 bg-emerald-500/10'
            : 'border-white/[0.08] bg-[#090B0E]'
        }`}
      >
        {previewUrl ? (
          <img
            src={previewUrl}
            alt="Selected source face"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
        ) : (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex h-full w-full flex-col items-center justify-center gap-2.5 p-6 text-center transition-colors hover:bg-white/[0.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/[0.08] bg-[#181C24] text-zinc-300">
              <Upload className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-medium text-zinc-200">Drop portrait or browse</p>
              <p className="mt-0.5 text-xs text-zinc-400">Front-facing JPG, PNG, or WebP</p>
            </div>
          </button>
        )}

        {uploading && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/70 backdrop-blur-[2px]">
            <Loader2 className="h-6 w-6 animate-spin text-emerald-400" />
            <span className="text-xs font-medium text-zinc-200">Extracting face embedding...</span>
          </div>
        )}
      </div>

      {/* Detection Status Indicator */}
      <div
        role="status"
        aria-live="polite"
        className={`flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-xs font-medium ${
          faceDetected === true
            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
            : faceDetected === false
              ? 'border-red-500/30 bg-red-500/10 text-red-300'
              : 'border-white/[0.08] bg-[#181C24] text-zinc-400'
        }`}
      >
        {faceDetected === true ? (
          <>
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            <span>Face detected ✓</span>
          </>
        ) : faceDetected === false ? (
          <>
            <XCircle className="h-4 w-4 shrink-0 text-red-400" />
            <span className="truncate">{statusMessage || 'No face found'}</span>
          </>
        ) : (
          <span>{modelsReady ? 'No source image selected' : 'Waiting for models to load...'}</span>
        )}
      </div>

      {/* Primary Source Actions */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleFileChange}
        className="hidden"
      />

      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading}
          className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-[#181C24] px-3 py-2 text-xs font-medium text-zinc-100 transition-colors hover:bg-[#202632] disabled:opacity-50 whitespace-nowrap"
        >
          <Upload className="h-3.5 w-3.5 shrink-0" />
          <span>Upload Photo</span>
        </button>

        <button
          type="button"
          onClick={onCaptureFromCamera}
          disabled={!cameraActive || uploading}
          title={cameraActive ? 'Capture current webcam frame as source' : 'Start camera first to capture'}
          className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-lg border border-white/[0.1] bg-[#181C24] px-3 py-2 text-xs font-medium text-zinc-100 transition-colors hover:bg-[#202632] disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
        >
          <Camera className="h-3.5 w-3.5 shrink-0" />
          <span>Capture Cam</span>
        </button>
      </div>

      {/* Quick Studio Sample Portraits */}
      <div className="border-t border-white/[0.08] pt-4">
        <p className="mb-2.5 text-xs font-medium text-zinc-400">Sample studio portraits</p>
        <div className="grid grid-cols-2 gap-2.5">
          {SAMPLE_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              disabled={uploading || !modelsReady}
              onClick={() => handleSelectPreset(preset.url, preset.label)}
              className="group relative overflow-hidden rounded-lg border border-white/[0.08] bg-[#090B0E] text-left transition-colors hover:border-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <div className="aspect-square w-full overflow-hidden">
                <img
                  src={preset.url}
                  alt={preset.label}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                />
              </div>
              <div className="bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2 py-1.5 absolute inset-x-0 bottom-0">
                <span className="block truncate text-[11px] font-medium text-zinc-100">
                  {preset.label}
                </span>
              </div>
            </button>
          ))}
        </div>
      </div>
    </aside>
  );
}
