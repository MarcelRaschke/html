// Phase 44: echter Kubo-Knoten fuer die Tests der IPFS-Auslieferung.
// Das Release-Archiv kommt von GitHub; die SHA-512 steht fest in dieser Datei (aus kubo_<version>_linux-amd64.tar.gz.sha512
// des Releases). Entpackt wird nach tests/.cache. Mit KUBO_BIN laesst sich ein vorhandenes ipfs-Programm verwenden.
// Lokal optional (ohne Netz oder auf anderer Plattform wird die Spec uebersprungen), in CI Pflicht.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');

const KUBO_VERSION = 'v0.32.1';
const KUBO_SHA512 = {
  'linux-amd64': '36b2951de759710ad81f63f3ec3a75c72323be4c6599e737d7f27b437dce02ed0a1662d676137e98f2e88f0b96e41c4b46b2e1667d874f90e3a7ee437912fda4'
};
const CACHE = path.join(__dirname, '.cache', `kubo-${KUBO_VERSION}`);
const INIT_SCRIPT = path.join(__dirname, '..', 'deploy', 'ipfs', 'kubo-init.sh');

// Liefert den Pfad zu "ipfs" oder { skip: Grund }
function kuboBinary() {
  if (process.env.KUBO_BIN) return { bin: process.env.KUBO_BIN };
  const arch = { x64: 'amd64', arm64: 'arm64' }[os.arch()];
  const platform = `${os.platform()}-${arch}`;
  const sha = KUBO_SHA512[platform];
  if (!sha) return { skip: `keine gepruefte Kubo-Pruefsumme fuer ${platform} (KUBO_BIN setzen)` };
  const bin = path.join(CACHE, 'kubo', 'ipfs');
  if (fs.existsSync(bin)) return { bin };
  const name = `kubo_${KUBO_VERSION}_${platform}.tar.gz`;
  const archive = path.join(CACHE, name);
  fs.mkdirSync(CACHE, { recursive: true });
  try {
    execFileSync('curl', ['-fsSL', '--retry', '3', '-o', archive, `https://github.com/ipfs/kubo/releases/download/${KUBO_VERSION}/${name}`], { stdio: 'pipe', timeout: 180_000 });
  } catch (e) {
    fs.rmSync(archive, { force: true });
    return { skip: `Kubo ${KUBO_VERSION} nicht ladbar: ${String(e.stderr || e.message).trim().split('\n')[0]}` };
  }
  const got = crypto.createHash('sha512').update(fs.readFileSync(archive)).digest('hex');
  if (got !== sha) { fs.rmSync(archive, { force: true }); throw new Error(`SHA-512 von ${name} stimmt nicht: ${got}`); }
  execFileSync('tar', ['-xzf', archive, '-C', CACHE]);
  fs.rmSync(archive, { force: true });
  return { bin };
}

// Knoten in einem temporaeren Repo starten. Konfiguriert wird mit deploy/ipfs/kubo-init.sh (wie im Container);
// danach nur die Adressen auf 127.0.0.1 mit freien Ports, damit parallel nichts kollidiert.
async function startKubo(bin) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ba-kubo-'));
  const secret = crypto.randomBytes(24).toString('hex');
  const secretFile = path.join(repo, '..', path.basename(repo) + '.secret');
  fs.writeFileSync(secretFile, secret, { mode: 0o600 });
  const env = { ...process.env, IPFS_PATH: repo, KUBO_API_SECRET_FILE: secretFile, PATH: `${path.dirname(bin)}${path.delimiter}${process.env.PATH}` };
  const run = (...args) => execFileSync(bin, args, { env, stdio: 'pipe' });
  run('init', '--profile=test');
  execFileSync('sh', [INIT_SCRIPT], { env, stdio: 'pipe' });
  run('config', 'Addresses.API', '/ip4/127.0.0.1/tcp/0');
  run('config', 'Addresses.Gateway', '/ip4/127.0.0.1/tcp/0');
  const proc = spawn(bin, ['daemon'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  const ports = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Kubo nicht bereit nach 60 s:\n' + out)), 60_000);
    const onData = d => {
      out += d;
      const api = /RPC API server listening on \/ip4\/127\.0\.0\.1\/tcp\/(\d+)/.exec(out), gw = /Gateway server listening on \/ip4\/127\.0\.0\.1\/tcp\/(\d+)/.exec(out);
      if (api && gw && out.includes('Daemon is ready')) { clearTimeout(timer); resolve({ apiPort: Number(api[1]), gatewayPort: Number(gw[1]) }); }
    };
    proc.stdout.on('data', onData); proc.stderr.on('data', onData);
    proc.once('exit', code => { clearTimeout(timer); reject(new Error(`Kubo beendet (${code}):\n${out}`)); });
  });
  return {
    ...ports, secret, repo,
    apiUrl: `http://127.0.0.1:${ports.apiPort}`,
    gatewayUrl: `http://127.0.0.1:${ports.gatewayPort}`,
    async stop() {
      if (proc.exitCode === null) { proc.kill('SIGTERM'); await new Promise(r => { proc.once('exit', r); setTimeout(r, 10_000); }); }
      fs.rmSync(repo, { recursive: true, force: true });
      fs.rmSync(secretFile, { force: true });
    }
  };
}

module.exports = { kuboBinary, startKubo, KUBO_VERSION };
