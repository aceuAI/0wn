import React, { useMemo, useState } from 'react';
import { X, Search, Video, Download, Sparkles, Loader2, AlertCircle, FolderOpen, Folder } from 'lucide-react';
import type { AppSettings, YouTubeMediaInfo } from '../../shared/types.js';
import { formatDuration } from '../lib/utils.js';
import { DirectoryBrowser } from './DirectoryBrowser.js';

interface AddTaskModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings | null;
  onAdd: (data: {
    url: string;
    title?: string;
    quality?: string;
    format?: string;
    type?: 'direct' | 'youtube' | 'torrent';
    saveFolder?: string;
  }) => Promise<void>;
}

export const AddTaskModal: React.FC<AddTaskModalProps> = ({ isOpen, onClose, settings, onAdd }) => {
  const [url, setUrl] = useState('');
  const [isProbing, setIsProbing] = useState(false);
  const [mediaInfo, setMediaInfo] = useState<YouTubeMediaInfo | null>(null);
  const [selectedQuality, setSelectedQuality] = useState('best');
  const [probeError, setProbeError] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [folderOverride, setFolderOverride] = useState('');
  const [browserOpen, setBrowserOpen] = useState(false);
  const [picking, setPicking] = useState(false);

  const isYouTube = /(?:youtube\.com\/(?:watch|shorts|embed)|youtu\.be\/)/i.test(url);
  const isTorrent = /^magnet:|\.torrent(\?|$)/i.test(url);

  const folderKey = isYouTube ? (selectedQuality === 'audio' ? 'audio' : 'video') : isTorrent ? 'torrents' : 'files';
  const defaultFolder = settings?.folders[folderKey] || '';
  const effectiveFolder = folderOverride || defaultFolder;

  const folderChoices = useMemo(() => {
    const candidates = [
      ...(settings ? Object.values(settings.folders) : []),
      ...(settings?.recentFolders ?? [])
    ];
    return Array.from(new Set(candidates)).filter((folder) => folder && folder !== defaultFolder);
  }, [settings, defaultFolder]);

  if (!isOpen) return null;

  const handleProbe = async () => {
    if (!url.trim()) return;
    setIsProbing(true);
    setProbeError('');
    setMediaInfo(null);

    try {
      const res = await fetch('/api/media/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim() })
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Probe failed');
      }
      const data: YouTubeMediaInfo = await res.json();
      setMediaInfo(data);
      setCustomTitle(data.title);
    } catch (e) {
      setProbeError((e as Error).message);
    } finally {
      setIsProbing(false);
    }
  };

  const pickNativeFolder = async () => {
    setPicking(true);
    try {
      const res = await fetch('/api/system/pick-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initial: effectiveFolder || undefined })
      });
      const data = await res.json();
      if (res.ok && data.path) setFolderOverride(data.path);
      else if (!res.ok) setBrowserOpen(true);
    } catch {
      setBrowserOpen(true);
    } finally {
      setPicking(false);
    }
  };

  const resetForm = () => {
    setUrl('');
    setMediaInfo(null);
    setCustomTitle('');
    setProbeError('');
    setFolderOverride('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;

    setIsSubmitting(true);
    try {
      await onAdd({
        url: url.trim(),
        title: customTitle || (mediaInfo ? mediaInfo.title : undefined),
        quality: selectedQuality,
        type: isYouTube ? 'youtube' : undefined,
        saveFolder: folderOverride || undefined
      });
      onClose();
      resetForm();
    } catch (err) {
      setProbeError((err as Error).message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200">
        <div className="relative w-full max-w-2xl bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-800">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-gradient-to-tr from-purple-600 to-indigo-500 flex items-center justify-center text-white shadow-lg shadow-purple-500/20">
                <Download className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-zinc-100">Add New Download</h2>
                <p className="text-xs text-zinc-400">Direct file URL, YouTube video or magnet link</p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="p-2 text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/80 rounded-lg transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Form Body */}
          <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-5">
            {/* URL Input */}
            <div>
              <label className="block text-xs font-semibold text-zinc-300 uppercase tracking-wider mb-2">
                Source URL
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <input
                    type="text"
                    placeholder="https://www.youtube.com/watch?v=... or direct link"
                    value={url}
                    onChange={(e) => {
                      setUrl(e.target.value);
                      if (probeError) setProbeError('');
                    }}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-4 py-2.5 text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-purple-500/50 focus:border-purple-500 transition"
                    autoFocus
                  />
                  {isYouTube && (
                    <span className="absolute right-3 top-2.5 px-2 py-0.5 rounded text-[10px] font-medium bg-red-500/20 text-red-400 border border-red-500/30 flex items-center gap-1">
                      <Video className="w-3 h-3" /> YouTube Media
                    </span>
                  )}
                </div>
                {isYouTube && (
                  <button
                    type="button"
                    onClick={handleProbe}
                    disabled={isProbing || !url.trim()}
                    className="px-4 py-2.5 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-zinc-200 rounded-xl text-sm font-medium flex items-center gap-2 border border-zinc-700 transition"
                  >
                    {isProbing ? <Loader2 className="w-4 h-4 animate-spin text-purple-400" /> : <Search className="w-4 h-4" />}
                    Inspect
                  </button>
                )}
              </div>
            </div>

            {/* Error Message */}
            {probeError && (
              <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl flex items-start gap-2.5 text-red-400 text-xs">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{probeError}</span>
              </div>
            )}

            {/* Media Info preview if discovered */}
            {mediaInfo && (
              <div className="p-4 bg-zinc-950/80 border border-purple-500/30 rounded-xl flex gap-4 animate-in fade-in duration-200">
                {mediaInfo.thumbnail && (
                  <img
                    src={mediaInfo.thumbnail}
                    alt={mediaInfo.title}
                    className="w-36 h-22 object-cover rounded-lg border border-zinc-800 shadow"
                  />
                )}
                <div className="flex-1 min-w-0 flex flex-col justify-center">
                  <span className="text-[11px] font-medium text-purple-400 uppercase tracking-wider flex items-center gap-1">
                    <Sparkles className="w-3 h-3" /> Parabolic Discovery
                  </span>
                  <h4 className="text-sm font-semibold text-zinc-100 truncate mt-0.5">{mediaInfo.title}</h4>
                  <div className="flex items-center gap-3 text-xs text-zinc-400 mt-1">
                    {mediaInfo.uploader && <span>By {mediaInfo.uploader}</span>}
                    <span>•</span>
                    <span>Duration: {formatDuration(mediaInfo.duration)}</span>
                  </div>
                </div>
              </div>
            )}

            {/* Save location */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="block text-xs font-semibold text-zinc-300 uppercase tracking-wider">
                  Save to
                </label>
                {folderOverride && (
                  <button
                    type="button"
                    onClick={() => setFolderOverride('')}
                    className="text-[10px] text-purple-400 hover:text-purple-300 transition"
                  >
                    Use default
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                <select
                  value={folderOverride}
                  onChange={(e) => setFolderOverride(e.target.value)}
                  className="flex-1 min-w-0 bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs font-mono text-zinc-200 focus:outline-none focus:border-purple-500"
                >
                  <option value="">Default — {defaultFolder || 'your download folder'}</option>
                  {folderChoices.map((folder) => (
                    <option key={folder} value={folder}>
                      {folder}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={pickNativeFolder}
                  disabled={picking}
                  className="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-zinc-200 border border-zinc-700 text-xs flex items-center gap-1.5 transition shrink-0"
                >
                  {picking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FolderOpen className="w-3.5 h-3.5" />}
                  Browse…
                </button>
                <button
                  type="button"
                  onClick={() => setBrowserOpen(true)}
                  title="Browse without the system dialog"
                  className="p-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 border border-zinc-800 transition shrink-0"
                >
                  <Folder className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="mt-1.5 text-[10px] text-zinc-500 font-mono truncate" title={effectiveFolder}>
                {effectiveFolder || 'Loading folder…'}
              </p>
            </div>

            {/* Quality Options for YouTube */}
            {isYouTube && (
              <div>
                <label className="block text-xs font-semibold text-zinc-300 uppercase tracking-wider mb-2">
                  Download Quality / Format
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[
                    { id: 'best', label: 'Best Quality', sub: 'Max resolution & bitrate' },
                    { id: '1080p', label: '1080p Full HD', sub: 'Balanced crisp video' },
                    { id: '720p', label: '720p HD', sub: 'Fast download' },
                    { id: 'audio', label: 'Audio Only (MP3)', sub: '320kbps audio + tags' },
                  ].map((q) => (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => setSelectedQuality(q.id)}
                      className={`p-3 rounded-xl border text-left flex flex-col transition ${
                        selectedQuality === q.id
                          ? 'bg-purple-600/10 border-purple-500 text-purple-200 ring-1 ring-purple-500'
                          : 'bg-zinc-950 border-zinc-800 hover:border-zinc-700 text-zinc-300'
                      }`}
                    >
                      <span className="text-xs font-semibold">{q.label}</span>
                      <span className="text-[10px] text-zinc-500 mt-0.5">{q.sub}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Title Override */}
            <div>
              <label className="block text-xs font-semibold text-zinc-300 uppercase tracking-wider mb-1.5">
                Custom Title (Optional)
              </label>
              <input
                type="text"
                placeholder="Leave blank to use original title"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-4 py-2 text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-purple-500 transition"
              />
            </div>

            {/* Action Buttons */}
            <div className="flex items-center justify-end gap-3 pt-3 border-t border-zinc-800">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-zinc-400 hover:text-zinc-200 transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting || !url.trim()}
                className="px-5 py-2.5 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white rounded-xl text-sm font-medium shadow-lg shadow-purple-600/20 disabled:opacity-50 flex items-center gap-2 transition"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" /> Adding...
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4" /> Start Download
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      </div>

      <DirectoryBrowser
        isOpen={browserOpen}
        initialPath={effectiveFolder || undefined}
        title="Choose where to save this download"
        onSelect={(path) => {
          setFolderOverride(path);
          setBrowserOpen(false);
        }}
        onClose={() => setBrowserOpen(false)}
      />
    </>
  );
};
