#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

if [ ! -d "node_modules" ]; then
  npm install
fi

if [ -z "${INFERENCE_URL:-}" ] && [ ! -d "server/.venv" ]; then
  echo "[dnyf] Creating Python virtual environment in server/.venv..."
  python3 -m venv server/.venv
  server/.venv/bin/pip install --upgrade pip
  server/.venv/bin/pip install -r server/requirements.txt
fi

exec npm run dev
