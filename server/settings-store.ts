import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_FILENAME_TEMPLATE,
  QUALITY_OPTIONS,
  type AppSettings,
  type DownloadFolders,
  type QualityOption,
  type SettingsError
} from '../shared/types.js';

export const RECENT_FOLDER_LIMIT = 8;
const MAX_SPEED_LIMIT_KBPS = 10_000_000;
const MAX_CONCURRENT = 16;

/** `%APPDATA%\0wn` on Windows, `~/.config/0wn` elsewhere. */
export function configDir(): string {
  if (process.platform === 'win32' && process.env.APPDATA) {
    return path.join(process.env.APPDATA, '0wn');
  }
  if (process.env.XDG_CONFIG_HOME) {
    return path.join(process.env.XDG_CONFIG_HOME, '0wn');
  }
  return path.join(os.homedir(), '.config', '0wn');
}

export function defaultDownloadFolder(): string {
  return path.join(os.homedir(), 'Downloads');
}

export function defaultSettings(): AppSettings {
  const downloads = defaultDownloadFolder();
  return {
    folders: { video: downloads, audio: downloads, files: downloads, torrents: downloads },
    maxActiveDownloads: 5,
    speedLimit: 0,
    preferredQuality: 'best',
    autoStart: true,
    resumeOnStart: true,
    port: 6800,
    filenameTemplate: DEFAULT_FILENAME_TEMPLATE,
    recentFolders: []
  };
}

