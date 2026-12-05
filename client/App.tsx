import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ConsentModal } from './components/ConsentModal';
import { ControlBar } from './components/ControlBar';
import { Header } from './components/Header';
import { SourcePanel } from './components/SourcePanel';
import { VideoWorkspace } from './components/VideoWorkspace';
import type {
  CameraDevice,
  ConnectionPillState,
  HealthResponse,
  ResolutionKey,
  SourceUploadResponse,
} from './types';
import { RESOLUTIONS } from './types';

const CONSENT_STORAGE_KEY = 'dnyf_facer_consent_confirmed_v1';

function createSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sess-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function App() {
  const sessionId = useMemo(() => createSessionId(), []);

  // Consent state (first-use modal)
  const [consentChecked, setConsentChecked] = useState<boolean>(() => {
    try {
      return localStorage.getItem(CONSENT_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [consentConfirmed, setConsentConfirmed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(CONSENT_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [consentModalOpen, setConsentModalOpen] = useState<boolean>(() => !consentConfirmed);

  // Backend health & WS connection state
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [wsReconnecting, setWsReconnecting] = useState<boolean>(false);
  const [isProcessingFrame, setIsProcessingFrame] = useState<boolean>(false);

  // Source face state
  const [sourcePreviewUrl, setSourcePreviewUrl] = useState<string | null>(null);
  const [sourceFaceDetected, setSourceFaceDetected] = useState<boolean | null>(null);
  const [sourceMessage, setSourceMessage] = useState<string | null>(null);
  const [uploadingSource, setUploadingSource] = useState<boolean>(false);

  // Camera & stream settings
  const [devices, setDevices] = useState<CameraDevice[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [mirror, setMirror] = useState<boolean>(true);
  const [resolution, setResolution] = useState<ResolutionKey>('480p');
  const [targetFps, setTargetFps] = useState<number>(15);
  const [enhance, setEnhance] = useState<boolean>(false);
  const [watermark, setWatermark] = useState<boolean>(true);
  const [largestOnly, setLargestOnly] = useState<boolean>(false);

  // Telemetry & recording state
  const [hasOutputFrame, setHasOutputFrame] = useState<boolean>(false);
  const [liveFps, setLiveFps] = useState<number>(0);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordingSeconds, setRecordingSeconds] = useState<number>(0);

  // MPEG-TS UDP Stream Output state
  const [udpDestination, setUdpDestination] = useState<string>('udp://127.0.0.1:1234');
  const [udpStreaming, setUdpStreaming] = useState<boolean>(false);

  // Refs for capture, WS, and MediaRecorder
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const outputCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const shouldStreamRef = useRef<boolean>(false);
  const inFlightRef = useRef<boolean>(false);
  const frameSentAtRef = useRef<number>(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef<number>(0);
  const fpsTimestampsRef = useRef<number[]>([]);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<number | null>(null);

  // Keep latest settings accessible inside RAF capture loop without restarting WS
  const settingsRef = useRef({ mirror, resolution, targetFps, enhance, watermark, largestOnly });
  settingsRef.current = { mirror, resolution, targetFps, enhance, watermark, largestOnly };

  // Poll /api/health
  useEffect(() => {
    let active = true;
    let timerId: number | null = null;

    const pollHealth = async () => {
      try {
        const res = await fetch('/api/health');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data: HealthResponse = await res.json();
        if (!active) return;
        setHealth(data);
        const nextDelay = data.ready ? 10000 : 1200;
        timerId = window.setTimeout(pollHealth, nextDelay);
      } catch {
        if (!active) return;
        setHealth((prev) =>
          prev
            ? { ...prev, ready: false, status: 'error', message: 'Backend server unreachable' }
            : {
                status: 'error',
                ready: false,
                progress: 0,
                message: 'Waiting for inference backend...',
                provider: 'CPU',
              }
        );
        timerId = window.setTimeout(pollHealth, 2500);
      }
    };

    pollHealth();
    return () => {
      active = false;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, []);

  // Enumerate cameras
  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = list
        .filter((d) => d.kind === 'videoinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `Camera ${idx + 1}`,
        }));
      setDevices(videoInputs);
      setSelectedDeviceId((prev) => {
        if (prev && videoInputs.some((v) => v.deviceId === prev)) return prev;
        return videoInputs[0]?.deviceId ?? '';
      });
    } catch {
      // ignore enumeration failures before permission
    }
  }, []);

  useEffect(() => {
    refreshDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', refreshDevices);
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', refreshDevices);
    };
  }, [refreshDevices]);

  // Clear in-memory server session on tab close
  useEffect(() => {
    const handleUnload = () => {
      if (navigator.sendBeacon) {
        navigator.sendBeacon(`/api/session/${encodeURIComponent(sessionId)}/clear`);
      }
    };
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      window.removeEventListener('beforeunload', handleUnload);
      handleUnload();
    };
  }, [sessionId]);

  // Cleanup preview object URL
  useEffect(() => {
    return () => {
      if (sourcePreviewUrl && sourcePreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(sourcePreviewUrl);
      }
    };
  }, [sourcePreviewUrl]);

  // Send live config updates over open WebSocket
  useEffect(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: 'config',
          enhance,
          watermark,
          largest_only: largestOnly,
        })
      );
    }
  }, [enhance, watermark, largestOnly]);

  // Upload source face file -> POST /api/source
  const handleUploadSourceFile = useCallback(
    async (file: File) => {
      const nextPreview = URL.createObjectURL(file);
      setSourcePreviewUrl((prev) => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
        return nextPreview;
      });
      setUploadingSource(true);
      setSourceFaceDetected(null);
      setSourceMessage(null);

      try {
        const formData = new FormData();
        formData.append('image', file);
        formData.append('session_id', sessionId);

        const res = await fetch('/api/source', {
          method: 'POST',
          body: formData,
        });
        const data: SourceUploadResponse = await res.json();
        setSourceFaceDetected(Boolean(data.face_detected));
        setSourceMessage(data.message);
      } catch {
        setSourceFaceDetected(false);
        setSourceMessage('Failed to reach inference server');
      } finally {
        setUploadingSource(false);
      }
    },
    [sessionId]
  );

  // Capture current webcam frame as source face
  const handleCaptureFromCamera = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;

    const snap = document.createElement('canvas');
    snap.width = video.videoWidth;
    snap.height = video.videoHeight;
    const ctx = snap.getContext('2d');
    if (!ctx) return;

    if (settingsRef.current.mirror) {
      ctx.translate(snap.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, snap.width, snap.height);

    snap.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], 'webcam_source.jpg', { type: 'image/jpeg' });
        handleUploadSourceFile(file);
      },
      'image/jpeg',
      0.92
    );
  }, [handleUploadSourceFile]);

  const handleClearSource = useCallback(async () => {
    setSourcePreviewUrl((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return null;
    });
    setSourceFaceDetected(null);
    setSourceMessage(null);
    try {
      await fetch(`/api/session/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
    } catch {
      // non-fatal
    }
  }, [sessionId]);

  // Stop recording cleanly
  const stopRecording = useCallback(() => {
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    }
    setIsRecording(false);
  }, []);

  // Connect WebSocket with exponential-backoff auto-reconnect
  const connectWebSocket = useCallback(() => {
    if (!shouldStreamRef.current) return;

    if (wsRef.current) {
      try {
        wsRef.current.onclose = null;
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const { enhance: enh, watermark: wm, largestOnly: lo } = settingsRef.current;
    const url = `${proto}//${window.location.host}/ws/${encodeURIComponent(
      sessionId
    )}?enhance=${enh}&watermark=${wm}&largest_only=${lo}`;

    const ws = new WebSocket(url);
    ws.binaryType = 'blob';
    wsRef.current = ws;

    ws.onopen = () => {
      reconnectAttemptRef.current = 0;
      inFlightRef.current = false;
      setWsConnected(true);
      setWsReconnecting(false);
    };

    ws.onmessage = async (event) => {
      if (typeof event.data === 'string') {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'status') {
            setHealth((prev) => (prev ? { ...prev, ...msg } : msg));
          }
        } catch {
          // ignore
        }
        return;
      }

      if (event.data instanceof Blob) {
        const now = performance.now();
        const rtt = Math.max(1, Math.round(now - frameSentAtRef.current));
        setLatencyMs(rtt);

        fpsTimestampsRef.current.push(now);
        const cutoff = now - 1000;
        while (fpsTimestampsRef.current.length > 0 && fpsTimestampsRef.current[0] < cutoff) {
          fpsTimestampsRef.current.shift();
        }
        setLiveFps(fpsTimestampsRef.current.length);

        try {
          const bitmap = await createImageBitmap(event.data);
          const canvas = outputCanvasRef.current;
          if (canvas) {
            if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
              canvas.width = bitmap.width;
              canvas.height = bitmap.height;
            }
            const ctx = canvas.getContext('2d');
            ctx?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            setHasOutputFrame(true);
          }
          bitmap.close();
        } catch {
          // ignore transient decode error
        } finally {
          inFlightRef.current = false;
          setIsProcessingFrame(false);
        }
      }
    };

    ws.onerror = () => {
      inFlightRef.current = false;
      setIsProcessingFrame(false);
    };

    ws.onclose = () => {
      wsRef.current = null;
      inFlightRef.current = false;
      setIsProcessingFrame(false);
      setWsConnected(false);

      if (shouldStreamRef.current) {
        setWsReconnecting(true);
        const attempt = reconnectAttemptRef.current;
        const delay = Math.min(5000, 1000 * Math.pow(2, attempt));
        reconnectAttemptRef.current = attempt + 1;
        reconnectTimerRef.current = window.setTimeout(() => {
          connectWebSocket();
        }, delay);
      }
    };
  }, [sessionId]);

  const stopCamera = useCallback(() => {
    shouldStreamRef.current = false;
    stopRecording();

    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.onclose = null;
      wsRef.current.close();
      wsRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }

    inFlightRef.current = false;
    setIsProcessingFrame(false);
    setWsConnected(false);
    setWsReconnecting(false);
    setCameraActive(false);
    setLiveFps(0);
    setLatencyMs(null);
  }, [stopRecording]);

  const startCamera = useCallback(
    async (deviceOverride?: string, resolutionOverride?: ResolutionKey) => {
      if (!consentConfirmed) {
        setConsentModalOpen(true);
        return;
      }

      setCameraError(null);
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError(
          'Your browser does not support webcam capture or requires HTTPS / localhost.'
        );
        return;
      }

      const activeRes = resolutionOverride ?? resolution;
      const dims = RESOLUTIONS[activeRes];
      const targetDevice = deviceOverride !== undefined ? deviceOverride : selectedDeviceId;

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            ...(targetDevice ? { deviceId: { exact: targetDevice } } : {}),
            width: { ideal: dims.width },
            height: { ideal: dims.height },
          },
        });

        mediaStreamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }

        shouldStreamRef.current = true;
        setCameraActive(true);
        refreshDevices();
        if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
          connectWebSocket();
        }
      } catch (err) {
        const msg =
          err instanceof DOMException && err.name === 'NotAllowedError'
            ? 'Camera permission was denied. Allow camera access in your browser site settings and retry.'
            : err instanceof DOMException && err.name === 'NotFoundError'
              ? 'No webcam was detected on this device.'
              : 'Could not open camera stream. Check if another app is using the webcam.';
        setCameraError(msg);
        setCameraActive(false);
      }
    },
    [consentConfirmed, resolution, selectedDeviceId, refreshDevices, connectWebSocket]
  );

  // Clean up camera/socket on unmount
  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  // Capture loop: draw webcam -> offscreen canvas -> JPEG(0.7) -> WS binary (drop if in flight)
  useEffect(() => {
    if (!cameraActive) return;

    if (!offscreenCanvasRef.current) {
      offscreenCanvasRef.current = document.createElement('canvas');
    }

    let rafId = 0;
    let lastCaptureAt = 0;

    const tick = (now: number) => {
      rafId = window.requestAnimationFrame(tick);

      const {
        targetFps: currentFps,
        resolution: currentRes,
        mirror: currentMirror,
      } = settingsRef.current;

      const intervalMs = 1000 / Math.max(1, currentFps);
      if (now - lastCaptureAt < intervalMs) return;

      const ws = wsRef.current;
      const video = videoRef.current;
      const offscreen = offscreenCanvasRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN || !video || !offscreen) return;
      if (video.readyState < 2 || video.videoWidth === 0) return;

      // Safety unstick if a response somehow vanished for > 15s
      if (inFlightRef.current && now - frameSentAtRef.current > 15000) {
        inFlightRef.current = false;
      }

      // Single frame in flight: drop frame if backend is still processing
      if (inFlightRef.current) return;

      lastCaptureAt = now;
      const dims = RESOLUTIONS[currentRes];
      if (offscreen.width !== dims.width || offscreen.height !== dims.height) {
        offscreen.width = dims.width;
        offscreen.height = dims.height;
      }

      const ctx = offscreen.getContext('2d');
      if (!ctx) return;

      ctx.save();
      if (currentMirror) {
        ctx.translate(offscreen.width, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(video, 0, 0, offscreen.width, offscreen.height);
      ctx.restore();

      inFlightRef.current = true;
      frameSentAtRef.current = performance.now();
      setIsProcessingFrame(true);

      offscreen.toBlob(
        (blob) => {
          if (
            !blob ||
            !shouldStreamRef.current ||
            !wsRef.current ||
            wsRef.current.readyState !== WebSocket.OPEN
          ) {
            inFlightRef.current = false;
            setIsProcessingFrame(false);
            return;
          }
          frameSentAtRef.current = performance.now();
          wsRef.current.send(blob);
        },
        'image/jpeg',
        0.7
      );
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [cameraActive]);

  const handleToggleCamera = () => {
    if (cameraActive) {
      stopCamera();
    } else {
      startCamera();
    }
  };

  const handleSelectDevice = (deviceId: string) => {
    setSelectedDeviceId(deviceId);
    if (cameraActive) {
      startCamera(deviceId, resolution);
    }
  };

  const handleSelectResolution = (nextRes: ResolutionKey) => {
    setResolution(nextRes);
    if (cameraActive) {
      startCamera(selectedDeviceId, nextRes);
    }
  };

  const handleToggleRecording = () => {
    if (isRecording) {
      stopRecording();
      return;
    }

    const canvas = outputCanvasRef.current;
    if (!canvas) return;

    try {
      const stream = canvas.captureStream(targetFps);
      const mimeCandidates = [
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm',
      ];
      const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      recordedChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const blob = new Blob(recordedChunksRef.current, {
          type: mimeType || 'video/webm',
        });
        if (blob.size > 0) {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `dnyf-facer-${new Date().toISOString().replace(/[:.]/g, '-')}.webm`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          window.setTimeout(() => URL.revokeObjectURL(url), 5000);
        }
        recordedChunksRef.current = [];
      };

      recorder.start(250);
      mediaRecorderRef.current = recorder;
      setRecordingSeconds(0);
      setIsRecording(true);
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setCameraError('Recording output is not supported in this browser.');
    }
  };

  const handleToggleUdpStreaming = async () => {
    if (udpStreaming) {
      try {
        await fetch('/api/stream/udp/stop', { method: 'POST' });
      } catch {}
      setUdpStreaming(false);
    } else {
      const dims = RESOLUTIONS[resolution];
      try {
        const res = await fetch('/api/stream/udp/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            destination: udpDestination,
            width: dims.width,
            height: dims.height,
            fps: targetFps,
          }),
        });
        const data = await res.json();
        if (data.ok) {
          setUdpStreaming(true);
        } else {
          window.alert(`Failed to start UDP stream: ${data.message || 'unknown error'}`);
        }
      } catch (err) {
        window.alert(`Failed to start UDP stream: ${err}`);
      }
    }
  };

  const handleConfirmConsent = () => {
    if (!consentChecked) return;
    setConsentConfirmed(true);
    setConsentModalOpen(false);
    try {
      localStorage.setItem(CONSENT_STORAGE_KEY, 'true');
    } catch {
      // ignore
    }
  };

  const connectionState: ConnectionPillState = useMemo(() => {
    if (isProcessingFrame || (cameraActive && wsConnected)) {
      return isProcessingFrame ? 'Processing' : 'Connected';
    }
    if (health?.ready && !wsReconnecting) {
      return 'Connected';
    }
    if (health && !health.ready && health.status !== 'error') {
      return 'Processing';
    }
    return 'Offline';
  }, [isProcessingFrame, cameraActive, wsConnected, health, wsReconnecting]);

  return (
    <div className="min-h-screen bg-[#090B0E] text-zinc-100 flex flex-col">
      <Header
        connectionState={connectionState}
        health={health}
        consentConfirmed={consentConfirmed}
        onOpenConsent={() => setConsentModalOpen(true)}
      />

      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-5 px-4 py-5 sm:px-6 lg:flex-row">
        <SourcePanel
          previewUrl={sourcePreviewUrl}
          faceDetected={sourceFaceDetected}
          statusMessage={sourceMessage}
          uploading={uploadingSource}
          cameraActive={cameraActive}
          modelsReady={Boolean(health?.ready)}
          onUploadFile={handleUploadSourceFile}
          onCaptureFromCamera={handleCaptureFromCamera}
          onClearSource={handleClearSource}
        />

        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <VideoWorkspace
            videoRef={videoRef}
            outputCanvasRef={outputCanvasRef}
            cameraActive={cameraActive}
            cameraError={cameraError}
            mirror={mirror}
            resolution={resolution}
            hasOutputFrame={hasOutputFrame}
            hasSourceFace={sourceFaceDetected === true}
            fps={liveFps}
            latencyMs={latencyMs}
            health={health}
            wsReconnecting={wsReconnecting}
            isRecording={isRecording}
            recordingSeconds={recordingSeconds}
            onRetryCamera={() => startCamera()}
          />

          <ControlBar
            cameraActive={cameraActive}
            consentConfirmed={consentConfirmed}
            devices={devices}
            selectedDeviceId={selectedDeviceId}
            mirror={mirror}
            resolution={resolution}
            targetFps={targetFps}
            enhance={enhance}
            watermark={watermark}
            largestOnly={largestOnly}
            isRecording={isRecording}
            canRecord={hasOutputFrame}
            udpDestination={udpDestination}
            udpStreaming={udpStreaming}
            onToggleCamera={handleToggleCamera}
            onSelectDevice={handleSelectDevice}
            onToggleMirror={() => setMirror((m) => !m)}
            onSelectResolution={handleSelectResolution}
            onChangeTargetFps={setTargetFps}
            onToggleEnhance={() => setEnhance((v) => !v)}
            onToggleWatermark={() => setWatermark((v) => !v)}
            onToggleLargestOnly={() => setLargestOnly((v) => !v)}
            onToggleRecording={handleToggleRecording}
            onUdpDestinationChange={setUdpDestination}
            onToggleUdpStreaming={handleToggleUdpStreaming}
          />
        </div>
      </main>

      <ConsentModal
        open={consentModalOpen}
        checked={consentChecked}
        onCheckedChange={setConsentChecked}
        onConfirm={handleConfirmConsent}
        onDismiss={() => setConsentModalOpen(false)}
        canDismiss={true}
      />
    </div>
  );
}
