import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DirectoryEntry, DirectoryListing } from '../shared/types.js';

const IS_WIN = process.platform === 'win32';

function quotePowerShell(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function runCapture(command: string, args: string[], timeoutMs = 300_000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;

    const child = spawn(command, args, { windowsHide: true });

    const finish = (code: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    };

    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // already gone
      }
      finish(-1);
    }, timeoutMs);

    child.stdout?.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (err) => {
      stderr += err.message;
      finish(-1);
    });
    child.on('close', (code) => finish(code ?? -1));
  });
}

/**
 * Ask the OS for a folder. Returns null when the user cancels.
 * Browsers cannot hand a server a real path, so the dialog has to run here.
 */
export async function pickFolderNative(initialPath?: string): Promise<string | null> {
  if (IS_WIN) {
    const initial = initialPath && fs.existsSync(initialPath) ? initialPath : '';
    const script = [
      'Add-Type -AssemblyName System.Windows.Forms | Out-Null',
      "if ($env:OWN_PICKER_DRYRUN -eq '1') { Write-Output 'DRYRUN'; exit 0 }",
      '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
      "$dialog.Description = 'Select a folder for 0wn downloads'",
      '$dialog.ShowNewFolderButton = $true',
      `$initial = ${quotePowerShell(initial)}`,
      'if ($initial -and (Test-Path -LiteralPath $initial)) { $dialog.SelectedPath = $initial }',
      '$result = $dialog.ShowDialog()',
      'if ($result -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dialog.SelectedPath }'
    ].join('; ');

    const result = await runCapture('powershell.exe', ['-NoProfile', '-STA', '-Command', script]);
    const picked = result.stdout.trim().split(/\r?\n/).pop()?.trim() || '';
    if (!picked || picked === 'DRYRUN') return null;
    return fs.existsSync(picked) ? picked : null;
  }

  if (process.platform === 'darwin') {
    const prompt = 'Select a folder for 0wn downloads';
    const args = [
      '-e', 'try',
      '-e', `set chosenFolder to choose folder with prompt "${prompt}"`,
      '-e', 'POSIX path of chosenFolder',
      '-e', 'on error number -128',
      '-e', 'return ""',
      '-e', 'end try'
    ];
    const result = await runCapture('osascript', args);
    const picked = result.stdout.trim();
    return picked ? picked.replace(/\/$/, '') : null;
  }

  const zenity = await runCapture('zenity', [
    '--file-selection',
    '--directory',
    '--title=Select a folder for 0wn downloads',
    ...(initialPath && fs.existsSync(initialPath) ? [`--filename=${initialPath.replace(/\/?$/, '/')}`] : [])
  ]);
  const zenityPath = zenity.stdout.trim();
  if (zenity.code === 0 && zenityPath) return zenityPath;

  const kdialog = await runCapture('kdialog', [
    '--getexistingdirectory',
    initialPath && fs.existsSync(initialPath) ? initialPath : os.homedir(),
    '--title',
    'Select a folder for 0wn downloads'
  ]);
  const kdialogPath = kdialog.stdout.trim();
  if (kdialog.code === 0 && kdialogPath) return kdialogPath;

  return null;
}

function windowsRoots(): DirectoryEntry[] {
  const roots: DirectoryEntry[] = [];
  for (let code = 65; code <= 90; code++) {
    const drive = `${String.fromCharCode(code)}:\\`;
    try {
      if (fs.existsSync(drive)) roots.push({ name: drive, path: drive });
    } catch {
      // unreadable drive, skip
    }
  }
  return roots;
}

const HIDDEN_NAMES = new Set([
  '$recycle.bin',
  'system volume information',
  'node_modules',
  '.git',
  'windows',
  'recovery',
  'perflogs'
]);

/** Directory listing for the in-app browser (native dialogs are unavailable on some systems). */
export function listDirectory(target?: string): DirectoryListing {
  if (!target) {
    if (IS_WIN) {
      return { path: null, parent: null, entries: windowsRoots(), roots: windowsRoots() };
    }
    return listDirectory(os.homedir());
  }

  const resolved = path.resolve(target);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolved);
  } catch {
    throw new Error('Folder does not exist.');
  }
  if (!stat.isDirectory()) throw new Error('Not a folder.');

  let names: fs.Dirent[] = [];
  try {
    names = fs.readdirSync(resolved, { withFileTypes: true });
  } catch {
    throw new Error('Folder cannot be read (permission denied).');
  }

  const entries: DirectoryEntry[] = names
    .filter((entry) => {
      if (!entry.isDirectory()) return false;
      if (entry.name.startsWith('.')) return false;
      return !HIDDEN_NAMES.has(entry.name.toLowerCase());
    })
    .map((entry) => ({ name: entry.name, path: path.join(resolved, entry.name) }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

  const parent = path.dirname(resolved);
  // Directory roots have no parent.
  const isRoot = parent === resolved;

  return {
    path: resolved,
    parent: isRoot ? null : parent,
    entries,
    ...(IS_WIN && !resolved.startsWith(os.homedir()) ? { roots: windowsRoots() } : {})
  };
}

function spawnDetached(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
      child.on('error', reject);
      child.unref();
      resolve();
    } catch (err) {
      reject(err);
    }
  });
}

/** Open a downloaded file with its default application. */
export async function openPath(target: string): Promise<void> {
  if (!fs.existsSync(target)) throw new Error('File no longer exists.');
  if (IS_WIN) {
    await spawnDetached('cmd', ['/c', 'start', '""', target]);
  } else if (process.platform === 'darwin') {
    await spawnDetached('open', [target]);
  } else {
    await spawnDetached('xdg-open', [target]);
  }
}

/** Reveal a file in Explorer / Finder / the desktop file manager. */
export async function revealPath(target: string): Promise<void> {
  if (!fs.existsSync(target)) throw new Error('File no longer exists.');
  if (IS_WIN) {
    await spawnDetached('explorer.exe', [`/select,${target}`]);
  } else if (process.platform === 'darwin') {
    await spawnDetached('open', ['-R', target]);
  } else {
    await spawnDetached('xdg-open', [path.dirname(target)]);
  }
}

/** True when `child` is `parent` itself or lives underneath it. */
export function pathIsInside(child: string, parent: string): boolean {
  const normalize = (value: string) => {
    const resolved = path.resolve(value);
    return IS_WIN ? resolved.toLowerCase() : resolved;
  };
  const c = normalize(child);
  const p = normalize(parent).replace(/[\\/]+$/, '');
  if (c === p) return true;
  const withSep = p.endsWith(path.sep) ? p : `${p}${path.sep}`;
  return c.startsWith(withSep);
}
