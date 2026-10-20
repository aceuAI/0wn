#!/usr/bin/env node
/**
 * 0wn engine setup — downloads aria2c, yt-dlp and ffmpeg into ./bin.
 *
 * Usage:  npm run setup
 *
 * Everything lands in ./bin (git-ignored) and is picked up automatically by
 * server/aria2-service.ts. Tools already present on PATH are left alone.
 */
import { createWriteStream, existsSync, mkdirSync, chmodSync, copyFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin');
const TMP = path.join(ROOT, '.setup-tmp');

const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';
const arch = process.arch; // x64 | arm64

const exe = (name) => (isWin ? `${name}.exe` : name);

function log(msg) {
  console.log(`  ${msg}`);
}

function onPath(command) {
  const probe = isWin ? spawnSync('where', [command], { stdio: 'ignore' }) : spawnSync('sh', ['-c', `command -v ${command}`], { stdio: 'ignore' });
  return probe.status === 0;
}

async function download(url, dest, label) {
  log(`Downloading ${label}…`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) {
    throw new Error(`${label}: HTTP ${res.status} from ${url}`);
  }

  const total = Number(res.headers.get('content-length') || 0);
  let received = 0;
  let nextMark = 0.25;

  const counter = new Transform({
    transform(chunk, _enc, cb) {
      received += chunk.length;
      if (total && total > 20 * 1024 * 1024 && received / total >= nextMark) {
        log(`  ${label}: ${Math.round((received / total) * 100)}%`);
        nextMark += 0.25;
      }
      cb(null, chunk);
    }
  });

  await pipeline(Readable.fromWeb(res.body), counter, createWriteStream(dest));
  return dest;
}

function resolveTar() {
  if (isWin) {
    // Windows ships bsdtar in System32; prefer it over a Git-Bash GNU tar that
    // treats "C:\\..." as a remote host and fails with "Cannot connect to C:".
    const systemTar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    if (existsSync(systemTar)) return { cmd: systemTar, gnu: false };
  }
  const version = spawnSync('tar', ['--version'], { encoding: 'utf8' });
  const gnu = (version.stdout || '').toLowerCase().includes('gnu tar');
  return { cmd: 'tar', gnu };
}

function extract(archive, destDir) {
  mkdirSync(destDir, { recursive: true });
  const { cmd, gnu } = resolveTar();
  const args = ['-xf', archive, '-C', destDir];
  if (gnu) args.unshift('--force-local');

  const result = spawnSync(cmd, args, { stdio: 'inherit' });
  if (result.error || result.status !== 0) {
    throw new Error(`Could not extract ${path.basename(archive)} (tar exited with ${result.status})`);
  }
}

function findFile(dir, name) {
  const wanted = name.toLowerCase();
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.name.toLowerCase() === wanted) return full;
    }
  }
  return null;
}

function installFromArchive(archive, entries) {
  const workDir = path.join(TMP, `x-${Date.now()}`);
  extract(archive, workDir);
  for (const name of entries) {
    const found = findFile(workDir, name);
    if (!found) continue;
    const target = path.join(BIN, name);
    copyFileSync(found, target);
    if (!isWin) chmodSync(target, 0o755);
    log(`Installed bin/${name}`);
  }
  rmSync(workDir, { recursive: true, force: true });
}

function installFile(source, name) {
  const target = path.join(BIN, name);
  copyFileSync(source, target);
  if (!isWin) chmodSync(target, 0o755);
  log(`Installed bin/${name}`);
}

async function setupAria2() {
  if (existsSync(path.join(BIN, exe('aria2c')))) {
    log('aria2c already present (bin/)');
    return;
  }
  if (onPath('aria2c')) {
    log('aria2c already available on PATH');
    return;
  }
  if (!isWin) {
    log('aria2c: install with "brew install aria2" (macOS) or "sudo apt install aria2" (Linux) — skipping');
    return;
  }

  const url = 'https://github.com/aria2/aria2/releases/download/release-1.37.0/aria2-1.37.0-win-64bit-build1.zip';
  const archive = path.join(TMP, 'aria2.zip');
  await download(url, archive, 'aria2c');
  installFromArchive(archive, ['aria2c.exe']);
}

