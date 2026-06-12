/* =====================================================================
 * api/tts.js - Vercel serverless ElevenLabs TTS proxy
 *
 * Required env:
 *   ELEVENLABS_API_KEY
 *
 * Optional env:
 *   ELEVENLABS_VOICE_ID
 *   ELEVENLABS_MODEL_ID
 *   ELEVENLABS_OUTPUT_FORMAT
 *   ELEVENLABS_LANGUAGE_CODE
 *   TTS_ALLOWED_HOSTS
 * ===================================================================== */

const DEFAULT_VOICE_ID = 'JBFqnCBsd6RMkjVDRZzb';
const DEFAULT_MODEL_ID = 'eleven_multilingual_v2';

function hostOf(u) {
  try {
    return new URL(u).host.toLowerCase();
  } catch (e) {
    return '';
  }
}

function isAllowed(req) {
  const self = (req.headers.host || '').toLowerCase();
  const extra = (process.env.TTS_ALLOWED_HOSTS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const allow = new Set([self, ...extra]);
  const ref = req.headers.referer || req.headers.origin || '';
  const h = hostOf(ref);
  if (!h) return false;
  if (allow.has(h)) return true;
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(h)) return true;
  return false;
}

function getText(req) {
  if (req.method === 'POST' && req.body) {
    if (typeof req.body === 'string') {
      try {
        return JSON.parse(req.body).text || '';
      } catch (e) {
        return '';
      }
    }
    return req.body.text || '';
  }

  const u = new URL(req.url, 'http://localhost');
  return u.searchParams.get('text') || '';
}

function getVoice(req) {
  if (req.method === 'POST' && req.body && typeof req.body === 'object' && req.body.voice) {
    return req.body.voice;
  }

  const u = new URL(req.url, 'http://localhost');
  return u.searchParams.get('voice') || process.env.ELEVENLABS_VOICE_ID || DEFAULT_VOICE_ID;
}

module.exports = async (req, res) => {
  const origin = req.headers.origin || '';
  res.setHeader('Access-Control-Allow-Origin', origin || '*');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  try {
    if (!isAllowed(req)) {
      res.statusCode = 403;
      res.end('forbidden: bad origin');
      return;
    }

    if (!process.env.ELEVENLABS_API_KEY) {
      res.statusCode = 500;
      res.end('missing ELEVENLABS_API_KEY');
      return;
    }

    const text = String(getText(req) || '').slice(0, 600).trim();
    if (!text) {
      res.statusCode = 400;
      res.end('missing text');
      return;
    }

    const voiceId = String(getVoice(req) || DEFAULT_VOICE_ID);
    const url = new URL(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`);
    url.searchParams.set('output_format', process.env.ELEVENLABS_OUTPUT_FORMAT || 'mp3_44100_128');

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'xi-api-key': process.env.ELEVENLABS_API_KEY,
      },
      body: JSON.stringify({
        text,
        model_id: process.env.ELEVENLABS_MODEL_ID || DEFAULT_MODEL_ID,
        language_code: process.env.ELEVENLABS_LANGUAGE_CODE || 'zh',
        voice_settings: {
          stability: Number(process.env.ELEVENLABS_STABILITY || 0.45),
          similarity_boost: Number(process.env.ELEVENLABS_SIMILARITY_BOOST || 0.75),
        },
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      res.statusCode = response.status;
      res.end(`elevenlabs error: ${detail.slice(0, 300)}`);
      return;
    }

    const audio = Buffer.from(await response.arrayBuffer());
    res.statusCode = 200;
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'no-store');
    res.end(audio);
  } catch (e) {
    res.statusCode = 502;
    res.end('tts error: ' + (e && e.message || e));
  }
};
