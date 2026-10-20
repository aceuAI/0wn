import React, { useState, useEffect, useRef } from 'react';
import {
  Download,
  Plus,
  Play,
  Pause,
  Settings as SettingsIcon,
  Search,
  Filter,
  CheckCircle2,
  Clock,
  HardDrive,
  Layers,
  ArrowDownCircle,
  Activity,
  Globe,
  ExternalLink,
  ShieldCheck,
  RefreshCw
} from 'lucide-react';
import type { DownloadTask, AppSettings, BinaryStatusMap } from '../shared/types.js';
import { TaskItem } from './components/TaskItem.js';
import { AddTaskModal } from './components/AddTaskModal.js';
import { SettingsModal } from './components/SettingsModal.js';
import { formatSpeed } from './lib/utils.js';

type HealthResponse = {
  status: string;
  version: string;
  port: number;
  settingsPath?: string;
  binaries: BinaryStatusMap;
};

export function App() {
  const [tasks, setTasks] = useState<DownloadTask[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [filter, setFilter] = useState<'all' | 'downloading' | 'completed' | 'media'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [wsConnected, setWsConnected] = useState(false);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);

  const showToast = (message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2800);
  };

  // Fetch initial tasks and settings
  const fetchTasks = async () => {
    try {
      const res = await fetch('/api/tasks');
      if (res.ok) {
        const data = await res.json();
        setTasks(data);
      }
    } catch (e) {
      console.error('Failed to fetch tasks:', e);
    }
  };

  const fetchSettings = async () => {
    try {
      const res = await fetch('/api/settings');
      if (res.ok) {
        const data = await res.json();
        setSettings(data);
      }
    } catch (e) {
      console.error('Failed to fetch settings:', e);
    }
  };

  useEffect(() => {
    fetchTasks();
    fetchSettings();
    fetch('/api/health')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => data && setHealth(data))
      .catch(() => {});

    // WebSocket connection for real-time updates
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    let ws: WebSocket | null = null;
    let reconnectTimer: any = null;

    function connectWs() {
      try {
        ws = new WebSocket(wsUrl);

        ws.onopen = () => {
          setWsConnected(true);
        };

        ws.onmessage = (event) => {
          try {
            const { event: ev, data } = JSON.parse(event.data);
            if (ev === 'tasks:init') {
              setTasks(data);
            } else if (ev === 'task:created') {
              setTasks((prev) => [data, ...prev.filter((t) => t.id !== data.id)]);
            } else if (ev === 'task:updated') {
              setTasks((prev) =>
                prev.map((t) => (t.id === data.id ? { ...t, ...data } : t))
              );
            } else if (ev === 'task:deleted') {
              setTasks((prev) => prev.filter((t) => t.id !== data.id));
            }
          } catch (err) {
            console.error('WS parse error:', err);
          }
        };

        ws.onclose = () => {
          setWsConnected(false);
          reconnectTimer = setTimeout(connectWs, 3000);
        };

        ws.onerror = () => {
          ws?.close();
        };
      } catch (err) {
        reconnectTimer = setTimeout(connectWs, 3000);
      }
    }

    connectWs();

    // Fallback polling every 3 seconds
    const interval = setInterval(fetchTasks, 3000);

    return () => {
      clearInterval(interval);
      clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, []);

  const handleAddTask = async (taskData: any) => {
    const res = await fetch('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(taskData)
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Failed to add task');
    }
    const newTask = await res.json();
    setTasks((prev) => [newTask, ...prev]);
  };

  const handlePause = async (id: string) => {
    await fetch(`/api/tasks/${id}/pause`, { method: 'POST' });
  };

  const handleResume = async (id: string) => {
    await fetch(`/api/tasks/${id}/resume`, { method: 'POST' });
  };

  const handleDelete = async (id: string) => {
    await fetch(`/api/tasks/${id}`, { method: 'DELETE' });
    setTasks((prev) => prev.filter((t) => t.id !== id));
  };

  const handleOpenFile = async (task: DownloadTask) => {
    const res = await fetch(`/api/tasks/${task.id}/open`, { method: 'POST' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      showToast(data.error || 'Could not open that file');
    }
  };

  const handleReveal = async (task: DownloadTask) => {
    const res = await fetch(`/api/tasks/${task.id}/reveal`, { method: 'POST' });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      showToast(data.error || 'Could not open that folder');
    }
  };

  const handleCopyPath = async (task: DownloadTask) => {
    const target = task.filePath || task.saveFolder;
    try {
      await navigator.clipboard.writeText(target);
      showToast('Path copied to clipboard');
    } catch {
      showToast('Could not copy the path');
    }
  };

  // Filter tasks
  const filteredTasks = tasks.filter((t) => {
    const matchesSearch =
      t.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      t.url.toLowerCase().includes(searchQuery.toLowerCase());

    if (!matchesSearch) return false;

    if (filter === 'downloading') return t.status === 'downloading' || t.status === 'queued';
    if (filter === 'completed') return t.status === 'completed';
    if (filter === 'media') return t.type === 'youtube';
    return true;
  });

  // Aggregated Stats
  const totalSpeed = tasks
    .filter((t) => t.status === 'downloading')
    .reduce((acc, t) => acc + (t.speed || 0), 0);

  const activeCount = tasks.filter((t) => t.status === 'downloading').length;
  const completedCount = tasks.filter((t) => t.status === 'completed').length;

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col font-sans">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 bg-zinc-950/80 backdrop-blur-md border-b border-zinc-800/80 px-6 py-3.5">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
          {/* Logo & Branding */}
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-purple-600 via-indigo-600 to-violet-500 flex items-center justify-center text-white shadow-lg shadow-purple-600/30">
              <Download className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-white">0wn</h1>
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-purple-500/10 text-purple-400 border border-purple-500/20">
                  Turbo v1.0
                </span>
              </div>
              <p className="text-[11px] text-zinc-400">Parabolic + Motrix Unified Engine</p>
            </div>
          </div>

          {/* Quick Stats banner in middle */}
          <div className="hidden md:flex items-center gap-6 px-4 py-1.5 bg-zinc-900/60 border border-zinc-800/60 rounded-xl text-xs">
            <div className="flex items-center gap-2">
              <span className="relative flex h-2 w-2">
                <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${wsConnected ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                <span className={`relative inline-flex rounded-full h-2 w-2 ${wsConnected ? 'bg-emerald-500' : 'bg-amber-500'}`} />
              </span>
              <span className="text-zinc-400">Core Engine:</span>
              <span className="font-semibold text-zinc-200">Ready</span>
            </div>

            <div className="h-3.5 w-[1px] bg-zinc-800" />

            <div className="flex items-center gap-2">
              <Activity className="w-3.5 h-3.5 text-purple-400" />
              <span className="text-zinc-400">Speed:</span>
              <span className="font-mono font-medium text-purple-300">
                {formatSpeed(totalSpeed)}
              </span>
            </div>

            <div className="h-3.5 w-[1px] bg-zinc-800" />

            <div className="flex items-center gap-2">
              <Layers className="w-3.5 h-3.5 text-indigo-400" />
              <span className="text-zinc-400">Active:</span>
              <span className="font-mono font-medium text-zinc-200">{activeCount}</span>
            </div>
          </div>

          {/* Right Action buttons */}
          <div className="flex items-center gap-3">
            <button
              onClick={() => setIsSettingsOpen(true)}
              title="Settings"
              className="p-2 rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition"
            >
              <SettingsIcon className="w-4 h-4" />
            </button>
            <button
              onClick={() => setIsAddModalOpen(true)}
              className="px-4 py-2 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white rounded-xl text-sm font-semibold shadow-lg shadow-purple-600/25 flex items-center gap-2 transition cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Add Download
            </button>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-6 space-y-6">
        {/* Missing engine warning */}
        {health && Object.entries(health.binaries).some(([, info]) => !info.available) && (
          <div className="bg-amber-950/40 border border-amber-500/30 rounded-2xl p-4 flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-200/90 space-y-1">
              <p className="font-semibold text-amber-200">Some download engines are missing</p>
              <p>
                Not found:{' '}
                {Object.entries(health.binaries)
                  .filter(([, info]) => !info.available)
                  .map(([name]) => name)
                  .join(', ')}
                . Direct downloads or YouTube downloads will fail until they are installed.
              </p>
              <p>
                Run <code className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-700 font-mono">npm run setup</code> in
                the 0wn folder, then restart <code className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-700 font-mono">npm run dev</code>.
              </p>
            </div>
          </div>
        )}

        {/* Brave Extension Callout Card */}
        <div className="relative overflow-hidden bg-gradient-to-r from-purple-950/40 via-zinc-900 to-indigo-950/30 border border-purple-500/20 rounded-2xl p-5 shadow-lg flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="p-2.5 rounded-xl bg-purple-500/10 border border-purple-500/20 text-purple-400 shrink-0">
              <Globe className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
                Brave Browser Extension Ready
                <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                  Installed in /extension
                </span>
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5 max-w-2xl">
                Load the unpacked extension in Brave (`brave://extensions`) to enable one-click YouTube capture, right-click downloads, and Alt+P instant download directly into 0wn.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-zinc-400 font-mono bg-zinc-950 px-3 py-1.5 rounded-lg border border-zinc-800">
              Listening on {window.location.host}
            </span>
          </div>
        </div>

        {/* Filters and Search Bar */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
          {/* Filter Pills */}
          <div className="flex items-center gap-1.5 bg-zinc-900/80 p-1 rounded-xl border border-zinc-800/80 self-start sm:self-auto">
            {[
              { id: 'all', label: 'All Tasks', count: tasks.length },
              { id: 'downloading', label: 'Active', count: activeCount },
              { id: 'completed', label: 'Completed', count: completedCount },
              { id: 'media', label: 'YouTube / Media', count: tasks.filter(t => t.type === 'youtube').length },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setFilter(tab.id as any)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition flex items-center gap-1.5 ${
                  filter === tab.id
                    ? 'bg-purple-600 text-white shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                    filter === tab.id ? 'bg-purple-800 text-purple-200' : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            ))}
          </div>

          {/* Search Input */}
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search downloads..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-zinc-900/80 border border-zinc-800/80 rounded-xl pl-9 pr-4 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-purple-500 transition"
            />
          </div>
        </div>

        {/* Task List */}
        <div className="space-y-3">
          {filteredTasks.length === 0 ? (
            <div className="border border-dashed border-zinc-800 rounded-2xl p-12 text-center flex flex-col items-center justify-center">
              <div className="w-12 h-12 rounded-full bg-zinc-900 border border-zinc-800 flex items-center justify-center text-zinc-500 mb-3">
                <ArrowDownCircle className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-semibold text-zinc-300">No downloads found</h3>
              <p className="text-xs text-zinc-500 max-w-sm mt-1">
                {searchQuery
                  ? 'No tasks matched your search query.'
                  : 'Get started by clicking Add Download or sending a YouTube video from Brave.'}
              </p>
              <button
                onClick={() => setIsAddModalOpen(true)}
                className="mt-4 px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium rounded-xl border border-zinc-700 transition"
              >
                Add Your First Task
              </button>
            </div>
          ) : (
            filteredTasks.map((task) => (
              <TaskItem
                key={task.id}
                task={task}
                onPause={handlePause}
                onResume={handleResume}
                onDelete={handleDelete}
                onOpenFile={handleOpenFile}
                onReveal={handleReveal}
                onCopyPath={handleCopyPath}
              />
            ))
          )}
        </div>
      </main>

      {/* Add Task Modal */}
      <AddTaskModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        settings={settings}
        onAdd={handleAddTask}
      />

      {/* Settings Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={settings}
        health={health}
        onSaved={(saved) => {
          setSettings(saved);
          showToast('Settings saved');
        }}
      />

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-6 right-6 z-[70] px-4 py-3 rounded-xl bg-zinc-900 border border-purple-500/40 text-xs text-zinc-100 shadow-2xl shadow-black/50 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          {toast}
        </div>
      )}
    </div>
  );
}
