import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';

const ROOT = process.cwd();
const SERVER_DIR = path.join(ROOT, 'server');
const VENV_DIR = path.join(SERVER_DIR, '.venv');
const VENV_PYTHON = path.join(VENV_DIR, 'bin', 'python');
const VENV_UVICORN = path.join(VENV_DIR, 'bin', 'uvicorn');

function downloadFile(url, dest) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    https.get(url, (response) => {
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        file.close();
        try { fs.unlinkSync(dest); } catch {}
        return downloadFile(response.headers.location, dest).then(resolve, reject);
      }
      if (response.statusCode !== 200) {
        reject(new Error(`Failed to get '${url}' (status ${response.statusCode})`));
        return;
      }
      response.pipe(file);
      file.on('finish', () => {
        file.close(resolve);
      });
    }).on('error', (err) => {
      file.close();
      try { fs.unlinkSync(dest); } catch {}
      reject(err);
    });
  });
}

async function ensurePythonEnvironment() {
  if (!fs.existsSync(VENV_UVICORN)) {
    console.log('[dnyf] Setting up Python virtual environment and installing backend requirements...');
    try {
      if (!fs.existsSync(VENV_DIR)) {
        execSync('python3 -m venv server/.venv', { cwd: ROOT, stdio: 'inherit' });
      }
      const getPipPath = path.join(SERVER_DIR, 'get-pip.py');
      if (!fs.existsSync(getPipPath)) {
        await downloadFile('https://bootstrap.pypa.io/get-pip.py', getPipPath);
      }
      execSync(`${VENV_PYTHON} server/get-pip.py -q`, { cwd: ROOT, stdio: 'inherit' });
      execSync(`${VENV_PYTHON} -m pip install --no-cache-dir -r server/requirements.txt`, {
        cwd: ROOT,
        stdio: 'inherit',
      });
      try { fs.unlinkSync(getPipPath); } catch {}
      console.log('[dnyf] Python environment ready.');
    } catch (err) {
      console.error('[dnyf] Error setting up Python environment:', err);
    }
  }
}

async function main() {
  const inferenceUrl = (process.env.INFERENCE_URL || '').trim();
  const backendPort = 8000;

  const children = [];
  let shuttingDown = false;

  const shutdown = (code = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    for (const child of children) {
      if (!child.killed) {
        child.kill('SIGTERM');
      }
    }
    setTimeout(() => process.exit(code), 300);
  };

  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));

  if (!inferenceUrl) {
    await ensurePythonEnvironment();
    const pythonBin = fs.existsSync(VENV_PYTHON) ? VENV_PYTHON : 'python3';
    console.log(`[dnyf] Starting FastAPI backend on port ${backendPort}`);

    const pyProc = spawn(
      pythonBin,
      ['-m', 'uvicorn', 'main:app', '--host', '0.0.0.0', '--port', String(backendPort)],
      {
        cwd: SERVER_DIR,
        stdio: 'inherit',
        env: { ...process.env, PORT: String(backendPort) },
      }
    );

    pyProc.on('exit', (code) => {
      if (!shuttingDown) {
        console.error(`[dnyf] Backend exited with code ${code}`);
        shutdown(code ?? 1);
      }
    });
    children.push(pyProc);
  } else {
    console.log(`[dnyf] Using remote inference worker INFERENCE_URL=${inferenceUrl}`);
  }

  const viteBin = path.join(ROOT, 'node_modules', '.bin', 'vite');
  const forwardedArgs = process.argv.slice(2);
  const viteArgs = forwardedArgs.length > 0 ? forwardedArgs : ['--port=3000', '--host=0.0.0.0'];

  const viteProc = spawn(viteBin, viteArgs, {
    cwd: ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      BACKEND_PORT: String(backendPort),
    },
  });

  viteProc.on('exit', (code) => {
    if (!shuttingDown) {
      shutdown(code ?? 0);
    }
  });
  children.push(viteProc);
}

main().catch((err) => {
  console.error('[dnyf] Failed to launch:', err);
  process.exit(1);
});
