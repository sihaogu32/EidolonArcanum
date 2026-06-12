const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const http = require('http');
const path = require('path');

const DEFAULT_VOICE_ID = 'JBFqnCBsd6RMkjVDRZzb';
const DEFAULT_MODEL_ID = 'eleven_multilingual_v2';
const DEFAULT_STT_MODEL_ID = 'scribe_v2';

let mainWindow = null;
let ttsServer = null;
let ttsPort = 0;

function loadDotEnv() {
  const envPath = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(envPath)) return;

  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
  });
  res.end(JSON.stringify(payload));
}

async function readRequestBody(req, limit = 64 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('request body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readRequestBuffer(req, limit = 25 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('request body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function createElevenLabsSpeech(text, voiceId) {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) {
    const err = new Error('missing ELEVENLABS_API_KEY');
    err.statusCode = 401;
    throw err;
  }

  const chosenVoice = voiceId || process.env.ELEVENLABS_VOICE_ID || DEFAULT_VOICE_ID;
  const modelId = process.env.ELEVENLABS_MODEL_ID || DEFAULT_MODEL_ID;
  const url = new URL(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(chosenVoice)}`);
  url.searchParams.set('output_format', process.env.ELEVENLABS_OUTPUT_FORMAT || 'mp3_44100_128');

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'xi-api-key': apiKey,
    },
    body: JSON.stringify({
      text,
      model_id: modelId,
      language_code: process.env.ELEVENLABS_LANGUAGE_CODE || 'zh',
      voice_settings: {
        stability: Number(process.env.ELEVENLABS_STABILITY || 0.45),
        similarity_boost: Number(process.env.ELEVENLABS_SIMILARITY_BOOST || 0.75),
      },
    }),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    const err = new Error(`ElevenLabs TTS failed: ${response.status} ${detail.slice(0, 200)}`);
    err.statusCode = response.status;
    throw err;
  }

  return Buffer.from(await response.arrayBuffer());
}

async function createElevenLabsTranscript(audioBuffer, mimeType) {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) {
    const err = new Error('missing ELEVENLABS_API_KEY');
    err.statusCode = 401;
    throw err;
  }
  if (!audioBuffer || audioBuffer.length < 128) {
    const err = new Error('audio too small');
    err.statusCode = 400;
    throw err;
  }

  const form = new FormData();
  form.set('model_id', process.env.ELEVENLABS_STT_MODEL_ID || DEFAULT_STT_MODEL_ID);
  form.set('language_code', process.env.ELEVENLABS_STT_LANGUAGE_CODE || 'zh');
  form.set('tag_audio_events', 'false');
  form.set('file', new Blob([audioBuffer], { type: mimeType || 'audio/webm' }), 'speech.webm');

  const response = await fetch('https://api.elevenlabs.io/v1/speech-to-text', {
    method: 'POST',
    headers: {
      'xi-api-key': apiKey,
    },
    body: form,
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    const err = new Error(`ElevenLabs STT failed: ${response.status} ${detail.slice(0, 200)}`);
    err.statusCode = response.status;
    throw err;
  }

  const payload = await response.json();
  return payload.text || '';
}

function startTtsServer() {
  return new Promise((resolve, reject) => {
    ttsServer = http.createServer(async (req, res) => {
      res.setHeader('access-control-allow-origin', '*');
      res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
      res.setHeader('access-control-allow-headers', 'content-type');
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      try {
        const requestUrl = new URL(req.url, 'http://127.0.0.1');
        if (requestUrl.pathname === '/health') {
          sendJson(res, 200, {
            ok: true,
            elevenlabs: Boolean(process.env.ELEVENLABS_API_KEY),
            voiceId: process.env.ELEVENLABS_VOICE_ID || DEFAULT_VOICE_ID,
            sttModelId: process.env.ELEVENLABS_STT_MODEL_ID || DEFAULT_STT_MODEL_ID,
          });
          return;
        }

        if (requestUrl.pathname === '/stt') {
          if (req.method !== 'POST') {
            sendJson(res, 405, { error: 'method not allowed' });
            return;
          }

          const mimeType = req.headers['content-type'] || 'audio/webm';
          const audio = await readRequestBuffer(req);
          const text = await createElevenLabsTranscript(audio, mimeType);
          sendJson(res, 200, { text });
          return;
        }

        if (requestUrl.pathname !== '/tts') {
          sendJson(res, 404, { error: 'not found' });
          return;
        }

        let text = requestUrl.searchParams.get('text') || '';
        let voiceId = requestUrl.searchParams.get('voice') || '';
        if (req.method === 'POST') {
          const body = JSON.parse((await readRequestBody(req)) || '{}');
          text = body.text || text;
          voiceId = body.voice || voiceId;
        }

        text = String(text || '').trim().slice(0, 600);
        if (!text) {
          sendJson(res, 400, { error: 'missing text' });
          return;
        }

        const audio = await createElevenLabsSpeech(text, voiceId);
        res.writeHead(200, {
          'content-type': 'audio/mpeg',
          'cache-control': 'no-store',
          'access-control-allow-origin': '*',
        });
        res.end(audio);
      } catch (error) {
        sendJson(res, error.statusCode || 502, { error: error.message || String(error) });
      }
    });

    ttsServer.once('error', reject);
    ttsServer.listen(0, '127.0.0.1', () => {
      ttsPort = ttsServer.address().port;
      resolve(ttsPort);
    });
  });
}

function createWindow() {
  const debug = process.env.AVATAR_DEBUG === '1';
  mainWindow = new BrowserWindow({
    width: 380,
    height: 560,
    minWidth: 280,
    minHeight: 420,
    transparent: true,
    frame: false,
    resizable: true,
    alwaysOnTop: true,
    skipTaskbar: false,
    backgroundColor: '#00000000',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.setAlwaysOnTop(true, 'floating');

  const page = path.join(__dirname, 'desktop.html');
  const query = new URLSearchParams({
    api: `http://127.0.0.1:${ttsPort}/tts`,
    stt: `http://127.0.0.1:${ttsPort}/stt`,
    debug: debug ? '1' : '0',
  });
  mainWindow.loadFile(page, { query: Object.fromEntries(query) });

  function showWindow() {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isVisible()) return;
    mainWindow.show();
    if (debug) mainWindow.webContents.openDevTools({ mode: 'detach' });
  }

  mainWindow.once('ready-to-show', showWindow);
  mainWindow.webContents.once('did-finish-load', showWindow);
  setTimeout(showWindow, 2500);
}

ipcMain.handle('desktop-avatar:close', () => {
  if (mainWindow) mainWindow.hide();
});

ipcMain.handle('desktop-avatar:minimize', () => {
  if (mainWindow) mainWindow.minimize();
});

ipcMain.handle('desktop-avatar:quit', () => {
  app.quit();
});

app.whenReady().then(async () => {
  loadDotEnv();
  await startTtsServer();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
    else if (mainWindow) mainWindow.show();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (ttsServer) ttsServer.close();
});
