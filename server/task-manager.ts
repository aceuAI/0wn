import { Aria2Daemon } from './aria2-service';
import { YtdlpService } from './ytdlp-service';
import { SettingsStore } from './settings-store';
import type { DownloadTask, AppSettings, DownloadType } from '../shared/types';
import { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';

/** Thrown when the same URL is already queued or downloading. */
export class DuplicateTaskError extends Error {
  readonly task: DownloadTask;

  constructor(task: DownloadTask) {
    super(`Already in your queue: ${task.title}`);
    this.name = 'DuplicateTaskError';
    this.task = task;
  }
}

export class TaskManager {
  private tasks: Map<string, DownloadTask> = new Map();
  private ytdlpProcesses: Map<string, ChildProcess> = new Map();
  private aria2GidMap: Map<string, string> = new Map(); // aria2 GID -> 0wn taskId
  private aria2: Aria2Daemon;
  private ytdlp: YtdlpService;
  private settingsStore: SettingsStore;
  private tasksPath: string;
  private pollInterval: NodeJS.Timeout | null = null;
  private persistTimer: NodeJS.Timeout | null = null;
  private listeners: Set<(event: string, data: any) => void> = new Set();

  constructor(aria2: Aria2Daemon, ytdlp: YtdlpService, settingsStore: SettingsStore) {
    this.aria2 = aria2;
    this.ytdlp = ytdlp;
    this.settingsStore = settingsStore;
    this.tasksPath = path.join(settingsStore.dir, 'tasks.json');

    this.restoreTasks();
    this.startAria2Polling();
  }

  public getSettings(): AppSettings {
    return this.settingsStore.settings;
  }

  public addListener(listener: (event: string, data: any) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private broadcast(event: string, data: any) {
    for (const listener of this.listeners) {
      try {
        listener(event, data);
      } catch (e) {
        console.error('Error broadcasting event:', e);
      }
    }
  }

  public getAllTasks(): DownloadTask[] {
    return Array.from(this.tasks.values()).sort((a, b) => b.createdAt - a.createdAt);
  }

  public getTask(id: string): DownloadTask | undefined {
    return this.tasks.get(id);
  }

  public isYouTubeUrl(url: string): boolean {
    return /(?:youtube\.com\/(?:watch|shorts|embed)|youtu\.be\/)/i.test(url);
  }

  public isTorrent(url: string): boolean {
    return url.startsWith('magnet:') || url.endsWith('.torrent');
  }

  /** Which configured folder a task should land in. */
  private folderFor(type: DownloadType, quality?: string): string {
    const { folders } = this.getSettings();
    if (type === 'youtube') return quality === 'audio' ? folders.audio : folders.video;
    if (type === 'torrent') return folders.torrents;
    return folders.files;
  }

  private findDuplicate(url: string): DownloadTask | undefined {
    return Array.from(this.tasks.values()).find(
      (task) => task.url === url && ['queued', 'downloading', 'paused'].includes(task.status)
    );
  }

  /**
   * Add a download task
   */
  public async addTask(options: {
    url: string;
    title?: string;
    filename?: string;
    type?: DownloadType;
    quality?: string;
    format?: string;
    saveFolder?: string;
    thumbnailUrl?: string;
  }): Promise<DownloadTask> {
    const duplicate = this.findDuplicate(options.url);
    if (duplicate) throw new DuplicateTaskError(duplicate);

    const id = `task-${randomUUID()}`;
    const isYt = options.type === 'youtube' || (!options.type && this.isYouTubeUrl(options.url));
    const isTor = options.type === 'torrent' || (!options.type && this.isTorrent(options.url));
    const type: DownloadType = isYt ? 'youtube' : isTor ? 'torrent' : 'direct';
    const quality = options.quality || this.getSettings().preferredQuality;

    const saveFolder = options.saveFolder
      ? path.resolve(options.saveFolder)
      : this.folderFor(type, quality);
    if (!fs.existsSync(saveFolder)) {
      fs.mkdirSync(saveFolder, { recursive: true });
    }

    const task: DownloadTask = {
      id,
      url: options.url,
      title: options.title || (isYt ? 'YouTube Video' : path.basename(options.url.split('?')[0]) || 'Download'),
      filename: options.filename || '',
      type,
      status: 'queued',
      progress: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      speed: 0,
      eta: 0,
      saveFolder,
      thumbnailUrl: options.thumbnailUrl,
      createdAt: Date.now(),
      quality,
      format: options.format
    };

    this.tasks.set(id, task);
    this.persistSoon();
    this.broadcast('task:created', task);

    if (this.getSettings().autoStart) {
      await this.startTask(id);
    }

    return task;
  }

  public async startTask(id: string) {
    const task = this.tasks.get(id);
    if (!task) return;

    if (task.status === 'downloading') return;

    task.status = 'downloading';
    task.resumeOnBoot = false;
    this.broadcast('task:updated', task);

    if (task.type === 'youtube') {
      this.startYouTubeDownload(task);
    } else {
      await this.startAria2Download(task);
    }
  }

  private startYouTubeDownload(task: DownloadTask) {
    const child = this.ytdlp.downloadMedia(
      task,
      (prog) => {
        // Ignore late events from a process we already paused or deleted.
        if (!this.tasks.has(task.id) || (task.status === 'paused' && prog.status !== 'downloading')) return;

        task.progress = prog.percent;
        task.downloadedBytes = prog.downloadedBytes;
        task.totalBytes = prog.totalBytes;
        task.speed = prog.speed;
        task.eta = prog.eta;
        task.status = prog.status;
        if (prog.filePath) {
          task.filePath = prog.filePath;
          task.filename = path.basename(prog.filePath);
        }
        if (prog.error) {
          task.errorMessage = prog.error;
        }
        if (prog.status === 'completed') {
          task.completedAt = Date.now();
          this.applyFileSize(task);
          this.ytdlpProcesses.delete(task.id);
        }

        this.broadcast('task:updated', task);
        this.persistSoon();
      },
      { filenameTemplate: this.getSettings().filenameTemplate }
    );

    this.ytdlpProcesses.set(task.id, child);
  }

  private async startAria2Download(task: DownloadTask) {
    try {
      const gid = await this.aria2.rpcCall('aria2.addUri', [
        [task.url],
        {
          dir: task.saveFolder,
          ...(task.filename ? { out: task.filename } : {})
        }
      ]);

      this.aria2GidMap.set(gid, task.id);
      console.log(`[TaskManager] Aria2 started GID ${gid} for task ${task.id}`);
    } catch (e) {
      console.error('[TaskManager] Aria2 addUri failed:', e);
      task.status = 'error';
      task.errorMessage = (e as Error).message;
      this.broadcast('task:updated', task);
      this.persistSoon();
    }
  }

  public async pauseTask(id: string) {
    const task = this.tasks.get(id);
    if (!task) return;

    if (task.type === 'youtube') {
      const proc = this.ytdlpProcesses.get(id);
      if (proc) {
        if (process.platform === 'win32') {
          // Windows has no SIGSTOP: stop yt-dlp and resume later from its .part files.
          task.status = 'paused';
          this.broadcast('task:updated', task);
          proc.kill();
          this.ytdlpProcesses.delete(id);
          this.persistSoon();
          return;
        }
        task.status = 'paused';
        this.broadcast('task:updated', task);
        proc.kill('SIGSTOP');
        this.persistSoon();
      }
    } else {
      // Find aria2 GID
      for (const [gid, taskId] of this.aria2GidMap.entries()) {
        if (taskId === id) {
          try {
            await this.aria2.rpcCall('aria2.pause', [gid]);
            task.status = 'paused';
            this.broadcast('task:updated', task);
            this.persistSoon();
          } catch (e) {
            console.error('Aria2 pause failed:', e);
          }
          break;
        }
      }
    }
  }

  public async resumeTask(id: string) {
    const task = this.tasks.get(id);
    if (!task) return;

    if (task.type === 'youtube') {
      const proc = this.ytdlpProcesses.get(id);
      if (proc && process.platform !== 'win32') {
        proc.kill('SIGCONT');
        task.status = 'downloading';
        this.broadcast('task:updated', task);
      } else {
        // No live process (paused on Windows, or stopped): yt-dlp resumes from .part files.
        task.status = 'paused';
        await this.startTask(id);
      }
    } else {
      for (const [gid, taskId] of this.aria2GidMap.entries()) {
        if (taskId === id) {
          try {
            await this.aria2.rpcCall('aria2.unpause', [gid]);
            task.status = 'downloading';
            this.broadcast('task:updated', task);
          } catch (e) {
            console.error('Aria2 unpause failed:', e);
          }
          break;
        }
      }
    }
  }

  /** Re-open the download after a restart (aria2 continues from its .aria2 control file). */
  public async resumePendingDownloads() {
    const resumable = this.getAllTasks().filter((task) => task.status === 'paused' && task.resumeOnBoot);
    for (const task of resumable) {
      console.log(`[TaskManager] Resuming interrupted download: ${task.title}`);
      await this.startTask(task.id);
    }
  }

  public async deleteTask(id: string, deleteFile = false) {
    const task = this.tasks.get(id);
    if (!task) return;

    if (task.type === 'youtube') {
      const proc = this.ytdlpProcesses.get(id);
      if (proc) {
        proc.kill('SIGTERM');
        this.ytdlpProcesses.delete(id);
      }
    } else {
      for (const [gid, taskId] of this.aria2GidMap.entries()) {
        if (taskId === id) {
          try {
            await this.aria2.rpcCall('aria2.remove', [gid]);
          } catch {
            // May already be stopped
          }
          this.aria2GidMap.delete(gid);
          break;
        }
      }
    }

    if (deleteFile && task.filePath && fs.existsSync(task.filePath)) {
      try {
        fs.unlinkSync(task.filePath);
      } catch (e) {
        console.error('Failed to delete file:', e);
      }
    }

    this.tasks.delete(id);
    this.broadcast('task:deleted', { id });
    this.persistSoon();
  }

  /** Fill in size/progress from the file on disk (progress events can be silent). */
  private applyFileSize(task: DownloadTask, filePath?: string) {
    const target = filePath || task.filePath;
    if (!target) return;
    try {
      const size = fs.statSync(target).size;
      task.filePath = target;
      task.filename = path.basename(target);
      task.totalBytes = size;
      task.downloadedBytes = size;
      task.progress = 100;
      task.speed = 0;
      task.eta = 0;
    } catch {
      // file may not be flushed yet
    }
  }

  private startAria2Polling() {
    this.pollInterval = setInterval(async () => {
      try {
        const active = await this.aria2.rpcCall('aria2.tellActive', []);
        const waiting = await this.aria2.rpcCall('aria2.tellWaiting', [0, 50]);
        const stopped = await this.aria2.rpcCall('aria2.tellStopped', [0, 50]);

        const allAria2Tasks = [...active, ...waiting, ...stopped];

        for (const item of allAria2Tasks) {
          const taskId = this.aria2GidMap.get(item.gid);
          if (!taskId) continue;

          const task = this.tasks.get(taskId);
          if (!task) continue;

          const downloadedBytes = parseInt(item.completedLength, 10) || 0;
          const totalBytes = parseInt(item.totalLength, 10) || 0;
          const speed = parseInt(item.downloadSpeed, 10) || 0;
          const progress = totalBytes > 0 ? (downloadedBytes / totalBytes) * 100 : 0;
          const eta = speed > 0 && totalBytes > downloadedBytes ? Math.round((totalBytes - downloadedBytes) / speed) : 0;

          task.downloadedBytes = downloadedBytes;
          task.totalBytes = totalBytes;
          task.speed = speed;
          task.progress = Math.min(100, Math.round(progress * 10) / 10);
          task.eta = eta;

          if (item.files && item.files.length > 0 && item.files[0].path) {
            task.filePath = item.files[0].path;
            task.filename = path.basename(item.files[0].path);
            if (!task.title || task.title === 'Download') {
              task.title = task.filename;
            }
          }

          if (item.status === 'active') {
            task.status = 'downloading';
          } else if (item.status === 'paused') {
            task.status = 'paused';
          } else if (item.status === 'complete') {
            task.status = 'completed';
            task.completedAt = task.completedAt || Date.now();
            this.applyFileSize(task);
          } else if (item.status === 'error') {
            task.status = 'error';
            task.errorMessage = item.errorMessage || 'Download error';
          }

          this.broadcast('task:updated', task);
          this.persistSoon();
        }
      } catch {
        // quiet polling error
      }
    }, 1000);
  }

  // --- persistence -------------------------------------------------------

  private restoreTasks() {
    try {
      if (!fs.existsSync(this.tasksPath)) return;
      const raw = JSON.parse(fs.readFileSync(this.tasksPath, 'utf8'));
      if (!Array.isArray(raw)) return;

      for (const entry of raw) {
        if (!entry || typeof entry !== 'object') continue;
        const task = entry as DownloadTask;
        if (typeof task.id !== 'string' || typeof task.url !== 'string' || typeof task.createdAt !== 'number') continue;

        if (task.status === 'downloading' || task.status === 'queued') {
          task.status = 'paused';
          task.resumeOnBoot = true;
        }
        task.speed = 0;
        task.eta = 0;

        if (task.status === 'completed') {
          this.applyTaskFileSize(task);
        }

        this.tasks.set(task.id, task);
      }
      console.log(`[TaskManager] Restored ${this.tasks.size} task(s) from ${this.tasksPath}`);
    } catch (err) {
      console.warn('[TaskManager] Could not restore saved tasks:', (err as Error).message);
    }
  }

  private applyTaskFileSize(task: DownloadTask) {
    if (task.filePath) {
      this.applyFileSize(task);
      return;
    }
    // Older records had no filePath; try the folder + filename.
    if (task.filename) {
      const candidate = path.join(task.saveFolder, task.filename);
      if (fs.existsSync(candidate)) this.applyFileSize(task, candidate);
    }
  }

  private persistSoon() {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persistNow();
    }, 1000);
  }

  private persistNow() {
    try {
      fs.mkdirSync(path.dirname(this.tasksPath), { recursive: true });
      const tmp = `${this.tasksPath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.getAllTasks(), null, 2), 'utf8');
      fs.renameSync(tmp, this.tasksPath);
    } catch (err) {
      console.warn('[TaskManager] Could not save tasks:', (err as Error).message);
    }
  }

  public destroy() {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
    }
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    for (const proc of this.ytdlpProcesses.values()) {
      proc.kill('SIGTERM');
    }
    this.persistNow();
  }
}
