import asyncio
import json
import logging
import os
import threading
import uuid
from contextlib import asynccontextmanager
from typing import Any, Dict, Optional

import httpx
import websockets
from fastapi import FastAPI, File, Form, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from engine import engine

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("dnyf.server")

REMOTE_INFERENCE_URL = os.getenv("INFERENCE_URL", "").strip().rstrip("/")


def _is_remote_mode() -> bool:
    return bool(REMOTE_INFERENCE_URL)


def _remote_ws_url(session_id: str, query_string: str) -> str:
    base = REMOTE_INFERENCE_URL
    if base.startswith("https://"):
        ws_base = "wss://" + base[len("https://") :]
    elif base.startswith("http://"):
        ws_base = "ws://" + base[len("http://") :]
    else:
        ws_base = "ws://" + base
    suffix = f"?{query_string}" if query_string else ""
    return f"{ws_base}/ws/{session_id}{suffix}"


async def _session_reaper_loop() -> None:
    while True:
        await asyncio.sleep(60)
        engine.cleanup_expired_sessions()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    reaper_task: Optional[asyncio.Task[Any]] = None
    if _is_remote_mode():
        logger.info("Running in remote GPU worker proxy mode -> %s", REMOTE_INFERENCE_URL)
    else:
        logger.info("Starting local model initialization thread")
        init_thread = threading.Thread(
            target=engine.initialize,
            name="dnyf-model-init",
            daemon=True,
        )
        init_thread.start()
        reaper_task = asyncio.create_task(_session_reaper_loop())

    try:
        yield
    finally:
        if reaper_task is not None:
            reaper_task.cancel()
        engine.shutdown()
        logger.info("DNYF Facer backend stopped cleanly")


