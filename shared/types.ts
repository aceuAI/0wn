export type DownloadStatus = 'queued' | 'downloading' | 'paused' | 'completed' | 'error' | 'stopped';

export type DownloadType = 'direct' | 'youtube' | 'torrent';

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

export interface AppSettings {
  downloadFolder: string;
  maxActiveDownloads: number;
  speedLimit: number; // in KB/s, 0 = unlimited
  preferredQuality: 'best' | '1080p' | '720p' | 'audio';
  autoStart: boolean;
  port: number;
}
