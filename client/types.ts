export type ConnectionPillState = 'Connected' | 'Processing' | 'Offline';

export type ResolutionKey = '480p' | '720p';

export interface ResolutionConfig {
  label: ResolutionKey;
  width: number;
  height: number;
}

export const RESOLUTIONS: Record<ResolutionKey, ResolutionConfig> = {
  '480p': { label: '480p', width: 640, height: 480 },
  '720p': { label: '720p', width: 1280, height: 720 },
};

export interface HealthResponse {
  status: 'initializing' | 'downloading' | 'loading' | 'ready' | 'error';
  ready: boolean;
  progress: number;
  message: string;
  provider: string;
  swap_model?: string;
  gfpgan_loaded?: boolean;
  error?: string | null;
}

export interface SourceUploadResponse {
  ok: boolean;
  face_detected: boolean;
  session_id?: string;
  bbox?: number[];
  det_score?: number;
  message: string;
}

export interface CameraDevice {
  deviceId: string;
  label: string;
}