async function setupYtdlp() {
  if (existsSync(path.join(BIN, exe('yt-dlp')))) {
    log('yt-dlp already present (bin/)');
    return;
  }

  let asset;
  if (isWin) asset = 'yt-dlp.exe';
  else if (isMac) asset = 'yt-dlp_macos';
  else asset = arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';

  const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`;
  const tmpFile = path.join(TMP, asset);
  await download(url, tmpFile, 'yt-dlp');
  installFile(tmpFile, exe('yt-dlp'));
}

async function setupFfmpeg() {
  if (existsSync(path.join(BIN, exe('ffmpeg')))) {
    log('ffmpeg already present (bin/)');
    return;
  }
  if (onPath('ffmpeg')) {
    log('ffmpeg already available on PATH');
    return;
  }
  if (!isWin) {
    log('ffmpeg: install with "brew install ffmpeg" (macOS) or "sudo apt install ffmpeg" (Linux) — skipping');
    return;
  }

  const asset = arch === 'arm64' ? 'ffmpeg-master-latest-winarm64-gpl.zip' : 'ffmpeg-master-latest-win64-gpl.zip';
  const url = `https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/${asset}`;
  const archive = path.join(TMP, 'ffmpeg.zip');
  await download(url, archive, 'ffmpeg (~150 MB)');
  installFromArchive(archive, ['ffmpeg.exe', 'ffprobe.exe']);
}

async function setupDeno() {
  // yt-dlp needs a JavaScript runtime for YouTube's player challenges; deno is its default.
  if (existsSync(path.join(BIN, exe('deno')))) {
    log('deno already present (bin/)');
    return;
  }

  const target =
    isWin && arch === 'arm64'
      ? 'deno-aarch64-pc-windows-msvc.zip'
      : isWin
        ? 'deno-x86_64-pc-windows-msvc.zip'
        : isMac && arch === 'arm64'
          ? 'deno-aarch64-apple-darwin.zip'
          : isMac
            ? 'deno-x86_64-apple-darwin.zip'
            : arch === 'arm64'
              ? 'deno-aarch64-unknown-linux-gnu.zip'
              : 'deno-x86_64-unknown-linux-gnu.zip';

  const url = `https://github.com/denoland/deno/releases/latest/download/${target}`;
  const archive = path.join(TMP, 'deno.zip');
  await download(url, archive, 'deno');
  installFromArchive(archive, [exe('deno')]);
}

async function main() {
  mkdirSync(BIN, { recursive: true });
  mkdirSync(TMP, { recursive: true });

  console.log('\n  0wn — engine setup');
  console.log(`  Platform: ${process.platform} ${arch}\n`);

  const failures = [];
  for (const [name, fn] of [
    ['aria2c', setupAria2],
    ['yt-dlp', setupYtdlp],
    ['ffmpeg', setupFfmpeg],
    ['deno', setupDeno]
  ]) {
    try {
      await fn();
    } catch (err) {
      failures.push({ name, message: err.message });
      log(`${name}: failed — ${err.message}`);
    }
  }

  rmSync(TMP, { recursive: true, force: true });

  // Report
  console.log('\n  Result:');
  for (const name of ['aria2c', 'yt-dlp', 'ffmpeg', 'deno']) {
    const local = path.join(BIN, exe(name));
    const ok = existsSync(local) || onPath(name);
    const size = existsSync(local) ? ` (${(statSync(local).size / 1024 / 1024).toFixed(1)} MB)` : '';
    console.log(`   ${ok ? '✓' : '✗'} ${name}${ok ? size : ' — not installed'}`);
  }

  console.log('\n  Start 0wn with:  npm run dev\n');
  if (failures.length) {
    console.log('  Some downloads failed. Check your connection/proxy and re-run "npm run setup".\n');
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('\n[setup] Unexpected error:', err);
  process.exit(1);
});
