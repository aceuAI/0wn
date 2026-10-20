import { spawn, spawnSync, ChildProcess } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

const IS_WIN = process.platform === 'win32';

function exeName(base: string) {
  return IS_WIN ? `${base}.exe` : base;
}

/** Look an executable up on PATH (Windows is case-insensitive, so the plain name is enough). */
function findOnPath(base: string): string | null {
  const dirs = (process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean);
  const candidates = IS_WIN
    ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').map((ext) => `${base}${ext}`)
    : [base];

  for (const dir of dirs) {
    for (const candidate of candidates) {
      const full = path.join(dir, candidate);
      try {
        if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
      } catch {
        // unreadable directory, keep looking
      }
    }
  }
  return null;
}

/** Absolute path when the tool ships in ./bin or ./venv/bin, otherwise its PATH name. */
function resolveBinary(base: string): string {
  const local = [
    path.join(PROJECT_ROOT, 'bin', exeName(base)),
    path.join(PROJECT_ROOT, 'venv', 'bin', exeName(base))
  ];

  for (const candidate of local) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return findOnPath(base) || exeName(base);
}

export function getBinaries() {
  return {
    aria2: resolveBinary('aria2c'),
    ffmpeg: resolveBinary('ffmpeg'),
    ytdlp: resolveBinary('yt-dlp')
  };
}

export interface BinaryStatus {
  path: string;
  available: boolean;
  version?: string;
}

const versionCache: Record<string, string> = {};

/** Probe engine versions once per app start (used by the Settings tab). */
export function refreshBinaryVersions(): void {
  const { aria2, ffmpeg, ytdlp } = getBinaries();
  const probes: Array<[string, string, string[]]> = [
    ['aria2c', aria2, ['--version']],
    ['ytdlp', ytdlp, ['--version']],
    ['ffmpeg', ffmpeg, ['-version']]
  ];

  for (const [key, binary, args] of probes) {
    try {
      const result = spawnSync(binary, args, { encoding: 'utf8', timeout: 5000, windowsHide: true });
      if (result.status !== 0 || !result.stdout) continue;
      const first = result.stdout.split(/\r?\n/)[0] || '';
      if (key === 'aria2c') versionCache[key] = (first.match(/version\s+([\w.]+)/i) || [, first])[1] as string;
      else if (key === 'ffmpeg') versionCache[key] = (first.match(/ffmpeg version\s+(\S+)/i) || [, first])[1] as string;
      else versionCache[key] = first.trim();
    } catch {
      // version display is optional
    }
  }
}

/** Reports which external engines are usable, for /api/health and the start-up banner. */
export function getBinaryStatus(): Record<'aria2c' | 'ytdlp' | 'ffmpeg', BinaryStatus> {
  const check = (base: string): BinaryStatus => {
    const local = [
      path.join(PROJECT_ROOT, 'bin', exeName(base)),
      path.join(PROJECT_ROOT, 'venv', 'bin', exeName(base))
    ];
    for (const candidate of local) {
      if (fs.existsSync(candidate)) return { path: candidate, available: true };
    }
    const found = findOnPath(base);
    return found ? { path: found, available: true } : { path: exeName(base), available: false };
  };

  const withVersion = (key: string, status: BinaryStatus): BinaryStatus =>
    status.available && versionCache[key] ? { ...status, version: versionCache[key] } : status;

  return {
    aria2c: withVersion('aria2c', check('aria2c')),
    ytdlp: withVersion('ytdlp', check('yt-dlp')),
    ffmpeg: withVersion('ffmpeg', check('ffmpeg'))
  };
}

export class Aria2Daemon {
  private process: ChildProcess | null = null;
  private port: number;
  private secret: string;

  constructor(port = 6801, secret = '0wn-secret-token') {
    this.port = port;
    this.secret = secret;
  }

  public getPort() {
    return this.port;
  }

  public getSecret() {
    return this.secret;
  }

  public start(): Promise<void> {
    return new Promise((resolve, reject) => {
      const { aria2 } = getBinaries();
      const sessionFile = path.join(PROJECT_ROOT, '.aria2_session');
      if (!fs.existsSync(sessionFile)) {
        fs.writeFileSync(sessionFile, '');
      }

      const args = [
        `--enable-rpc=true`,
        `--rpc-listen-all=false`,
        `--rpc-listen-port=${this.port}`,
        `--rpc-secret=${this.secret}`,
        `--rpc-max-request-size=10M`,
        `--max-concurrent-downloads=5`,
        `--continue=true`,
        `--max-connection-per-server=16`,
        `--split=16`,
        `--min-split-size=1M`,
        `--save-session=${sessionFile}`,
        `--save-session-interval=30`,
        `--check-certificate=false`,
        `--disable-ipv6=true`,
        `--daemon=false`
      ];

      console.log(`[Aria2Daemon] Spawning aria2c on port ${this.port}...`);
      try {
        this.process = spawn(aria2, args, { stdio: ['ignore', 'pipe', 'pipe'] });

        this.process.stdout?.on('data', (d) => {
          const str = d.toString();
          if (str.includes('IPv4 RPC: successfully')) {
            resolve();
          }
        });

        this.process.stderr?.on('data', (d) => {
          // aria2c logs on stderr
          const str = d.toString();
          if (str.includes('IPv4 RPC: successfully') || str.includes('listening on TCP port')) {
            resolve();
          }
        });

        this.process.on('error', (err: NodeJS.ErrnoException) => {
          if (err.code === 'ENOENT') {
            console.warn('[0wn] aria2c not found — direct file downloads are disabled. Run "npm run setup".');
          } else {
            console.error('[Aria2Daemon] Process error:', err.message);
          }
          reject(err);
        });

        this.process.on('close', (code) => {
          console.log(`[Aria2Daemon] aria2c exited with code ${code}`);
        });

        // Resolve after 1 second fallback if already running or quiet
        setTimeout(() => resolve(), 1000);
      } catch (e) {
        reject(e);
      }
    });
  }

  /** Push user settings (speed cap, queue size) to the running daemon. */
  public async applyGlobalOptions(options: { maxConcurrentDownloads?: number; speedLimitKBps?: number }) {
    const payload: Record<string, string> = {};

    if (typeof options.maxConcurrentDownloads === 'number') {
      payload['max-concurrent-downloads'] = String(Math.max(1, Math.round(options.maxConcurrentDownloads)));
    }
    if (typeof options.speedLimitKBps === 'number') {
      payload['max-overall-download-limit'] = options.speedLimitKBps > 0 ? `${Math.round(options.speedLimitKBps)}K` : '0';
    }
    if (Object.keys(payload).length === 0) return;

    try {
      await this.rpcCall('aria2.changeGlobalOption', [payload]);
    } catch (err) {
      console.warn('[Aria2Daemon] Could not apply settings:', (err as Error).message);
    }
  }

  public stop() {
    if (this.process) {
      this.process.kill('SIGTERM');
      this.process = null;
    }
  }

  public async rpcCall(method: string, params: any[] = []): Promise<any> {
    const payload = {
      jsonrpc: '2.0',
      id: `0wn-${Date.now()}`,
      method,
      params: [`token:${this.secret}`, ...params]
    };

    const res = await fetch(`http://127.0.0.1:${this.port}/jsonrpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      throw new Error(`Aria2 RPC error: ${res.statusText}`);
    }

    const json = await res.json() as any;
    if (json.error) {
      throw new Error(`Aria2 RPC [${json.error.code}]: ${json.error.message}`);
    }
    return json.result;
  }
}
