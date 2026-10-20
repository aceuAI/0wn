import { Aria2Daemon } from './aria2-service';
import { YtdlpService } from './ytdlp-service';
import type { DownloadTask, AppSettings, DownloadType } from '../shared/types';
import { ChildProcess } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

export class TaskManager {
  private tasks: Map<string, DownloadTask> = new Map();
  private ytdlpProcesses: Map<string, ChildProcess> = new Map();
  private aria2GidMap: Map<string, string> = new Map(); // aria2 GID -> 0wn taskId
  private aria2: Aria2Daemon;
  private ytdlp: YtdlpService;
  private settings: AppSettings;
  private pollInterval: NodeJS.Timeout | null = null;
  private listeners: Set<(event: string, data: any) => void> = new Set();

  constructor(aria2: Aria2Daemon, ytdlp: YtdlpService) {
    this.aria2 = aria2;
    this.ytdlp = ytdlp;

    const defaultDownloads = path.join(os.homedir(), 'Downloads');
    this.settings = {
      downloadFolder: defaultDownloads,
      maxActiveDownloads: 5,
      speedLimit: 0,
      preferredQuality: 'best',
      autoStart: true,
      port: 6800
    };

    this.startAria2Polling();
  }

  public getSettings(): AppSettings {
    return this.settings;
  }

  public updateSettings(partial: Partial<AppSettings>): AppSettings {
    this.settings = { ...this.settings, ...partial };
    return this.settings;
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
    const id = `task-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const isYt = options.type === 'youtube' || (!options.type && this.isYouTubeUrl(options.url));
    const isTor = options.type === 'torrent' || (!options.type && this.isTorrent(options.url));
    const type: DownloadType = isYt ? 'youtube' : isTor ? 'torrent' : 'direct';

    const saveFolder = options.saveFolder || this.settings.downloadFolder;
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
      quality: options.quality || this.settings.preferredQuality,
      format: options.format
    };

    this.tasks.set(id, task);
    this.broadcast('task:created', task);

    if (this.settings.autoStart) {
      await this.startTask(id);
    }

    return task;
  }

  public async startTask(id: string) {
    const task = this.tasks.get(id);
    if (!task) return;

    if (task.status === 'downloading') return;

    task.status = 'downloading';
    this.broadcast('task:updated', task);

    if (task.type === 'youtube') {
      this.startYouTubeDownload(task);
    } else {
      await this.startAria2Download(task);
    }
  }

  private startYouTubeDownload(task: DownloadTask) {
    const child = this.ytdlp.downloadMedia(task, (prog) => {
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
        this.ytdlpProcesses.delete(task.id);
      }

      this.broadcast('task:updated', task);
    });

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
    }
  }

  public async pauseTask(id: string) {
    const task = this.tasks.get(id);
    if (!task) return;

    if (task.type === 'youtube') {
      const proc = this.ytdlpProcesses.get(id);
      if (proc) {
        proc.kill('SIGSTOP');
        task.status = 'paused';
        this.broadcast('task:updated', task);
      }
    } else {
      // Find aria2 GID
      for (const [gid, taskId] of this.aria2GidMap.entries()) {
        if (taskId === id) {
          try {
            await this.aria2.rpcCall('aria2.pause', [gid]);
            task.status = 'paused';
            this.broadcast('task:updated', task);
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
      if (proc) {
        proc.kill('SIGCONT');
        task.status = 'downloading';
        this.broadcast('task:updated', task);
      } else {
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
            task.completedAt = Date.now();
          } else if (item.status === 'error') {
            task.status = 'error';
            task.errorMessage = item.errorMessage || 'Download error';
          }

          this.broadcast('task:updated', task);
        }
      } catch {
        // quiet polling error
      }
    }, 1000);
  }

  public destroy() {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
    }
    for (const proc of this.ytdlpProcesses.values()) {
      proc.kill('SIGTERM');
    }
  }
}
