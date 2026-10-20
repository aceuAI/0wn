import React from 'react';
import {
  Play,
  Pause,
  Trash2,
  FolderOpen,
  Video,
  FileDown,
  Copy,
  ExternalLink,
  CheckCircle2,
  AlertCircle,
  HardDrive
} from 'lucide-react';
import type { DownloadTask } from '../../shared/types.js';
import { baseName, formatBytes, formatSpeed, formatEta } from '../lib/utils.js';

interface TaskItemProps {
  task: DownloadTask;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onDelete: (id: string) => void;
  onOpenFile: (task: DownloadTask) => void;
  onReveal: (task: DownloadTask) => void;
  onCopyPath: (task: DownloadTask) => void;
}

export const TaskItem: React.FC<TaskItemProps> = ({
  task,
  onPause,
  onResume,
  onDelete,
  onOpenFile,
  onReveal,
  onCopyPath,
}) => {
  const isCompleted = task.status === 'completed';
  const isDownloading = task.status === 'downloading';
  const isPaused = task.status === 'paused';
  const isError = task.status === 'error';

  return (
    <div className="group relative bg-zinc-900/90 hover:bg-zinc-900 border border-zinc-800/80 hover:border-zinc-700/80 rounded-2xl p-4 transition-all duration-200 shadow-sm">
      <div className="flex items-start gap-4">
        {/* Thumbnail or File Icon */}
        <div className="relative w-16 h-16 sm:w-20 sm:h-20 rounded-xl overflow-hidden bg-zinc-950 border border-zinc-800 flex items-center justify-center shrink-0">
          {task.thumbnailUrl ? (
            <img
              src={task.thumbnailUrl}
              alt={task.title}
              className="w-full h-full object-cover"
            />
          ) : task.type === 'youtube' ? (
            <div className="w-full h-full flex flex-col items-center justify-center bg-red-950/20 text-red-500">
              <Video className="w-8 h-8" />
            </div>
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center bg-purple-950/20 text-purple-400">
              <FileDown className="w-8 h-8" />
            </div>
          )}

          {/* Type Badge */}
          <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-black/80 backdrop-blur-xs text-zinc-300 border border-white/10">
            {task.type === 'youtube' ? 'Media' : 'File'}
          </span>
        </div>

        {/* Info Column */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2 mb-1">
            <h3 className="text-sm font-semibold text-zinc-100 truncate group-hover:text-purple-300 transition" title={task.title}>
              {task.title}
            </h3>

            {/* Actions */}
            <div className="flex items-center gap-1.5 opacity-90 group-hover:opacity-100 transition shrink-0">
              {isDownloading && (
                <button
                  onClick={() => onPause(task.id)}
                  title="Pause download"
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition"
                >
                  <Pause className="w-4 h-4" />
                </button>
              )}
              {isPaused && (
                <button
                  onClick={() => onResume(task.id)}
                  title="Resume download"
                  className="p-1.5 rounded-lg text-emerald-400 hover:text-emerald-300 hover:bg-zinc-800 transition"
                >
                  <Play className="w-4 h-4 fill-current" />
                </button>
              )}
              {isCompleted && task.filePath && (
                <>
                  <button
                    onClick={() => onOpenFile(task)}
                    title="Open file"
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition"
                  >
                    <ExternalLink className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => onReveal(task)}
                    title="Show in folder"
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition"
                  >
                    <FolderOpen className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => onCopyPath(task)}
                    title="Copy file path"
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition"
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                </>
              )}
              <button
                onClick={() => onDelete(task.id)}
                title="Remove task"
                className="p-1.5 rounded-lg text-zinc-500 hover:text-red-400 hover:bg-zinc-800 transition"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* URL / Path preview */}
          <p className="text-xs text-zinc-500 truncate mb-2 font-mono">
            {task.filename || task.url}
          </p>

          {/* Progress Bar */}
          <div className="w-full h-2 bg-zinc-950 rounded-full overflow-hidden border border-zinc-800/60 p-[1px] mb-2.5">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                isCompleted
                  ? 'bg-emerald-500'
                  : isError
                  ? 'bg-red-500'
                  : isPaused
                  ? 'bg-amber-500'
                  : 'bg-gradient-to-r from-purple-500 to-indigo-500'
              }`}
              style={{ width: `${Math.min(100, Math.max(0, task.progress))}%` }}
            />
          </div>

          {/* Bottom stats row */}
          <div className="flex flex-wrap items-center justify-between text-xs text-zinc-400 gap-2">
            <div className="flex items-center gap-3">
              {isCompleted ? (
                <span className="flex items-center gap-1 text-emerald-400 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Completed
                </span>
              ) : isError ? (
                <span className="flex items-center gap-1 text-red-400 font-medium truncate max-w-[200px]" title={task.errorMessage}>
                  <AlertCircle className="w-3.5 h-3.5" /> Error: {task.errorMessage || 'Failed'}
                </span>
              ) : isPaused ? (
                <span className="flex items-center gap-1 text-amber-400 font-medium">
                  <Pause className="w-3.5 h-3.5" /> Paused
                </span>
              ) : (
                <span className="text-purple-300 font-medium">
                  {task.progress.toFixed(1)}%
                </span>
              )}

              {task.totalBytes > 0 || task.downloadedBytes > 0 ? (
                <span>
                  {formatBytes(task.downloadedBytes)}
                  {task.totalBytes > 0 && ` / ${formatBytes(task.totalBytes)}`}
                </span>
              ) : isCompleted ? (
                <span className="text-zinc-500">Size unknown</span>
              ) : null}

              {task.quality && (
                <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-[10px] text-zinc-300 uppercase">
                  {task.quality}
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 font-mono text-[11px] text-zinc-400">
              {isDownloading && (
                <>
                  <span className="text-zinc-200 font-medium">{formatSpeed(task.speed)}</span>
                  <span>•</span>
                  <span>ETA {formatEta(task.eta)}</span>
                </>
              )}
              {isCompleted && task.saveFolder && (
                <span className="flex items-center gap-1 text-zinc-500" title={task.saveFolder}>
                  <HardDrive className="w-3 h-3" /> {baseName(task.saveFolder) || 'Downloads'}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
