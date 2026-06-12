const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const electronDist = path.join(root, 'node_modules', 'electron', 'dist');
const outDir = path.join(root, 'out', 'ai-avatar-bot-win32-x64');
const resourcesDir = path.join(outDir, 'resources');
const appDir = path.join(resourcesDir, 'app');

const appFiles = [
  '.env.example',
  'api',
  'desktop',
  'embed.js',
  'index.html',
  'knowledge.js',
  'LICENSE',
  'package.json',
  'README.md',
  'vercel.json',
  'widget.html',
];

function assertExists(target, message) {
  if (!fs.existsSync(target)) {
    throw new Error(message || `Missing required path: ${target}`);
  }
}

function copyEntry(name) {
  const src = path.join(root, name);
  const dest = path.join(appDir, name);
  if (!fs.existsSync(src)) return;
  fs.cpSync(src, dest, {
    recursive: true,
    force: true,
    filter: (entry) => {
      const rel = path.relative(root, entry).replace(/\\/g, '/');
      return !rel.startsWith('.git/')
        && !rel.startsWith('.npm-cache/')
        && !rel.startsWith('node_modules/')
        && !rel.startsWith('out/');
    },
  });
}

assertExists(path.join(electronDist, 'electron.exe'), 'Electron binary is missing. Run npm install first.');

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
fs.cpSync(electronDist, outDir, { recursive: true, force: true });

const electronExe = path.join(outDir, 'electron.exe');
const appExe = path.join(outDir, 'ai-avatar-bot.exe');
if (fs.existsSync(appExe)) fs.rmSync(appExe, { force: true });
fs.renameSync(electronExe, appExe);

fs.mkdirSync(appDir, { recursive: true });
for (const name of appFiles) copyEntry(name);

const packagedPackagePath = path.join(appDir, 'package.json');
const packagedPackage = JSON.parse(fs.readFileSync(packagedPackagePath, 'utf8'));
delete packagedPackage.scripts;
delete packagedPackage.devDependencies;
packagedPackage.dependencies = {};
fs.writeFileSync(packagedPackagePath, JSON.stringify(packagedPackage, null, 2) + '\n');

const readme = [
  'AI Avatar Bot desktop package',
  '',
  'Run ai-avatar-bot.exe to start the transparent desktop avatar.',
  'Copy .env.example to .env in resources/app, then set ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID for ElevenLabs TTS/STT.',
  '',
].join('\r\n');
fs.writeFileSync(path.join(outDir, 'README-DESKTOP.txt'), readme);

console.log(`Packaged desktop app: ${outDir}`);
