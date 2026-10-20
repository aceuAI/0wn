import express from 'express';
import http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Aria2Daemon } from './aria2-service';
import { YtdlpService } from './ytdlp-service';
import { TaskManager } from './task-manager';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

export async function createServer() {
  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  // Initialize services
  const aria2 = new Aria2Daemon(6801);
  const ytdlp = new YtdlpService();
  const taskManager = new TaskManager(aria2, ytdlp);

  // Attempt to start Aria2 daemon
  try {
    await aria2.start();
  } catch (err) {
    console.warn('[Server] Notice: aria2c failed to start or already running. Direct file downloads might be degraded:', err);
  }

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
      version: '1.0.0',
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
        quality: quality || 'best'
      });

      res.json({ success: true, taskId: task.id, title: task.title });
    } catch (err) {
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

  // Settings
  app.get('/api/settings', (req, res) => {
    res.json(taskManager.getSettings());
  });

  app.put('/api/settings', (req, res) => {
    const updated = taskManager.updateSettings(req.body);
    res.json(updated);
  });

  // Static files in production
  const distDir = path.join(PROJECT_ROOT, 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return { app, server, taskManager };
}

// Start standalone if run directly
if (process.argv[1] && process.argv[1].endsWith('server/index.ts')) {
  createServer().then(({ server }) => {
    const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 6800;
    server.listen(PORT, '0.0.0.0', () => {
      console.log(`[0wn] Backend server listening on http://0.0.0.0:${PORT}`);
    });
  });
}
