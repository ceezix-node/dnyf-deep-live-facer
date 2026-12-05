import gc
import logging
import os
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, BinaryIO, Dict, List, Optional, Tuple

import cv2
import numpy as np
import onnx
import onnxruntime as ort
import requests
from insightface.app import FaceAnalysis
from insightface.app.common import Face
from insightface.model_zoo.inswapper import INSwapper
from insightface.utils import face_align
from onnx import numpy_helper
from PIL import Image, ImageDraw, ImageFont

logger = logging.getLogger("dnyf.engine")

PROJECT_ROOT = Path(__file__).resolve().parent.parent
MODELS_DIR = Path(os.getenv("MODELS_DIR", str(PROJECT_ROOT / "models")))

INSWAPPER_FP32_URL = os.getenv(
    "INSWAPPER_URL",
    "https://huggingface.co/hacksider/deep-live-cam/resolve/main/inswapper_128.onnx",
)
INSWAPPER_FP16_URL = os.getenv(
    "INSWAPPER_FP16_URL",
    "https://huggingface.co/hacksider/deep-live-cam/resolve/main/inswapper_128_fp16.onnx",
)
GFPGAN_URL = os.getenv(
    "GFPGAN_URL",
    "https://huggingface.co/hacksider/deep-live-cam/resolve/main/GFPGANv1.4.onnx",
)

SESSION_TTL_SECONDS = 30 * 60


def _total_ram_gb() -> float:
    try:
        with open("/proc/meminfo", "r", encoding="utf-8") as f:
            for line in f:
                if line.startswith("MemTotal:"):
                    kb = int(line.split()[1])
                    return kb / (1024.0 * 1024.0)
    except OSError:
        pass
    return 8.0


def _read_varint(f: BinaryIO) -> Optional[int]:
    shift = 0
    result = 0
    while True:
        b = f.read(1)
        if not b:
            return None
        byte = b[0]
        result |= (byte & 0x7F) << shift
        if not (byte & 0x80):
            return result
        shift += 7


def _skip_protobuf_field(f: BinaryIO, wire_type: int) -> None:
    if wire_type == 0:
        _read_varint(f)
    elif wire_type == 1:
        f.seek(8, os.SEEK_CUR)
    elif wire_type == 2:
        length = _read_varint(f)
        if length is not None:
            f.seek(length, os.SEEK_CUR)
    elif wire_type == 5:
        f.seek(4, os.SEEK_CUR)
    else:
        raise ValueError(f"Unsupported protobuf wire type: {wire_type}")


def _extract_last_initializer_emap(onnx_path: Path) -> np.ndarray:
    """
    Stream-scan an ONNX file without loading the full model protobuf into RAM.
    Finds the final GraphProto.initializer (emap) and decodes only that ~1MB TensorProto.
    """
    last_init_span: Optional[Tuple[int, int]] = None
    with open(onnx_path, "rb") as f:
        file_size = os.path.getsize(onnx_path)
        while f.tell() < file_size:
            tag = _read_varint(f)
            if tag is None:
                break
            field_num = tag >> 3
            wire_type = tag & 0x07
            if field_num == 7 and wire_type == 2:
                graph_len = _read_varint(f)
                if graph_len is None:
                    break
                graph_end = f.tell() + graph_len
                while f.tell() < graph_end:
                    gtag = _read_varint(f)
                    if gtag is None:
                        break
                    gfield = gtag >> 3
                    gwire = gtag & 0x07
                    if gfield == 5 and gwire == 2:
                        init_len = _read_varint(f)
                        if init_len is None:
                            break
                        start = f.tell()
                        last_init_span = (start, init_len)
                        f.seek(init_len, os.SEEK_CUR)
                    else:
                        _skip_protobuf_field(f, gwire)
                break
            else:
                _skip_protobuf_field(f, wire_type)

        if last_init_span is None:
            raise RuntimeError(f"Could not locate graph initializer (emap) in {onnx_path.name}")

        start, length = last_init_span
        f.seek(start)
        tensor_bytes = f.read(length)

    tp = onnx.TensorProto()
    tp.ParseFromString(tensor_bytes)
    return numpy_helper.to_array(tp).copy()


@dataclass
class SessionData:
    session_id: str
    source_face: Any
    bbox: List[float]
    det_score: float
    created_at: float = field(default_factory=time.time)
    last_active: float = field(default_factory=time.time)


