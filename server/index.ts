import express from 'express';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { WebSocketServer, WebSocket } from 'ws';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { Aria2Daemon, getBinaryStatus, refreshBinaryVersions } from './aria2-service';
import { YtdlpService } from './ytdlp-service';
import { DuplicateTaskError, TaskManager } from './task-manager';
import { SettingsStore } from './settings-store';
import { listDirectory, openPath, pathIsInside, pickFolderNative, revealPath } from './system-service';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(PROJECT_ROOT, 'dist');
const VERSION = '1.0.0';

const cliArgs = process.argv.slice(2);

export async function createServer(options: { dev?: boolean; port?: number; settingsDir?: string } = {}) {
  const envPort = parseInt(process.env.PORT || '', 10);
  const port =
    options.port ?? (Number.isInteger(envPort) && envPort > 0 && envPort < 65536 ? envPort : 6800);
  // Dev mode = Vite middleware (hot reload). Production = prebuilt ./dist.
  const useVite = options.dev ?? !fs.existsSync(path.join(DIST_DIR, 'index.html'));

  const app = express();
  const server = http.createServer(app);

  // noServer: we route upgrades ourselves so Vite's HMR socket can share the port.
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const pathname = (req.url || '').split('?')[0];
    if (pathname === '/ws') {
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    }
    // Anything else (e.g. Vite HMR) is handled by Vite's own upgrade listener.
  });

  // Initialize services
  const settingsStore = new SettingsStore(options.settingsDir);
  const aria2 = new Aria2Daemon(6801);
  const ytdlp = new YtdlpService();
  const taskManager = new TaskManager(aria2, ytdlp, settingsStore);

  // Attempt to start Aria2 daemon
  try {
    await aria2.start();
    await aria2.applyGlobalOptions({
      maxConcurrentDownloads: settingsStore.settings.maxActiveDownloads,
      speedLimitKBps: settingsStore.settings.speedLimit
    });
    await taskManager.resumePendingDownloads();
  } catch {
    // Missing/failed aria2c is reported through /api/health; YouTube downloads still work.
  }

  refreshBinaryVersions();

  /** Only 0wn's own UI and its browser extension may change state. */
  const isTrustedOrigin = (origin?: string): boolean => {
    if (!origin) return true; // curl, native clients, same-origin GETs
    if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin)) return true;
    return /^(chrome|moz|safari-web)-extension:\/\//i.test(origin);
  };

  /** A download may only write into the user's home or a folder they configured/picked. */
  const isAllowedSavePath = (candidate: unknown): boolean => {
    if (typeof candidate !== 'string' || !candidate.trim()) return false;
    const resolved = path.resolve(candidate);
    const settings = settingsStore.settings;
    const roots = [os.homedir(), ...Object.values(settings.folders), ...settings.recentFolders];
    return roots.some((root) => pathIsInside(resolved, root));
  };

  // Middleware
  app.use(express.json());

  // CORS for Brave browser extension and local clients
  app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization');
    if (req.method === 'OPTIONS') {
      return res.sendStatus(200);
    }
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !isTrustedOrigin(req.headers.origin)) {
      return res.status(403).json({ error: 'Blocked: this request did not come from 0wn or its extension.' });
    }
    next();
  });

  // WebSocket connections for real-time task updates
  const clients = new Set<WebSocket>();

  wss.on('connection', (ws) => {
    clients.add(ws);
    // Send initial snapshot of all tasks
    ws.send(JSON.stringify({ event: 'tasks:init', data: taskManager.getAllTasks() }));

    ws.on('message', async (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.action === 'getTasks') {
          ws.send(JSON.stringify({ event: 'tasks:init', data: taskManager.getAllTasks() }));
        }
      } catch (e) {
        console.error('WS message error:', e);
      }
    });

    ws.on('close', () => {
      clients.delete(ws);
    });
  });

  // Broadcast to all WS clients
  taskManager.addListener((event, data) => {
    const payload = JSON.stringify({ event, data });
    for (const client of clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  });

  // --- REST API ROUTES ---

  // Health / discovery
  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      app: '0wn',
      version: VERSION,
      port,
      mode: useVite ? 'dev' : 'production',
      binaries: getBinaryStatus(),
      settingsPath: settingsStore.filePath,
      activeTasks: taskManager.getAllTasks().filter(t => t.status === 'downloading').length
    });
  });

  // Get all tasks
  app.get('/api/tasks', (req, res) => {
    res.json(taskManager.getAllTasks());
  });

  // Probe / Inspect a YouTube or media URL (Parabolic discovery)
  app.post('/api/media/probe', async (req, res) => {
    const { url } = req.body;
    if (!url) {
      return res.status(400).json({ error: 'URL is required' });
    }

    try {
      const mediaInfo = await ytdlp.discoverMedia(url);
      res.json(mediaInfo);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Create a new task (file or YouTube)
  app.post('/api/tasks', async (req, res) => {
    const { url, title, filename, type, quality, format, saveFolder } = req.body;
    if (!url) {
      return res.status(400).json({ error: 'URL is required' });
    }
    if (saveFolder !== undefined && !isAllowedSavePath(saveFolder)) {
      return res.status(400).json({ error: 'That folder is not available to 0wn. Pick it in Settings first.' });
    }

    try {
      // If it's a YouTube URL and no title/thumbnail provided, probe briefly in background
      let thumbnail: string | undefined;
      let resolvedTitle: string | undefined = title;

      if (taskManager.isYouTubeUrl(url) && !resolvedTitle) {
        try {
          const info = await ytdlp.discoverMedia(url);
          resolvedTitle = info.title;
          thumbnail = info.thumbnail;
        } catch {
          // ignore probe error on fast add
        }
      }

      const task = await taskManager.addTask({
        url,
        title: resolvedTitle,
        filename,
        type,
        quality,
        format,
        saveFolder,
        thumbnailUrl: thumbnail
      });

      res.status(201).json(task);
    } catch (err) {
      if (err instanceof DuplicateTaskError) {
        return res.status(409).json({ error: err.message, taskId: err.task.id });
      }
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Extension Integration Endpoint: one-click send from Brave extension
  app.post('/api/extension/download', async (req, res) => {
    const { url, pageUrl, title, quality } = req.body;
    const downloadUrl = url || pageUrl;

    if (!downloadUrl) {
      return res.status(400).json({ error: 'No URL provided' });
    }

    console.log(`[Extension] Received download request for: ${downloadUrl}`);

    try {
      const isYt = taskManager.isYouTubeUrl(downloadUrl);
      let resolvedTitle = title;
      let thumbnail: string | undefined;

      if (isYt && !resolvedTitle) {
        try {
          const info = await ytdlp.discoverMedia(downloadUrl);
          resolvedTitle = info.title;
          thumbnail = info.thumbnail;
        } catch {
          // fallback
        }
      }

      const task = await taskManager.addTask({
        url: downloadUrl,
        title: resolvedTitle,
        thumbnailUrl: thumbnail,
        quality: quality || settingsStore.settings.preferredQuality
      });

      res.json({
        success: true,
        taskId: task.id,
        title: task.title,
        saveFolder: task.saveFolder,
        quality: task.quality
      });
    } catch (err) {
      if (err instanceof DuplicateTaskError) {
        return res.status(409).json({ success: false, error: err.message, taskId: err.task.id });
      }
      console.error('[Extension] Error creating download:', err);
      res.status(500).json({ success: false, error: (err as Error).message });
    }
  });

  // Task actions: pause, resume, delete
  app.post('/api/tasks/:id/pause', async (req, res) => {
    await taskManager.pauseTask(req.params.id);
    res.json({ success: true });
  });

  app.post('/api/tasks/:id/resume', async (req, res) => {
    await taskManager.resumeTask(req.params.id);
    res.json({ success: true });
  });

  app.delete('/api/tasks/:id', async (req, res) => {
    const deleteFile = req.query.deleteFile === 'true';
    await taskManager.deleteTask(req.params.id, deleteFile);
    res.json({ success: true });
  });

  // Open the downloaded file / reveal it in the OS file manager
  app.post('/api/tasks/:id/open', async (req, res) => {
    const task = taskManager.getTask(req.params.id);
    if (!task?.filePath) return res.status(404).json({ error: 'No file for this download yet.' });
    try {
      await openPath(task.filePath);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/tasks/:id/reveal', async (req, res) => {
    const task = taskManager.getTask(req.params.id);
    if (!task?.filePath) return res.status(404).json({ error: 'No file for this download yet.' });
    try {
      await revealPath(task.filePath);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Settings
  app.get('/api/settings', (req, res) => {
    res.json(settingsStore.settings);
  });

  app.put('/api/settings', async (req, res) => {
    const result = settingsStore.update(req.body);
    if (!result.ok) {
      return res.status(400).json({ error: result.errors[0]?.message || 'Invalid settings.', errors: result.errors });
    }

    await aria2.applyGlobalOptions({
      maxConcurrentDownloads: result.settings.maxActiveDownloads,
      speedLimitKBps: result.settings.speedLimit
    });

    res.json(result.settings);
  });

  // Folder picker (native dialog) + in-app browser fallback
  app.post('/api/system/pick-folder', async (req, res) => {
    const initial = typeof req.body?.initial === 'string' ? req.body.initial : undefined;
    try {
      const picked = await pickFolderNative(initial);
      if (!picked) return res.json({ cancelled: true });
      settingsStore.addRecentFolder(picked);
      res.json({ path: picked });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message, nativeUnavailable: true });
    }
  });

  app.get('/api/system/dirs', (req, res) => {
    const target = typeof req.query.path === 'string' && req.query.path.trim() ? req.query.path : undefined;
    try {
      res.json(listDirectory(target));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --- DASHBOARD ---
  if (useVite) {
    // Vite in middleware mode: same origin/port as the API and websocket, no proxy needed.
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      configFile: path.join(PROJECT_ROOT, 'vite.config.ts'),
      server: { middlewareMode: true, hmr: { server } },
      appType: 'spa'
    });

    app.use(vite.middlewares);

    app.use(async (req, res, next) => {
      if (req.method !== 'GET' || req.originalUrl.startsWith('/api')) return next();
      try {
        const template = fs.readFileSync(path.join(PROJECT_ROOT, 'index.html'), 'utf-8');
        const html = await vite.transformIndexHtml(req.originalUrl, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (err) {
        next(err);
      }
    });
  } else if (fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    app.use(express.static(DIST_DIR));
    app.get('*', (req, res) => {
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  } else {
    app.get('/', (req, res) => {
      res
        .status(500)
        .type('html')
        .send(
          `<body style="font-family:system-ui;background:#09090b;color:#e4e4e7;padding:40px">
             <h1>0wn</h1>
             <p>The dashboard has not been built yet.</p>
             <pre style="background:#18181b;padding:12px;border-radius:8px">npm run build</pre>
             <p>Or run development mode: <code>npm run dev</code></p>
           </body>`
        );
    });
  }

  return { app, server, taskManager, aria2, wss, port, useVite };
}

/** True when this file was launched directly (tsx server/index.ts) rather than imported. */
function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  const normalize = (p: string) => {
    const resolved = path.resolve(p).replace(/\\/g, '/');
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  return normalize(entry) === normalize(__filename);
}

function openInBrowser(url: string) {
  try {
    const platform = process.platform;
    if (platform === 'win32') {
      spawn('cmd', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      const cmd = platform === 'darwin' ? 'open' : 'xdg-open';
      spawn(cmd, [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    // Opening the browser is a convenience; never fail startup over it.
  }
}

// Start standalone if run directly
if (isDirectRun()) {
  const devMode = cliArgs.includes('--dev');
  const shouldOpen = !cliArgs.includes('--no-open') && process.env.OWN_NO_OPEN !== '1';

  /**
   * Listen with retries: under `tsx watch` the previous process can still hold the
   * socket for a moment after a restart, which used to kill the new instance.
   */
  async function listenWithRetry(server: http.Server, port: number, host: string, attempts = 20) {
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        await new Promise<void>((resolve, reject) => {
          const onError = (err: NodeJS.ErrnoException) => {
            server.off('listening', onListening);
            reject(err);
          };
          const onListening = () => {
            server.off('error', onError);
            resolve();
          };
          server.once('error', onError);
          server.once('listening', onListening);
          server.listen(port, host);
        });
        return true;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== 'EADDRINUSE') throw err;
        if (attempt === attempts - 1) return false;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    return false;
  }

  createServer({ dev: devMode })
    .then(async ({ server, port, useVite, aria2, taskManager }) => {
      const listening = await listenWithRetry(server, port, '127.0.0.1').catch((err) => {
        console.error('[0wn] Failed to start server:', err);
        process.exit(1);
      });

      if (!listening) {
        console.error(`\n[0wn] Port ${port} is already in use.`);
        console.error(`[0wn] Another 0wn instance may already be running: http://localhost:${port}`);
        console.error(`[0wn] Close it, or start on another port:  PORT=6801 npm run dev\n`);
        process.exit(1);
      }

      server.on('error', (err) => {
        console.error('[0wn] Server error:', err.message);
      });

      {
        const binaries = getBinaryStatus();
        const missing = Object.entries(binaries)
          .filter(([, info]) => !info.available)
          .map(([name]) => name);

        console.log('');
        console.log('  0wn — Own It');
        console.log(`  Dashboard : http://localhost:${port}`);
        console.log(`  API       : http://localhost:${port}/api/health`);
        console.log(`  Mode      : ${useVite ? 'development (Vite)' : 'production (dist)'}`);
        console.log(`  Engines   : aria2c ${binaries.aria2c.available ? '✓' : '✗'}   yt-dlp ${binaries.ytdlp.available ? '✓' : '✗'}   ffmpeg ${binaries.ffmpeg.available ? '✓' : '✗'}`);
        if (missing.length > 0) {
          console.log(`  Missing   : ${missing.join(', ')}`);
          console.log('  Fix       : run "npm run setup" to download the missing tools into ./bin');
        }
        console.log('');

        if (shouldOpen) openInBrowser(`http://localhost:${port}`);
      }

      const shutdown = () => {
        try {
          taskManager.destroy();
          aria2.stop();
          server.close();
        } catch {
          // already closed
        }
        process.exit(0);
      };
      process.once('SIGINT', shutdown);
      process.once('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('[0wn] Failed to start:', err);
      process.exit(1);
    });
}
