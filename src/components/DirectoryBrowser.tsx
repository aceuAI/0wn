import React, { useEffect, useState } from 'react';
import { ArrowUp, ChevronRight, Folder, HardDrive, Loader2, X } from 'lucide-react';
import type { DirectoryListing } from '../../shared/types.js';

interface DirectoryBrowserProps {
  isOpen: boolean;
  initialPath?: string;
  title?: string;
  onSelect: (path: string) => void;
  onClose: () => void;
}

export const DirectoryBrowser: React.FC<DirectoryBrowserProps> = ({
  isOpen,
  initialPath,
  title = 'Choose a folder',
  onSelect,
  onClose
}) => {
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [manualPath, setManualPath] = useState('');

  const load = async (target?: string) => {
    setLoading(true);
    setError('');
    try {
      const query = target ? `?path=${encodeURIComponent(target)}` : '';
      const res = await fetch(`/api/system/dirs${query}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not open that folder.');
      setListing(data as DirectoryListing);
      setManualPath(data.path || '');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setListing(null);
    setError('');
    load(initialPath || undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialPath]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
      <div className="w-full max-w-2xl bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl flex flex-col max-h-[85vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-zinc-800 border border-zinc-700 flex items-center justify-center text-purple-400">
              <Folder className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">{title}</h2>
              <p className="text-[11px] text-zinc-500 font-mono truncate max-w-lg">
                {listing?.path || 'This PC'}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 rounded-lg transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-4 flex items-center gap-2">
          <button
            onClick={() => load(listing?.parent || undefined)}
            disabled={!listing?.parent && !listing?.roots}
            className="p-2 rounded-lg border border-zinc-800 text-zinc-300 hover:bg-zinc-800 disabled:opacity-40 transition"
            title="Up one level"
          >
            <ArrowUp className="w-4 h-4" />
          </button>
          <input
            value={manualPath}
            onChange={(e) => setManualPath(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && manualPath.trim()) load(manualPath.trim());
            }}
            placeholder="Paste a folder path and press Enter"
            className="flex-1 bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-purple-500"
          />
          <button
            onClick={() => manualPath.trim() && load(manualPath.trim())}
            className="px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 border border-zinc-700 transition"
          >
            Go
          </button>
        </div>

        {error && <p className="px-5 pt-3 text-xs text-red-400">{error}</p>}

        <div className="flex-1 overflow-y-auto px-3 py-3 min-h-[220px]">
          {loading && (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-zinc-400">
              <Loader2 className="w-4 h-4 animate-spin" /> Reading folder…
            </div>
          )}

          {!loading && listing && listing.entries.length === 0 && (
            <p className="text-center text-xs text-zinc-500 py-10">No subfolders here.</p>
          )}

          {!loading &&
            listing?.entries.map((entry) => (
              <button
                key={entry.path}
                onDoubleClick={() => load(entry.path)}
                onClick={() => load(entry.path)}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-left text-xs text-zinc-300 hover:bg-zinc-800/70 transition"
              >
                {listing.roots ? <HardDrive className="w-4 h-4 text-indigo-400" /> : <Folder className="w-4 h-4 text-zinc-500" />}
                <span className="truncate">{entry.name}</span>
                <ChevronRight className="w-3.5 h-3.5 text-zinc-600 ml-auto" />
              </button>
            ))}
        </div>

        <div className="flex items-center justify-between gap-3 px-5 py-4 border-t border-zinc-800">
          <span className="text-[11px] text-zinc-500">Click a folder to open it.</span>
          <div className="flex items-center gap-2">
            <button onClick={onClose} className="px-4 py-2 text-xs text-zinc-400 hover:text-zinc-200 transition">
              Cancel
            </button>
            <button
              onClick={() => listing?.path && onSelect(listing.path)}
              disabled={!listing?.path}
              className="px-4 py-2 bg-purple-600 hover:bg-purple-500 disabled:opacity-40 text-white text-xs font-semibold rounded-lg transition"
            >
              Use this folder
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
