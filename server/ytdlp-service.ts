import { spawn, ChildProcess } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { getBinaries } from './aria2-service';
import { DEFAULT_FILENAME_TEMPLATE } from '../shared/types.js';
import type { YouTubeMediaInfo, YouTubeFormatInfo, DownloadTask } from '../shared/types';

/**
 * Child env with ./bin prepended to PATH so yt-dlp finds deno (JS runtime) and
 * ffmpeg without us having to hardcode absolute paths.
 */
function childEnv(binDir: string): NodeJS.ProcessEnv {
  const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  return {
    ...process.env,
    [pathKey]: `${binDir}${path.delimiter}${process.env[pathKey] || ''}`
  };
}

export class YtdlpService {
  /**
   * Probes a YouTube/media URL using yt-dlp to extract metadata and formats
   * Following Parabolic's DiscoveryService architecture
   */
  public async discoverMedia(url: string): Promise<YouTubeMediaInfo> {
    const { ytdlp, ffmpeg } = getBinaries();
    
    return new Promise((resolve, reject) => {
      const args = [
        url,
        '--dump-single-json',
        '--skip-download',
        '--no-warnings',
        '--no-playlist',
        '--ffmpeg-location', ffmpeg
      ];

      const child = spawn(ytdlp, args, { env: childEnv(path.dirname(ytdlp)) });
      let stdout = '';
      let stderr = '';

      child.stdout.on('data', (d) => { stdout += d.toString(); });
      child.stderr.on('data', (d) => { stderr += d.toString(); });

      child.on('close', (code) => {
        if (code !== 0) {
          return reject(new Error(`yt-dlp failed: ${stderr || 'Unknown error'}`));
        }

        try {
          const data = JSON.parse(stdout);
          const rawFormats = data.formats || [];

          // Group and normalize formats
          const formats: YouTubeFormatInfo[] = [];

          for (const f of rawFormats) {
            const hasVideo = f.vcodec && f.vcodec !== 'none';
            const hasAudio = f.acodec && f.acodec !== 'none';
            
            // Only add meaningful audio or video streams
            if (!hasVideo && !hasAudio) continue;

            formats.push({
              formatId: f.format_id,
              ext: f.ext,
              resolution: f.resolution || (f.height ? `${f.height}p` : undefined),
              fps: f.fps,
              vcodec: f.vcodec !== 'none' ? f.vcodec : undefined,
              acodec: f.acodec !== 'none' ? f.acodec : undefined,
              filesizeApprox: f.filesize || f.filesize_approx,
              note: f.format_note,
              hasVideo: !!hasVideo,
              hasAudio: !!hasAudio
            });
          }

          const mediaInfo: YouTubeMediaInfo = {
            id: data.id || `yt-${Date.now()}`,
            url,
            title: data.title || 'YouTube Media',
            thumbnail: data.thumbnail || (data.thumbnails && data.thumbnails.length ? data.thumbnails[data.thumbnails.length - 1].url : ''),
            duration: data.duration || 0,
            uploader: data.uploader || data.channel,
            formats
          };

          resolve(mediaInfo);
        } catch (e) {
          reject(new Error(`Failed to parse yt-dlp metadata: ${(e as Error).message}`));
        }
      });
    });
  }

