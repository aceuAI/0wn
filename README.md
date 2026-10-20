# 0wn (Own It)

A high-performance multi-purpose download manager & YouTube media downloader, merging the best architectures from **Motrix** (aria2c multi-thread engine + background supervisor + extension bridge) and **Parabolic** (yt-dlp discovery + ffmpeg multiplexing + metadata embedding).

Includes a dedicated **Brave / Chromium Browser Extension** for 1-click downloads, YouTube quality selection, right-click context menu, and keyboard shortcuts (`Alt+P`).

---

## ⚡ Features

- **Direct File Downloads**: Multi-threaded segmented acceleration powered by **aria2c** (up to 16 concurrent splits per server, resume capability).
- **YouTube & Media Extraction**: Full **yt-dlp** and **ffmpeg** engine integration supporting Best Quality, 1080p, 720p, and 320kbps Audio (MP3) extraction with embedded cover art and metadata.
- **Parabolic Media Inspection**: Inspect and probe media links live before initiating downloads.
- **Real-Time Dashboard**: Modern dark-themed dashboard with live speed metrics, progress tracking, pause/resume, and search filtering.
- **Brave Browser Extension (Manifest V3)**:
  - 1-click download from tab popup
  - Right-click context menu (`Download with 0wn` / `Download Media with 0wn`)
  - Keyboard shortcut: `Alt + P` to instantly download active tab
  - Direct connection to 0wn local server

---

## 🚀 Quick Start

### 1. Install & Run 0wn Server & Dashboard

```bash
# Install dependencies
npm install

# Start both backend and web dashboard
npm run dev
```

The 0wn Dashboard will be live at:
`http://localhost:3000` (or `http://localhost:6800` in production)

---

## 🌐 Installing the Brave Browser Extension

1. Open Brave and navigate to:
   ```text
   brave://extensions
   ```
2. Toggle on **Developer mode** in the top right corner.
3. Click the **Load unpacked** button.
4. Select the `extension/` directory inside this project folder.
5. You're set! Whenever you are on YouTube or any download link, click the 0wn extension icon or press **Alt+P** to send it directly into 0wn.

---

## 🛠️ Architecture

- `server/`: Backend server in TypeScript (Express + WebSockets)
  - `aria2-service.ts`: aria2c daemon manager and RPC connector (from Motrix)
  - `ytdlp-service.ts`: yt-dlp inspection, execution, and ffmpeg muxer (from Parabolic)
  - `task-manager.ts`: Core orchestrator uniting both engines
- `src/`: React 19 + Tailwind CSS dashboard
- `extension/`: Manifest V3 extension tailored for Brave
- `bin/` & `venv/`: Embedded binaries for aria2c, ffmpeg, and yt-dlp
