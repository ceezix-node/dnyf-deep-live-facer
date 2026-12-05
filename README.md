# DNYF Facer

Real-time AI face swap studio built with **React + Vite + Tailwind CSS** and **Python FastAPI + InsightFace + ONNX Runtime**.

All webcam frames and source face embeddings are held strictly in volatile memory for the duration of the session and are never written to disk.

---

## Project Layout

- `/client` — React + TypeScript + Tailwind frontend (webcam capture, offscreen JPEG encoder, single-frame-in-flight WebSocket streamer, `MediaRecorder` WebM export, consent gate)
- `/server` — Python FastAPI backend (`main.py`, `engine.py`, `requirements.txt`) with `buffalo_l` detection, `inswapper_128` swapping, optional `GFPGANv1.4.onnx` enhancement, and `"AI-generated · DNYF Facer"` watermark overlay
- `/models` — Auto-downloaded ONNX models (`buffalo_l`, `inswapper_128.onnx` / `inswapper_128_fp16.onnx`, and `GFPGANv1.4.onnx` when enabled)
- `dev-runner.mjs` / `run.sh` — Single-command launcher that starts both the FastAPI inference server (port `8000`) and Vite dev server (port `3000`)

---

## Quick Setup & Run

### 1. Prerequisites

- **Node.js** 18+
- **Python** 3.10 or 3.11+

### 2. Install Dependencies

```bash
# Install frontend dependencies
npm install

# Create Python virtual environment and install backend dependencies
python3 -m venv server/.venv
source server/.venv/bin/activate
pip install -r server/requirements.txt
```

> **NVIDIA CUDA GPU Acceleration (optional, recommended for 30+ FPS):**
> Replace `onnxruntime` with `onnxruntime-gpu` inside `server/.venv`:
> ```bash
> pip uninstall -y onnxruntime
> pip install onnxruntime-gpu
> ```
> On startup, `engine.py` automatically selects `CUDAExecutionProvider` when available and falls back to `CPUExecutionProvider` otherwise.

### 3. Single Run Command (Starts Backend + Frontend)

```bash
npm run dev
```

Or use the convenience script (installs any missing dependencies first):

```bash
./run.sh
```

- Frontend opens at **http://localhost:3000**
- FastAPI inference server runs on **http://localhost:8000** (Vite proxies `/api/*` and `/ws/*` to it automatically)
- On first startup, the backend downloads `buffalo_l` and `inswapper_128` into `/models`.

---

## Using a Remote GPU Worker (`INFERENCE_URL`)

You can run the lightweight frontend locally (or on a small cloud instance) while offloading all InsightFace / GFPGAN inference to a remote GPU machine:

1. **Start the inference worker on your GPU machine** (with `onnxruntime-gpu` installed):
   ```bash
   cd server
   uvicorn main:app --host 0.0.0.0 --port 8000
   ```
   Expose port `8000` over HTTPS/WSS (for example via reverse proxy, Cloudflare Tunnel, or RunPod/Modal proxy).

2. **Point your local app at the remote GPU worker** using `INFERENCE_URL`:
   ```bash
   INFERENCE_URL="https://your-gpu-worker.example.com" npm run dev
   ```
   - When `INFERENCE_URL` is set, Vite proxies `/api/*` and `/ws/*` directly to your remote GPU worker without booting local ONNX models.
   - You can also pass `INFERENCE_URL` directly to the FastAPI backend (`INFERENCE_URL="https://your-gpu-worker.example.com" uvicorn main:app --port 8000`) to run the local FastAPI process as an HTTP + WebSocket relay.

---

## API Endpoints

| Endpoint | Description |
| --- | --- |
| `GET /api/health` | Returns model readiness, loading progress (`0–100`), and active execution provider (`CPU` or `CUDA`). |
| `POST /api/source` | Accepts multipart `image` + `session_id`, detects the largest face, stores its embedding in memory, and returns `face_detected`. |
| `DELETE /api/session/{session_id}` | Clears the stored source embedding for a session from memory. |
| `WS /ws/{session_id}` | Accepts binary JPEG frames and JSON `config` updates (`enhance`, `watermark`, `largest_only`), returns processed JPEG frames. |