  /**
   * Starts a YouTube download process with progress tracking
   * Uses Parabolic's optimized flags for progress parsing, ffmpeg muxing, and metadata embedding
   */
  public downloadMedia(
    task: DownloadTask,
    onProgress: (progress: {
      percent: number;
      speed: number;
      eta: number;
      downloadedBytes: number;
      totalBytes: number;
      status: 'downloading' | 'completed' | 'error';
      filePath?: string;
      error?: string;
    }) => void,
    options: { filenameTemplate?: string } = {}
  ): ChildProcess {
    const { ytdlp, ffmpeg } = getBinaries();

    if (!fs.existsSync(task.saveFolder)) {
      fs.mkdirSync(task.saveFolder, { recursive: true });
    }

    const template =
      options.filenameTemplate && options.filenameTemplate.includes('%(ext)s')
        ? options.filenameTemplate
        : DEFAULT_FILENAME_TEMPLATE;

    const args = [
      task.url,
      '--newline',
      '--progress-template',
      '[0wn] Progress;%(progress.status)s;%(progress.downloaded_bytes)s;%(progress.total_bytes)s;%(progress.total_bytes_estimate)s;%(progress.speed)s;%(progress.eta)s',
      '--progress-delta', '0.5',
      '--no-mtime',
      '--ffmpeg-location', ffmpeg,
      '--paths', task.saveFolder,
      '--paths', `temp:${task.saveFolder}`,
      '--output', template,
      '--print', 'after_move:filepath',
      '--embed-metadata',
      '--embed-thumbnail'
    ];

    // Format selection
    if (task.quality === 'audio') {
      args.push('-x', '--audio-format', 'mp3');
    } else if (task.quality === '1080p') {
      args.push('-f', 'bestvideo[height<=1080]+bestaudio/best[height<=1080]/best');
    } else if (task.quality === '720p') {
      args.push('-f', 'bestvideo[height<=720]+bestaudio/best[height<=720]/best');
    } else if (task.quality === 'best') {
      args.push('-f', 'bestvideo+bestaudio/best');
    } else if (task.format) {
      args.push('-f', task.format);
    }

    console.log(`[YtdlpService] Spawning: ${ytdlp} ${args.join(' ')}`);
    const child = spawn(ytdlp, args, { env: childEnv(path.dirname(ytdlp)) });

    let finalFilePath = '';
    let stderrOutput = '';

    child.stdout.on('data', (chunk) => {
      const lines = chunk.toString().split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;

        if (trimmed.startsWith('[0wn] Progress;')) {
          // Format: [0wn] Progress;status;downloaded;total;total_est;speed;eta
          const parts = trimmed.substring('[0wn] Progress;'.length).split(';');
          const status = parts[0];
          const downloadedBytes = parseInt(parts[1], 10) || 0;
          const totalBytes = parseInt(parts[2], 10) || parseInt(parts[3], 10) || 0;
          const speed = parseFloat(parts[4]) || 0;
          const eta = parseInt(parts[5], 10) || 0;
          const percent = totalBytes > 0 ? (downloadedBytes / totalBytes) * 100 : 0;

          onProgress({
            percent: Math.min(100, Math.round(percent * 10) / 10),
            speed,
            eta,
            downloadedBytes,
            totalBytes,
            status: 'downloading'
          });
        } else if (trimmed.startsWith('/') || /^[a-zA-Z]:\\/.test(trimmed)) {
          // --print after_move:filepath output
          finalFilePath = trimmed;
        }
      }
    });

    child.stderr.on('data', (chunk) => {
      const str = chunk.toString();
      stderrOutput += str;
      // Also check standard yt-dlp progress lines if custom template has not fired yet
      const match = str.match(/\[download\]\s+(\d+\.?\d*)%\s+of\s+~?(\d+\.?\d*)([KMG]iB)\s+at\s+(\d+\.?\d*)([KMG]iB\/s)\s+ETA\s+(\d+:\d+)/);
      if (match) {
        const percent = parseFloat(match[1]);
        onProgress({
          percent,
          speed: 1024 * 1024,
          eta: 10,
          downloadedBytes: 0,
          totalBytes: 0,
          status: 'downloading'
        });
      }
    });

    child.on('close', (code) => {
      if (code === 0) {
        let finalSize = task.totalBytes || task.downloadedBytes || 0;
        if (finalFilePath) {
          try {
            finalSize = fs.statSync(finalFilePath).size;
          } catch {
            // keep the reported size if the path cannot be stat'ed
          }
        }
        onProgress({
          percent: 100,
          speed: 0,
          eta: 0,
          downloadedBytes: finalSize,
          totalBytes: finalSize,
          status: 'completed',
          filePath: finalFilePath || undefined
        });
      } else {
        onProgress({
          percent: task.progress,
          speed: 0,
          eta: 0,
          downloadedBytes: task.downloadedBytes,
          totalBytes: task.totalBytes,
          status: 'error',
          error: stderrOutput || `Process exited with code ${code}`
        });
      }
    });

    return child;
  }
}