app = FastAPI(
    title="DNYF Facer Inference Server",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
async def health() -> JSONResponse:
    if _is_remote_mode():
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.get(f"{REMOTE_INFERENCE_URL}/api/health")
                data = resp.json()
                data["proxied_via"] = REMOTE_INFERENCE_URL
                return JSONResponse(status_code=resp.status_code, content=data)
        except Exception as exc:
            logger.warning("Remote worker health check failed: %s", exc)
            return JSONResponse(
                status_code=503,
                content={
                    "status": "error",
                    "ready": False,
                    "progress": 0,
                    "message": f"Remote GPU worker unreachable: {exc}",
                    "provider": "REMOTE",
                    "error": str(exc),
                },
            )

    return JSONResponse(content=engine.get_health())


@app.post("/api/source")
async def upload_source(
    image: UploadFile = File(...),
    session_id: Optional[str] = Form(default=None),
    session_id_q: Optional[str] = Query(default=None, alias="session_id"),
) -> JSONResponse:
    sid = (session_id or session_id_q or "").strip() or str(uuid.uuid4())
    raw_bytes = await image.read()
    if not raw_bytes:
        return JSONResponse(
            status_code=400,
            content={
                "ok": False,
                "face_detected": False,
                "message": "Empty image payload",
            },
        )

    if len(raw_bytes) > 15 * 1024 * 1024:
        return JSONResponse(
            status_code=413,
            content={
                "ok": False,
                "face_detected": False,
                "message": "Source image exceeds 15 MB limit",
            },
        )

    if _is_remote_mode():
        try:
            async with httpx.AsyncClient(timeout=30.0) as client:
                files = {"image": (image.filename or "source.jpg", raw_bytes, image.content_type or "image/jpeg")}
                data = {"session_id": sid}
                resp = await client.post(f"{REMOTE_INFERENCE_URL}/api/source", files=files, data=data)
                return JSONResponse(status_code=resp.status_code, content=resp.json())
        except Exception as exc:
            logger.exception("Failed forwarding /api/source to remote worker")
            return JSONResponse(
                status_code=502,
                content={
                    "ok": False,
                    "face_detected": False,
                    "message": f"Remote GPU worker error: {exc}",
                },
            )

    loop = asyncio.get_running_loop()
    result = await loop.run_in_executor(
        engine.executor,
        engine.register_source_bytes,
        sid,
        raw_bytes,
    )
    return JSONResponse(content=result)


@app.delete("/api/session/{session_id}")
@app.post("/api/session/{session_id}/clear")
async def clear_session(session_id: str) -> JSONResponse:
    if _is_remote_mode():
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.delete(f"{REMOTE_INFERENCE_URL}/api/session/{session_id}")
                return JSONResponse(status_code=resp.status_code, content=resp.json())
        except Exception as exc:
            return JSONResponse(status_code=502, content={"ok": False, "message": str(exc)})

    cleared = engine.clear_session(session_id)
    return JSONResponse(content={"ok": True, "cleared": cleared, "session_id": session_id})


@app.post("/api/stream/udp/start")
async def start_udp_stream(body: Dict[str, Any]) -> JSONResponse:
    destination = str(body.get("destination", "udp://127.0.0.1:1234"))
    width = int(body.get("width", 640))
    height = int(body.get("height", 480))
    fps = int(body.get("fps", 25))
    res = engine.start_udp_stream(destination=destination, width=width, height=height, fps=fps)
    return JSONResponse(content=res)


@app.post("/api/stream/udp/stop")
async def stop_udp_stream() -> JSONResponse:
    res = engine.stop_udp_stream()
    return JSONResponse(content=res)


@app.get("/api/stream/udp/status")
async def get_udp_status() -> JSONResponse:
    return JSONResponse(content=engine.get_udp_status())


def _parse_bool(val: Optional[str], default: bool) -> bool:
    if val is None:
        return default
    return val.strip().lower() in {"1", "true", "yes", "on"}


@app.websocket("/ws/{session_id}")
async def websocket_swap(websocket: WebSocket, session_id: str) -> None:
    await websocket.accept()
    logger.info("WebSocket connected: session=%s", session_id)

    if _is_remote_mode():
        remote_url = _remote_ws_url(session_id, websocket.url.query)
        try:
            async with websockets.connect(remote_url, max_size=16 * 1024 * 1024) as remote_ws:
                async def client_to_remote() -> None:
                    while True:
                        msg = await websocket.receive()
                        if msg["type"] == "websocket.disconnect":
                            break
                        if msg.get("bytes") is not None:
                            await remote_ws.send(msg["bytes"])
                        elif msg.get("text") is not None:
                            await remote_ws.send(msg["text"])

                async def remote_to_client() -> None:
                    async for payload in remote_ws:
                        if isinstance(payload, (bytes, bytearray)):
                            await websocket.send_bytes(bytes(payload))
                        else:
                            await websocket.send_text(str(payload))

                await asyncio.gather(client_to_remote(), remote_to_client())
        except WebSocketDisconnect:
            logger.info("Client disconnected (remote proxy): session=%s", session_id)
        except Exception as exc:
            logger.warning("Remote WS relay closed for session=%s: %s", session_id, exc)
        return

    config: Dict[str, Any] = {
        "enhance": _parse_bool(websocket.query_params.get("enhance"), False),
        "watermark": _parse_bool(websocket.query_params.get("watermark"), True),
        "largest_only": _parse_bool(websocket.query_params.get("largest_only"), False),
    }

    loop = asyncio.get_running_loop()

    try:
        await websocket.send_text(
            json.dumps(
                {
                    "type": "status",
                    "ready": engine.is_ready(),
                    "status": engine.status,
                    "progress": engine.progress,
                    "message": engine.message,
                    "provider": engine.provider,
                }
            )
        )

        while True:
            message = await websocket.receive()
            msg_type = message.get("type")
            if msg_type == "websocket.disconnect":
                break

            if message.get("text") is not None:
                try:
                    payload = json.loads(message["text"])
                    if isinstance(payload, dict) and payload.get("type") == "config":
                        if "enhance" in payload:
                            config["enhance"] = bool(payload["enhance"])
                        if "watermark" in payload:
                            config["watermark"] = bool(payload["watermark"])
                        if "largest_only" in payload:
                            config["largest_only"] = bool(payload["largest_only"])
                except json.JSONDecodeError:
                    pass
                continue

            raw_bytes = message.get("bytes")
            if not raw_bytes:
                continue

            out_bytes, _swapped = await loop.run_in_executor(
                engine.executor,
                engine.process_frame_bytes,
                session_id,
                raw_bytes,
                bool(config["enhance"]),
                bool(config["watermark"]),
                bool(config["largest_only"]),
            )
            await websocket.send_bytes(out_bytes)

    except WebSocketDisconnect:
        logger.info("WebSocket disconnected: session=%s", session_id)
    except Exception:
        logger.exception("WebSocket error for session=%s", session_id)


if __name__ == "__main__":
    import uvicorn

    port = int(os.getenv("PORT", "8000"))
    uvicorn.run("main:app", host="0.0.0.0", port=port, log_level="info")