/** Expand `%VAR%` (Windows), `$VAR`/`${VAR}` (unix), a leading `~`, and normalize separators. */
export function expandPath(input: string): string {
  let value = input.trim().replace(/^["']|["']$/g, '');
  if (!value) return value;

  value = value.replace(/%([^%]+)%/g, (_m, name: string) => process.env[name] ?? `%${name}%`);
  value = value.replace(/\$\{([^}]+)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (_m, braced?: string, bare?: string) => {
    const name = braced || bare || '';
    return process.env[name] ?? _m;
  });

  if (value === '~' || value.startsWith('~/') || value.startsWith('~\\')) {
    value = path.join(os.homedir(), value.slice(1));
  }

  return path.normalize(value);
}

function ensureFolder(value: unknown, field: string, errors: SettingsError[]): string | null {
  if (typeof value !== 'string' || !value.trim()) {
    errors.push({ field, message: 'Enter a folder path.' });
    return null;
  }

  const expanded = expandPath(value);
  if (!path.isAbsolute(expanded)) {
    errors.push({ field, message: 'Folder must be an absolute path.' });
    return null;
  }

  try {
    fs.mkdirSync(expanded, { recursive: true });
    if (!fs.statSync(expanded).isDirectory()) {
      errors.push({ field, message: 'That path is not a folder.' });
      return null;
    }
    fs.accessSync(expanded, fs.constants.W_OK);
  } catch {
    errors.push({ field, message: 'Folder cannot be created or written to.' });
    return null;
  }

  return expanded;
}

/** Best-effort normalisation used when loading from disk (never throws). */
function normalizeLoadedSettings(raw: unknown): AppSettings {
  const defaults = defaultSettings();
  if (!raw || typeof raw !== 'object') return defaults;
  const input = raw as Record<string, unknown>;

  const folders: DownloadFolders = { ...defaults.folders };
  const rawFolders = (input.folders && typeof input.folders === 'object' ? input.folders : {}) as Record<string, unknown>;
  for (const key of ['video', 'audio', 'files', 'torrents'] as const) {
    const candidate = rawFolders[key] ?? (key === 'files' ? input.downloadFolder : undefined);
    if (typeof candidate === 'string' && candidate.trim()) {
      const expanded = expandPath(candidate);
      if (path.isAbsolute(expanded)) folders[key] = expanded;
    }
  }

  const recentFolders = Array.isArray(input.recentFolders)
    ? input.recentFolders
        .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
        .map((entry) => expandPath(entry))
        .filter((entry) => path.isAbsolute(entry))
        .slice(0, RECENT_FOLDER_LIMIT)
    : [];

  const quality = QUALITY_OPTIONS.includes(input.preferredQuality as QualityOption)
    ? (input.preferredQuality as QualityOption)
    : defaults.preferredQuality;

  const template =
    typeof input.filenameTemplate === 'string' && input.filenameTemplate.includes('%(ext)s')
      ? input.filenameTemplate
      : defaults.filenameTemplate;

  return {
    folders,
    maxActiveDownloads:
      typeof input.maxActiveDownloads === 'number' && Number.isFinite(input.maxActiveDownloads)
        ? Math.min(MAX_CONCURRENT, Math.max(1, Math.round(input.maxActiveDownloads)))
        : defaults.maxActiveDownloads,
    speedLimit:
      typeof input.speedLimit === 'number' && Number.isFinite(input.speedLimit) && input.speedLimit >= 0
        ? Math.min(MAX_SPEED_LIMIT_KBPS, Math.round(input.speedLimit))
        : defaults.speedLimit,
    preferredQuality: quality,
    autoStart: typeof input.autoStart === 'boolean' ? input.autoStart : defaults.autoStart,
    resumeOnStart: typeof input.resumeOnStart === 'boolean' ? input.resumeOnStart : defaults.resumeOnStart,
    port: typeof input.port === 'number' && input.port > 0 && input.port < 65536 ? input.port : defaults.port,
    filenameTemplate: template,
    recentFolders
  };
}

export type SettingsUpdateResult =
  | { ok: true; settings: AppSettings }
  | { ok: false; errors: SettingsError[] };

export class SettingsStore {
  readonly dir: string;
  readonly filePath: string;
  private current: AppSettings;

  constructor(dir: string = configDir()) {
    this.dir = dir;
    this.filePath = path.join(dir, 'settings.json');
    this.current = this.load();
  }

  get settings(): AppSettings {
    return this.current;
  }

  private load(): AppSettings {
    try {
      if (!fs.existsSync(this.filePath)) return defaultSettings();
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      return normalizeLoadedSettings(raw);
    } catch (err) {
      console.warn(`[0wn] Could not read ${this.filePath}, using defaults:`, (err as Error).message);
      return defaultSettings();
    }
  }

  /** Validate a partial update, persist it, and return the saved settings or field errors. */
  update(patch: unknown): SettingsUpdateResult {
    if (!patch || typeof patch !== 'object') {
      return { ok: false, errors: [{ field: 'settings', message: 'Invalid settings payload.' }] };
    }

    const input = patch as Record<string, unknown>;
    const errors: SettingsError[] = [];
    const next: AppSettings = {
      ...this.current,
      folders: { ...this.current.folders },
      recentFolders: [...this.current.recentFolders]
    };

    // Folders (also accept the legacy single `downloadFolder`).
    const folderInput = (input.folders && typeof input.folders === 'object' ? input.folders : {}) as Record<string, unknown>;
    for (const key of ['video', 'audio', 'files', 'torrents'] as const) {
      const value = folderInput[key] ?? (key === 'files' ? input.downloadFolder : undefined);
      if (value === undefined) continue;
      const folder = ensureFolder(value, `folders.${key}`, errors);
      if (folder) next.folders[key] = folder;
    }

    if (input.maxActiveDownloads !== undefined) {
      const value = Number(input.maxActiveDownloads);
      if (!Number.isInteger(value) || value < 1 || value > MAX_CONCURRENT) {
        errors.push({ field: 'maxActiveDownloads', message: `Use a whole number from 1 to ${MAX_CONCURRENT}.` });
      } else {
        next.maxActiveDownloads = value;
      }
    }

    if (input.speedLimit !== undefined) {
      const value = Number(input.speedLimit);
      if (!Number.isFinite(value) || value < 0) {
        errors.push({ field: 'speedLimit', message: 'Speed limit must be 0 (unlimited) or a positive number of KB/s.' });
      } else {
        next.speedLimit = Math.round(value);
      }
    }

    if (input.preferredQuality !== undefined) {
      if (!QUALITY_OPTIONS.includes(input.preferredQuality as QualityOption)) {
        errors.push({ field: 'preferredQuality', message: 'Unknown quality preset.' });
      } else {
        next.preferredQuality = input.preferredQuality as QualityOption;
      }
    }

    for (const key of ['autoStart', 'resumeOnStart'] as const) {
      if (input[key] === undefined) continue;
      if (typeof input[key] !== 'boolean') {
        errors.push({ field: key, message: 'Expected true or false.' });
      } else {
        next[key] = input[key] as boolean;
      }
    }

    if (input.filenameTemplate !== undefined) {
      const template = input.filenameTemplate;
      if (typeof template !== 'string' || !template.trim() || !template.includes('%(ext)s')) {
        errors.push({ field: 'filenameTemplate', message: 'Template must include %(ext)s.' });
      } else {
        next.filenameTemplate = template.trim();
      }
    }

    if (input.recentFolders !== undefined) {
      if (!Array.isArray(input.recentFolders)) {
        errors.push({ field: 'recentFolders', message: 'Recent folders must be a list.' });
      } else {
        next.recentFolders = input.recentFolders
          .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
          .map((entry) => expandPath(entry))
          .filter((entry) => path.isAbsolute(entry))
          .slice(0, RECENT_FOLDER_LIMIT);
      }
    }

    if (errors.length > 0) return { ok: false, errors };

    this.current = next;
    this.persist();
    return { ok: true, settings: this.current };
  }

  /** Remember a folder the user just picked, so it is allowed and offered later. */
  addRecentFolder(folder: string): void {
    const resolved = expandPath(folder);
    if (!path.isAbsolute(resolved)) return;
    const next = [resolved, ...this.current.recentFolders.filter((entry) => entry.toLowerCase() !== resolved.toLowerCase())];
    this.current.recentFolders = next.slice(0, RECENT_FOLDER_LIMIT);
    this.persist();
  }

  private persist(): void {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.current, null, 2), 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch (err) {
      console.error('[0wn] Failed to save settings:', (err as Error).message);
    }
  }
}
