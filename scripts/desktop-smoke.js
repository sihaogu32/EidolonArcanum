const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const checks = [
  ['desktop main', 'desktop/main.js'],
  ['desktop shell', 'desktop/desktop.html'],
  ['desktop preload', 'desktop/preload.js'],
  ['widget', 'widget.html'],
  ['ElevenLabs TTS proxy', 'api/tts.js'],
  ['env example', '.env.example'],
];

for (const [label, rel] of checks) {
  const target = path.join(root, rel);
  if (!fs.existsSync(target)) {
    throw new Error(`${label} is missing: ${rel}`);
  }
}

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
if (pkg.main !== 'desktop/main.js') throw new Error('package.json main must point to desktop/main.js');
if (!pkg.scripts || !pkg.scripts.desktop || !pkg.scripts['desktop:package'] || !pkg.scripts['desktop:smoke']) {
  throw new Error('desktop scripts are missing');
}

const main = fs.readFileSync(path.join(root, 'desktop/main.js'), 'utf8');
const widget = fs.readFileSync(path.join(root, 'widget.html'), 'utf8');
const shell = fs.readFileSync(path.join(root, 'desktop/desktop.html'), 'utf8');

const requiredSnippets = [
  [main, 'createElevenLabsSpeech', 'desktop TTS proxy'],
  [main, 'createElevenLabsTranscript', 'desktop STT proxy'],
  [main, '/tts', 'local TTS endpoint'],
  [main, '/stt', 'local STT endpoint'],
  [widget, 'DESKTOP_MODE', 'desktop widget mode'],
  [widget, 'MediaRecorder', 'desktop microphone recorder'],
  [widget, 'startDesktopListening', 'desktop STT flow'],
  [shell, "desktop: '1'", 'desktop widget boot flag'],
  [shell, 'stt:', 'STT endpoint handoff'],
];

for (const [text, snippet, label] of requiredSnippets) {
  if (!text.includes(snippet)) throw new Error(`${label} snippet missing: ${snippet}`);
}

console.log('desktop smoke checks passed');