class FaceSwapEngine:
    """Singleton face detection, swapping, and optional GFPGAN enhancement engine."""

    def __init__(self) -> None:
        self._init_lock = threading.Lock()
        self._gfpgan_lock = threading.Lock()
        self._sessions_lock = threading.Lock()
        self._sessions: Dict[str, SessionData] = {}
        self._executor = ThreadPoolExecutor(
            max_workers=int(os.getenv("ENGINE_WORKERS", "2")),
            thread_name_prefix="dnyf-swap",
        )

        self.face_analyser: Optional[FaceAnalysis] = None
        self.swapper: Optional[INSwapper] = None
        self.enhancer_session: Optional[ort.InferenceSession] = None

        self.status: str = "initializing"
        self.progress: int = 0
        self.message: str = "Starting inference engine..."
        self.provider: str = "CPU"
        self.available_providers: List[str] = ort.get_available_providers()
        self.swap_model_name: str = "inswapper_128.onnx"
        self.error: Optional[str] = None

        # UDP Streamer fields
        self.udp_process: Optional[subprocess.Popen] = None
        self.udp_destination: str = "udp://127.0.0.1:1234"
        self.udp_frames_sent: int = 0

        self._watermark_cache: Dict[Tuple[int, int], Tuple[np.ndarray, np.ndarray]] = {}

    def _select_providers(self) -> List[str]:
        available = ort.get_available_providers()
        self.available_providers = available
        if "CUDAExecutionProvider" in available:
            self.provider = "CUDA"
            return ["CUDAExecutionProvider", "CPUExecutionProvider"]
        self.provider = "CPU"
        return ["CPUExecutionProvider"]

    def _make_session_options(self) -> ort.SessionOptions:
        opts = ort.SessionOptions()
        opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC
        opts.enable_cpu_mem_arena = False
        opts.enable_mem_pattern = False
        if self.provider == "CPU":
            cpu_count = os.cpu_count() or 2
            opts.intra_op_num_threads = max(1, min(4, cpu_count))
            opts.inter_op_num_threads = 1
        return opts

    def _resolve_inswapper_target(self) -> Tuple[Path, str, str]:
        fp32_path = MODELS_DIR / "inswapper_128.onnx"
        fp16_path = MODELS_DIR / "inswapper_128_fp16.onnx"
        pref = os.getenv("INSWAPPER_PRECISION", "auto").strip().lower()

        if pref == "fp32":
            return fp32_path, INSWAPPER_FP32_URL, "inswapper_128.onnx"
        if pref == "fp16":
            return fp16_path, INSWAPPER_FP16_URL, "inswapper_128_fp16.onnx"

        if fp32_path.exists() and fp32_path.stat().st_size > 1_000_000:
            return fp32_path, INSWAPPER_FP32_URL, "inswapper_128.onnx"
        if fp16_path.exists() and fp16_path.stat().st_size > 1_000_000:
            return fp16_path, INSWAPPER_FP16_URL, "inswapper_128_fp16.onnx"

        if _total_ram_gb() < 7.0:
            return fp16_path, INSWAPPER_FP16_URL, "inswapper_128_fp16.onnx"
        return fp32_path, INSWAPPER_FP32_URL, "inswapper_128.onnx"

    def _load_inswapper_low_mem(self, inswapper_path: Path, providers: List[str]) -> INSwapper:
        emap_cache = inswapper_path.with_suffix(".emap.npy")
        if not emap_cache.exists():
            logger.info("Extracting emap matrix from %s...", inswapper_path.name)
            emap = _extract_last_initializer_emap(inswapper_path)
            np.save(str(emap_cache), emap)
            del emap
            gc.collect()

        session = ort.InferenceSession(
            str(inswapper_path),
            sess_options=self._make_session_options(),
            providers=providers,
        )
        swapper = INSwapper(model_file=str(inswapper_path), session=session)
        swapper.emap = np.load(str(emap_cache))
        return swapper

    def _download_file(self, url: str, dest: Path, label: str, base_pct: int, span_pct: int) -> None:
        if dest.exists() and dest.stat().st_size > 1_000_000:
            logger.info("Model already present: %s", dest)
            return

        dest.parent.mkdir(parents=True, exist_ok=True)
        tmp_dest = dest.with_suffix(dest.suffix + ".part")
        logger.info("Downloading %s from %s -> %s", label, url, dest)
        self.status = "downloading"
        self.message = f"Downloading {label}..."

        with requests.get(url, stream=True, timeout=60) as resp:
            resp.raise_for_status()
            total = int(resp.headers.get("content-length", 0))
            downloaded = 0
            last_log_pct = -1
            with open(tmp_dest, "wb") as f:
                for chunk in resp.iter_content(chunk_size=1024 * 512):
                    if not chunk:
                        continue
                    f.write(chunk)
                    downloaded += len(chunk)
                    if total > 0:
                        frac = min(1.0, downloaded / total)
                        pct = int(frac * 100)
                        self.progress = min(99, base_pct + int(frac * span_pct))
                        if pct >= last_log_pct + 10:
                            last_log_pct = pct
                            mb_done = downloaded / (1024 * 1024)
                            mb_tot = total / (1024 * 1024)
                            self.message = f"Downloading {label} ({mb_done:.0f}/{mb_tot:.0f} MB)"
                            logger.info("%s", self.message)
        tmp_dest.replace(dest)
        logger.info("Finished downloading %s", dest)

    def initialize(self) -> None:
        with self._init_lock:
            if self.status == "ready":
                return
            try:
                MODELS_DIR.mkdir(parents=True, exist_ok=True)
                providers = self._select_providers()
                logger.info(
                    "Initializing DNYF Facer engine (providers=%s, total_ram=%.1f GB)",
                    providers,
                    _total_ram_gb(),
                )

                self.status = "downloading"
                self.progress = 5
                self.message = "Preparing buffalo_l face detector..."

                insightface_root = MODELS_DIR.parent
                self.face_analyser = FaceAnalysis(
                    name="buffalo_l",
                    root=str(insightface_root),
                    providers=providers,
                    allowed_modules=["detection", "recognition"],
                )
                self.status = "loading"
                self.progress = 35
                self.message = "Loading buffalo_l face detector..."
                det_size = (640, 640) if self.provider == "CUDA" else (320, 320)
                ctx_id = 0 if self.provider == "CUDA" else -1
                self.face_analyser.prepare(ctx_id=ctx_id, det_size=det_size)

                inswapper_path, inswapper_url, inswapper_label = self._resolve_inswapper_target()
                self.swap_model_name = inswapper_label
                self._download_file(
                    inswapper_url,
                    inswapper_path,
                    inswapper_label,
                    base_pct=40,
                    span_pct=45,
                )

                self.status = "loading"
                self.progress = 88
                self.message = f"Loading {inswapper_label} swap model..."
                self.swapper = self._load_inswapper_low_mem(inswapper_path, providers)

                if os.getenv("PRELOAD_GFPGAN", "0") == "1":
                    self._ensure_gfpgan_loaded()

                self.status = "ready"
                self.progress = 100
                self.message = f"Models ready ({self.provider})"
                self.error = None
                logger.info("DNYF Facer engine ready (provider=%s, model=%s)", self.provider, inswapper_label)
            except Exception as exc:
                self.status = "error"
                self.error = str(exc)
                self.message = f"Model initialization failed: {exc}"
                logger.exception("Failed to initialize DNYF Facer engine")

    def _ensure_gfpgan_loaded(self) -> Optional[ort.InferenceSession]:
        if self.enhancer_session is not None:
            return self.enhancer_session
        with self._gfpgan_lock:
            if self.enhancer_session is not None:
                return self.enhancer_session
            gfpgan_path = MODELS_DIR / "GFPGANv1.4.onnx"
            if not gfpgan_path.exists():
                prev_status = self.status
                prev_msg = self.message
                try:
                    self._download_file(
                        GFPGAN_URL,
                        gfpgan_path,
                        "GFPGANv1.4.onnx",
                        base_pct=85,
                        span_pct=14,
                    )
                finally:
                    self.status = prev_status if prev_status == "ready" else "ready"
                    self.message = prev_msg if prev_status == "ready" else f"Models ready ({self.provider})"
                    self.progress = 100
            providers = self._select_providers()
            logger.info("Loading GFPGANv1.4.onnx with providers=%s", providers)
            self.enhancer_session = ort.InferenceSession(
                str(gfpgan_path),
                sess_options=self._make_session_options(),
                providers=providers,
            )
            return self.enhancer_session

    def is_ready(self) -> bool:
        return (
            self.status == "ready"
            and self.face_analyser is not None
            and self.swapper is not None
        )

    def get_health(self) -> Dict[str, Any]:
        return {
            "status": self.status,
            "ready": self.is_ready(),
            "progress": self.progress,
            "message": self.message,
            "provider": self.provider,
            "available_providers": self.available_providers,
            "swap_model": self.swap_model_name,
            "gfpgan_loaded": self.enhancer_session is not None,
            "active_sessions": self.session_count(),
            "udp_stream": self.get_udp_status(),
            "error": self.error,
        }

    def start_udp_stream(
        self,
        destination: str = "udp://127.0.0.1:1234",
        width: int = 640,
        height: int = 480,
        fps: int = 25,
    ) -> Dict[str, Any]:
        with self._init_lock:
            if self.udp_process is not None:
                self.stop_udp_stream()
            self.udp_destination = destination
            self.udp_frames_sent = 0
            cmd = [
                "ffmpeg",
                "-y",
                "-f",
                "rawvideo",
                "-vcodec",
                "rawvideo",
                "-pix_fmt",
                "bgr24",
                "-s",
                f"{width}x{height}",
                "-r",
                str(fps),
                "-i",
                "-",
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-tune",
                "zerolatency",
                "-f",
                "mpegts",
                destination,
            ]
            try:
                self.udp_process = subprocess.Popen(
                    cmd,
                    stdin=subprocess.PIPE,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                logger.info(
                    "Started MPEG-TS UDP stream -> %s (%dx%d @ %dfps)",
                    destination,
                    width,
                    height,
                    fps,
                )
                return {"ok": True, "destination": destination, "status": "streaming"}
            except Exception as exc:
                logger.exception("Failed to start ffmpeg MPEG-TS UDP stream")
                self.udp_process = None
                return {"ok": False, "message": str(exc)}

    def push_udp_frame(self, frame_bgr: np.ndarray) -> None:
        proc = self.udp_process
        if proc is None or proc.stdin is None:
            return
        try:
            h, w = frame_bgr.shape[:2]
            # Resize if dimensions differ slightly
            if (w, h) != (640, 480):
                # Note: ffmpeg expects fixed width/height initialized in start_udp_stream
                pass
            proc.stdin.write(frame_bgr.tobytes())
            proc.stdin.flush()
            self.udp_frames_sent += 1
        except Exception:
            self.stop_udp_stream()

    def stop_udp_stream(self) -> Dict[str, Any]:
        with self._init_lock:
            proc = self.udp_process
            self.udp_process = None
            if proc is not None:
                try:
                    if proc.stdin:
                        proc.stdin.close()
                    proc.terminate()
                    proc.wait(timeout=2)
                except Exception:
                    try:
                        proc.kill()
                    except Exception:
                        pass
                logger.info("Stopped MPEG-TS UDP stream (sent %d frames)", self.udp_frames_sent)
            return {"ok": True, "frames_sent": self.udp_frames_sent}

    def get_udp_status(self) -> Dict[str, Any]:
        active = self.udp_process is not None and self.udp_process.poll() is None
        if not active and self.udp_process is not None:
            self.udp_process = None
        return {
            "active": active,
            "destination": self.udp_destination,
            "frames_sent": self.udp_frames_sent,
        }

    def session_count(self) -> int:
        with self._sessions_lock:
            return len(self._sessions)

    def cleanup_expired_sessions(self) -> int:
        now = time.time()
        removed = 0
        with self._sessions_lock:
            expired = [
                sid
                for sid, s in self._sessions.items()
                if now - s.last_active > SESSION_TTL_SECONDS
            ]
            for sid in expired:
                del self._sessions[sid]
                removed += 1
        if removed:
            logger.info("Cleared %d expired session(s)", removed)
        return removed

    def clear_session(self, session_id: str) -> bool:
        with self._sessions_lock:
            existed = session_id in self._sessions
            self._sessions.pop(session_id, None)
        if existed:
            logger.info("Cleared in-memory session %s", session_id)
        return existed

    def clear_all_sessions(self) -> None:
        with self._sessions_lock:
            self._sessions.clear()
        logger.info("Cleared all in-memory sessions")

    @staticmethod
    def _largest_face(faces: List[Any]) -> Optional[Any]:
        if not faces:
            return None
        return max(
            faces,
            key=lambda f: max(0.0, float(f.bbox[2] - f.bbox[0]))
            * max(0.0, float(f.bbox[3] - f.bbox[1])),
        )

    def register_source_bytes(self, session_id: str, image_bytes: bytes) -> Dict[str, Any]:
        if not self.is_ready():
            return {
                "ok": False,
                "face_detected": False,
                "message": self.message or "Models are still loading",
                "status": self.status,
            }

        arr = np.frombuffer(image_bytes, dtype=np.uint8)
        img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if img is None:
            return {
                "ok": False,
                "face_detected": False,
                "message": "Invalid or unsupported image format",
            }

        h, w = img.shape[:2]
        max_dim = max(h, w)
        if max_dim > 1600:
            scale = 1600.0 / max_dim
            img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)

        assert self.face_analyser is not None
        faces = self.face_analyser.get(img)
        largest = self._largest_face(faces)
        if largest is None:
            return {
                "ok": False,
                "face_detected": False,
                "message": "No face found in the provided image",
            }

        bbox = [round(float(x), 1) for x in largest.bbox]
        det_score = round(float(getattr(largest, "det_score", 1.0)), 4)

        with self._sessions_lock:
            self._sessions[session_id] = SessionData(
                session_id=session_id,
                source_face=largest,
                bbox=bbox,
                det_score=det_score,
            )

        logger.info(
            "Registered source face for session=%s (score=%.3f, total_faces=%d)",
            session_id,
            det_score,
            len(faces),
        )
        return {
            "ok": True,
            "face_detected": True,
            "session_id": session_id,
            "bbox": bbox,
            "det_score": det_score,
            "message": "Face detected",
        }

    def _get_source_face(self, session_id: str) -> Optional[Any]:
        with self._sessions_lock:
            session = self._sessions.get(session_id)
            if session is None:
                return None
            session.last_active = time.time()
            return session.source_face

    def _enhance_face_gfpgan(self, frame_bgr: np.ndarray, face: Any) -> np.ndarray:
        session = self._ensure_gfpgan_loaded()
        if session is None or getattr(face, "kps", None) is None:
            return frame_bgr

        aligned, matrix = face_align.norm_crop2(frame_bgr, face.kps, image_size=512)
        rgb = cv2.cvtColor(aligned, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
        normed = (rgb - 0.5) / 0.5
        inp = np.transpose(normed, (2, 0, 1))[np.newaxis, ...].astype(np.float32)

        input_name = session.get_inputs()[0].name
        output_name = session.get_outputs()[0].name
        out = session.run([output_name], {input_name: inp})[0]

        restored = np.squeeze(out, axis=0)
        restored = np.clip((np.transpose(restored, (1, 2, 0)) * 0.5 + 0.5) * 255.0, 0, 255).astype(
            np.uint8
        )
        restored_bgr = cv2.cvtColor(restored, cv2.COLOR_RGB2BGR)

        h, w = frame_bgr.shape[:2]
        inv_matrix = cv2.invertAffineTransform(matrix)
        warped_face = cv2.warpAffine(
            restored_bgr, inv_matrix, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT
        )

        mask = np.zeros((512, 512), dtype=np.float32)
        cv2.rectangle(mask, (24, 24), (488, 488), (1.0,), -1)
        mask = cv2.GaussianBlur(mask, (41, 41), 15)
        warped_mask = cv2.warpAffine(mask, inv_matrix, (w, h), flags=cv2.INTER_LINEAR)[..., np.newaxis]

        blended = frame_bgr.astype(np.float32) * (1.0 - warped_mask) + warped_face.astype(
            np.float32
        ) * warped_mask
        return np.clip(blended, 0, 255).astype(np.uint8)

    def _get_watermark_layer(self, width: int, height: int) -> Tuple[np.ndarray, np.ndarray]:
        key = (width, height)
        cached = self._watermark_cache.get(key)
        if cached is not None:
            return cached

        text = "AI-generated · DNYF Facer"
        font_size = max(12, min(18, int(round(height * 0.024))))
        font: Any
        try:
            font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", font_size)
        except OSError:
            font = ImageFont.load_default()

        dummy = Image.new("RGBA", (1, 1), (0, 0, 0, 0))
        d = ImageDraw.Draw(dummy)
        bbox = d.textbbox((0, 0), text, font=font)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]

        pad_x = 10
        pad_y = 6
        box_w = tw + pad_x * 2
        box_h = th + pad_y * 2
        margin = max(10, int(round(width * 0.015)))

        overlay = Image.new("RGBA", (width, height), (0, 0, 0, 0))
        draw = ImageDraw.Draw(overlay)
        x1 = max(0, width - box_w - margin)
        y1 = max(0, height - box_h - margin)
        x2 = min(width, x1 + box_w)
        y2 = min(height, y1 + box_h)

        draw.rounded_rectangle([x1, y1, x2, y2], radius=6, fill=(10, 12, 16, 168))
        draw.text((x1 + pad_x, y1 + pad_y - bbox[1]), text, font=font, fill=(241, 245, 249, 235))

        rgba = np.array(overlay, dtype=np.uint8)
        bgr = cv2.cvtColor(rgba[:, :, :3], cv2.COLOR_RGB2BGR).astype(np.float32)
        alpha = (rgba[:, :, 3:4].astype(np.float32)) / 255.0

        if len(self._watermark_cache) > 8:
            self._watermark_cache.clear()
        self._watermark_cache[key] = (bgr, alpha)
        return bgr, alpha

    def _apply_watermark(self, frame_bgr: np.ndarray) -> np.ndarray:
        h, w = frame_bgr.shape[:2]
        wm_bgr, wm_alpha = self._get_watermark_layer(w, h)
        out = frame_bgr.astype(np.float32) * (1.0 - wm_alpha) + wm_bgr * wm_alpha
        return np.clip(out, 0, 255).astype(np.uint8)

    def _detect_target_faces(self, frame_bgr: np.ndarray) -> List[Face]:
        assert self.face_analyser is not None
        bboxes, kpss = self.face_analyser.det_model.detect(frame_bgr, max_num=0, metric="default")
        if bboxes is None or bboxes.shape[0] == 0:
            return []
        faces: List[Face] = []
        for i in range(bboxes.shape[0]):
            bbox = bboxes[i, 0:4]
            det_score = float(bboxes[i, 4])
            kps = kpss[i] if kpss is not None else None
            faces.append(Face(bbox=bbox, kps=kps, det_score=det_score))
        return faces

    def process_frame_bytes(
        self,
        session_id: str,
        jpeg_bytes: bytes,
        enhance: bool = False,
        watermark: bool = True,
        largest_only: bool = False,
        jpeg_quality: int = 85,
    ) -> Tuple[bytes, int]:
        """Process a single JPEG frame in memory and return (output_jpeg_bytes, swapped_count)."""
        arr = np.frombuffer(jpeg_bytes, dtype=np.uint8)
        frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if frame is None:
            return jpeg_bytes, 0

        swapped_count = 0
        source_face = self._get_source_face(session_id)

        if self.is_ready() and source_face is not None:
            assert self.swapper is not None
            target_faces = self._detect_target_faces(frame)
            if target_faces:
                if largest_only:
                    largest = self._largest_face(target_faces)
                    faces_to_swap = [largest] if largest is not None else []
                else:
                    faces_to_swap = target_faces

                for target_face in faces_to_swap:
                    frame = self.swapper.get(frame, target_face, source_face, paste_back=True)
                    swapped_count += 1
                    if enhance:
                        frame = self._enhance_face_gfpgan(frame, target_face)

        if watermark:
            frame = self._apply_watermark(frame)

        # Push to MPEG-TS UDP streamer if active
        if self.udp_process is not None and self.udp_process.poll() is None:
            self.push_udp_frame(frame)

        ok, encoded = cv2.imencode(
            ".jpg",
            frame,
            [int(cv2.IMWRITE_JPEG_QUALITY), jpeg_quality],
        )
        if not ok:
            return jpeg_bytes, swapped_count
        return encoded.tobytes(), swapped_count

    @property
    def executor(self) -> ThreadPoolExecutor:
        return self._executor

    def shutdown(self) -> None:
        self.stop_udp_stream()
        self.clear_all_sessions()
        self._executor.shutdown(wait=False, cancel_futures=True)


engine = FaceSwapEngine()
