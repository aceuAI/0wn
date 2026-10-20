import { spawn, ChildProcess } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

export function getBinaries() {
  const isWin = process.platform === 'win32';
  
  // Aria2 binary
  let aria2 = path.join(PROJECT_ROOT, 'bin', isWin ? 'aria2c.exe' : 'aria2c');
  if (!fs.existsSync(aria2)) {
    aria2 = isWin ? 'aria2c.exe' : 'aria2c';
  }

  // FFmpeg binary
  let ffmpeg = path.join(PROJECT_ROOT, 'bin', isWin ? 'ffmpeg.exe' : 'ffmpeg');
  if (!fs.existsSync(ffmpeg)) {
    ffmpeg = isWin ? 'ffmpeg.exe' : 'ffmpeg';
  }

  // yt-dlp binary
  let ytdlp = path.join(PROJECT_ROOT, 'venv', 'bin', isWin ? 'yt-dlp.exe' : 'yt-dlp');
  if (!fs.existsSync(ytdlp)) {
    ytdlp = isWin ? 'yt-dlp.exe' : 'yt-dlp';
  }

  return { aria2, ffmpeg, ytdlp };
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
        `--input-file=${sessionFile}`,
        `--save-session=${sessionFile}`,
        `--save-session-interval=30`,
        `--check-certificate=false`,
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

        this.process.on('error', (err) => {
          console.error('[Aria2Daemon] Process error:', err);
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
