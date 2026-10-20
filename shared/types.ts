export type DownloadStatus = 'queued' | 'downloading' | 'paused' | 'completed' | 'error' | 'stopped';

export type DownloadType = 'direct' | 'youtube' | 'torrent';

export type QualityOption = 'best' | '1080p' | '720p' | 'audio';

export interface DownloadTask {
  id: string;
  url: string;
  title: string;
  filename: string;
  type: DownloadType;
  status: DownloadStatus;
  progress: number; // 0 to 100
  downloadedBytes: number;
  totalBytes: number;
  speed: number; // bytes/sec
  eta: number; // seconds
  saveFolder: string;
  filePath?: string;
  thumbnailUrl?: string;
  errorMessage?: string;
  createdAt: number;
  completedAt?: number;
  quality?: string;
  format?: string;
  /** Set when a task was interrupted by an app restart and should auto-resume. */
  resumeOnBoot?: boolean;
}

export interface YouTubeFormatInfo {
  formatId: string;
  ext: string;
  resolution?: string;
  fps?: number;
  vcodec?: string;
  acodec?: string;
  filesizeApprox?: number;
  note?: string;
  hasVideo: boolean;
  hasAudio: boolean;
}

export interface YouTubeMediaInfo {
  id: string;
  url: string;
  title: string;
  thumbnail: string;
  duration: number; // seconds
  uploader?: string;
  formats: YouTubeFormatInfo[];
}

/** Per-kind destination folders, so music never lands in the middle of movies. */
export interface DownloadFolders {
  video: string;
  audio: string;
  files: string;
  torrents: string;
}

export interface AppSettings {
  folders: DownloadFolders;
  maxActiveDownloads: number;
  speedLimit: number; // KB/s, 0 = unlimited
  preferredQuality: QualityOption;
  autoStart: boolean;
  resumeOnStart: boolean;
  port: number;
  filenameTemplate: string;
  recentFolders: string[];
}

export interface SettingsError {
  field: string;
  message: string;
}

export interface DirectoryEntry {
  name: string;
  path: string;
}

export interface DirectoryListing {
  path: string | null;
  parent: string | null;
  entries: DirectoryEntry[];
  roots?: DirectoryEntry[];
}

export interface BinaryInfo {
  path: string;
  available: boolean;
  version?: string;
}

export type BinaryStatusMap = Record<'aria2c' | 'ytdlp' | 'ffmpeg', BinaryInfo>;

export const QUALITY_OPTIONS: QualityOption[] = ['best', '1080p', '720p', 'audio'];

export const DEFAULT_FILENAME_TEMPLATE = '%(title)s [%(id)s].%(ext)s';
