import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Folder,
  FolderOpen,
  Gauge,
  HardDrive,
  Loader2,
  Save,
  Settings as SettingsIcon,
  X
} from 'lucide-react';
import type { AppSettings, BinaryStatusMap, DownloadFolders, SettingsError } from '../../shared/types.js';
import { DirectoryBrowser } from './DirectoryBrowser.js';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings | null;
  health: { binaries: BinaryStatusMap; port: number; settingsPath?: string } | null;
  onSaved: (settings: AppSettings) => void;
}

type FolderKey = keyof DownloadFolders;

const FOLDER_FIELDS: Array<{ key: FolderKey; label: string; hint: string }> = [
  { key: 'video', label: 'Video downloads', hint: 'YouTube and other video files' },
  { key: 'audio', label: 'Audio downloads', hint: 'MP3 extractions and music' },
  { key: 'files', label: 'Regular files', hint: 'Direct links, archives, documents' },
  { key: 'torrents', label: 'Torrents', hint: 'Magnet links and .torrent jobs' }
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  health,
  onSaved
}) => {
  const [draft, setDraft] = useState<AppSettings | null>(null);
  const [errors, setErrors] = useState<SettingsError[]>([]);
  const [saving, setSaving] = useState(false);
  const [browsing, setBrowsing] = useState<FolderKey | null>(null);
  const [busyField, setBusyField] = useState<FolderKey | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setDraft(settings ? JSON.parse(JSON.stringify(settings)) : null);
    setErrors([]);
    setBrowsing(null);
  }, [isOpen, settings]);

  if (!isOpen || !draft) return null;

  const errorFor = (field: string) => errors.find((error) => error.field === field || error.field === `folders.${field}`);

  const setFolder = (key: FolderKey, value: string) => {
    setDraft({ ...draft, folders: { ...draft.folders, [key]: value } });
  };

  const pickNative = async (key: FolderKey) => {
    setBusyField(key);
    try {
      const res = await fetch('/api/system/pick-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initial: draft.folders[key] })
      });
      const data = await res.json();
      if (res.ok && data.path) {
        setFolder(key, data.path);
      } else if (!res.ok) {
        // Native dialogs can be blocked; fall back to the in-app browser.
        setBrowsing(key);
      }
    } catch {
      setBrowsing(key);
    } finally {
      setBusyField(null);
    }
  };

  const save = async () => {
    setSaving(true);
    setErrors([]);
    try {
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft)
      });
      const data = await res.json();
      if (!res.ok) {
        setErrors(Array.isArray(data.errors) ? data.errors : [{ field: 'settings', message: data.error || 'Could not save settings.' }]);
        return;
      }
      onSaved(data as AppSettings);
      onClose();
    } catch (e) {
      setErrors([{ field: 'settings', message: (e as Error).message }]);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
        <div className="w-full max-w-3xl bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl flex flex-col max-h-[90vh]">
          <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-800">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-purple-600 to-indigo-500 flex items-center justify-center text-white shadow-lg shadow-purple-600/20">
                <SettingsIcon className="w-4.5 h-4.5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-zinc-100">Settings</h2>
                <p className="text-[11px] text-zinc-500">Saved locally, applied immediately</p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="p-2 text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 rounded-lg transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-6 py-5 space-y-7">
            {/* Destination folders */}
            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-purple-400" />
                <h3 className="text-xs font-semibold text-zinc-200 uppercase tracking-wider">Destinations</h3>
              </div>

              {FOLDER_FIELDS.map((field) => {
                const fieldError = errorFor(field.key);
                return (
                  <div key={field.key}>
                    <div className="flex items-baseline justify-between mb-1.5">
                      <label className="text-xs font-medium text-zinc-300">{field.label}</label>
                      <span className="text-[10px] text-zinc-600">{field.hint}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        value={draft.folders[field.key]}
                        onChange={(e) => setFolder(field.key, e.target.value)}
                        spellCheck={false}
                        className={`flex-1 min-w-0 bg-zinc-950 border rounded-xl px-3 py-2 text-xs font-mono text-zinc-200 focus:outline-none focus:border-purple-500 ${
                          fieldError ? 'border-red-500/60' : 'border-zinc-800'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => pickNative(field.key)}
                        disabled={busyField === field.key}
                        className="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 border border-zinc-700 flex items-center gap-1.5 shrink-0 transition"
                      >
                        {busyField === field.key ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <FolderOpen className="w-3.5 h-3.5" />
                        )}
                        Browse…
                      </button>
                      <button
                        type="button"
                        onClick={() => setBrowsing(field.key)}
                        title="Browse without the system dialog"
                        className="p-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 border border-zinc-800 transition shrink-0"
                      >
                        <Folder className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {fieldError && <p className="mt-1 text-[11px] text-red-400">{fieldError.message}</p>}
                  </div>
                );
              })}

              {draft.recentFolders.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[10px] text-zinc-600 uppercase tracking-wider">Recent</span>
                  {draft.recentFolders.slice(0, 6).map((folder) => (
                    <button
                      key={folder}
                      type="button"
                      onClick={() => setBrowsing('files')}
                      title={folder}
                      className="px-2 py-1 rounded-md bg-zinc-950 border border-zinc-800 text-[10px] font-mono text-zinc-400 hover:text-zinc-200 hover:border-zinc-700 transition max-w-[180px] truncate"
                    >
                      {folder.split(/[\\/]/).filter(Boolean).pop()}
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Behaviour */}
            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <Gauge className="w-4 h-4 text-indigo-400" />
                <h3 className="text-xs font-semibold text-zinc-200 uppercase tracking-wider">Behaviour</h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">Default quality</label>
                  <select
                    value={draft.preferredQuality}
                    onChange={(e) => setDraft({ ...draft, preferredQuality: e.target.value as AppSettings['preferredQuality'] })}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-zinc-200 focus:outline-none focus:border-purple-500"
                  >
                    <option value="best">Best available</option>
                    <option value="1080p">1080p Full HD</option>
                    <option value="720p">720p HD</option>
                    <option value="audio">Audio only (MP3)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">Speed limit (KB/s, 0 = off)</label>
                  <input
                    type="number"
                    min={0}
                    value={draft.speedLimit}
                    onChange={(e) => setDraft({ ...draft, speedLimit: Number(e.target.value) || 0 })}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-zinc-200 focus:outline-none focus:border-purple-500"
                  />
                  {errorFor('speedLimit') && <p className="mt-1 text-[11px] text-red-400">{errorFor('speedLimit')!.message}</p>}
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">Simultaneous downloads</label>
                  <input
                    type="number"
                    min={1}
                    max={16}
                    value={draft.maxActiveDownloads}
                    onChange={(e) => setDraft({ ...draft, maxActiveDownloads: Number(e.target.value) || 1 })}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-zinc-200 focus:outline-none focus:border-purple-500"
                  />
                  {errorFor('maxActiveDownloads') && (
                    <p className="mt-1 text-[11px] text-red-400">{errorFor('maxActiveDownloads')!.message}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">File name template</label>
                  <input
                    value={draft.filenameTemplate}
                    onChange={(e) => setDraft({ ...draft, filenameTemplate: e.target.value })}
                    spellCheck={false}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs font-mono text-zinc-200 focus:outline-none focus:border-purple-500"
                  />
                  {errorFor('filenameTemplate') && (
                    <p className="mt-1 text-[11px] text-red-400">{errorFor('filenameTemplate')!.message}</p>
                  )}
                </div>
              </div>

              <label className="flex items-start gap-3 p-3 rounded-xl bg-zinc-950/60 border border-zinc-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.resumeOnStart}
                  onChange={(e) => setDraft({ ...draft, resumeOnStart: e.target.checked })}
                  className="mt-0.5 accent-purple-600"
                />
                <span>
                  <span className="block text-xs font-medium text-zinc-200">Resume unfinished downloads on launch</span>
                  <span className="block text-[11px] text-zinc-500">Picks up interrupted downloads where they stopped.</span>
                </span>
              </label>

              <label className="flex items-start gap-3 p-3 rounded-xl bg-zinc-950/60 border border-zinc-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.autoStart}
                  onChange={(e) => setDraft({ ...draft, autoStart: e.target.checked })}
                  className="mt-0.5 accent-purple-600"
                />
                <span>
                  <span className="block text-xs font-medium text-zinc-200">Start downloads automatically</span>
                  <span className="block text-[11px] text-zinc-500">Turn off to queue new tasks until you press resume.</span>
                </span>
              </label>
            </section>

            {/* Engines */}
            {health && (
              <section className="space-y-2">
                <h3 className="text-xs font-semibold text-zinc-200 uppercase tracking-wider">Engines</h3>
                <div className="rounded-xl border border-zinc-800 overflow-hidden">
                  {Object.entries(health.binaries).map(([name, info], index) => (
                    <div
                      key={name}
                      className={`flex items-center gap-3 px-3 py-2.5 text-xs ${
                        index > 0 ? 'border-t border-zinc-800/70' : ''
                      }`}
                    >
                      {info.available ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      )}
                      <span className="text-zinc-200 font-medium w-16">{name}</span>
                      <span className="text-[10px] text-zinc-500 font-mono truncate flex-1" title={info.path}>
                        {info.version ? `v${info.version} — ` : ''}
                        {info.path}
                      </span>
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-zinc-500">
                  Missing an engine? Run <code className="px-1 py-0.5 bg-zinc-950 border border-zinc-800 rounded font-mono">npm run setup</code> and restart 0wn.
                </p>
              </section>
            )}

            {/* Extension */}
            <section className="space-y-1.5">
              <h3 className="text-xs font-semibold text-zinc-200 uppercase tracking-wider">Brave extension</h3>
              <p className="text-[11px] text-zinc-500">
                The extension connects to <code className="px-1 py-0.5 bg-zinc-950 border border-zinc-800 rounded font-mono">http://127.0.0.1:{health?.port ?? draft.port}</code> and now
                uses these quality and folder defaults.
              </p>
            </section>

            {errors.length > 0 && (
              <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-[11px] text-red-300 space-y-1">
                {errors.map((error, index) => (
                  <p key={`${error.field}-${index}`}>{error.message}</p>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-zinc-800">
            <span className="text-[10px] text-zinc-600 font-mono truncate" title={health?.settingsPath}>
              {health?.settingsPath ? health.settingsPath : ''}
            </span>
            <div className="flex items-center gap-2">
              <button onClick={onClose} className="px-4 py-2 text-xs text-zinc-400 hover:text-zinc-200 transition">
                Cancel
              </button>
              <button
                onClick={save}
                disabled={saving}
                className="px-4 py-2 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs font-semibold rounded-xl shadow-lg shadow-purple-600/20 disabled:opacity-50 flex items-center gap-2 transition"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                Save settings
              </button>
            </div>
          </div>
        </div>
      </div>

      <DirectoryBrowser
        isOpen={browsing !== null}
        initialPath={browsing ? draft.folders[browsing] : undefined}
        title={browsing ? `Choose ${FOLDER_FIELDS.find((f) => f.key === browsing)?.label.toLowerCase()}` : 'Choose a folder'}
        onSelect={(path) => {
          if (browsing) setFolder(browsing, path);
          setBrowsing(null);
        }}
        onClose={() => setBrowsing(null)}
      />
    </>
  );
};
