# 0wn (Own It)

A high-performance multi-purpose download manager & YouTube media downloader, merging the best architectures from **Motrix** (aria2c multi-thread engine + background supervisor + extension bridge) and **Parabolic** (yt-dlp discovery + ffmpeg multiplexing + metadata embedding).

Includes a dedicated **Brave / Chromium Browser Extension** for 1-click downloads, YouTube quality selection, right-click context menu, and keyboard shortcuts (`Alt+P`).

---

## ⚡ Features

- **Direct File Downloads**: Multi-threaded segmented acceleration powered by **aria2c** (up to 16 concurrent splits per server, resume capability).
- **YouTube & Media Extraction**: Full **yt-dlp** and **ffmpeg** engine integration supporting Best Quality, 1080p, 720p, and 320kbps Audio (MP3) extraction with embedded cover art and metadata.
- **Parabolic Media Inspection**: Inspect and probe media links live before initiating downloads.
- **Real-Time Dashboard**: Modern dark-themed dashboard with live speed metrics, progress tracking, pause/resume, search filtering, and per-task *Open file* / *Show in folder*.
- **Brave Browser Extension (Manifest V3)**:
  - 1-click download from tab popup
  - Right-click context menu (`Download with 0wn` / `Download media with 0wn`)
  - Keyboard shortcut: `Alt + P` to instantly download active tab
  - Direct connection to 0wn local server
  - Inherits your quality default, shows connection state and the destination folder

---

## 🚀 Quick Start

Requires **Node.js 18+** (Node 20/22/24 all fine) on Windows, macOS or Linux.

```bash
# 1. Install dependencies
npm install

# 2. Download the download engines (aria2c, yt-dlp, ffmpeg + deno) into ./bin
npm run setup

# 3. Start 0wn
npm run dev
```

`npm run dev` starts **everything** — dashboard, REST API and WebSocket — on a single port and opens it in your browser:

```text
http://localhost:6800
```

No second process, no proxy, no `localhost:3000`. If the browser does not open, copy that URL manually. The terminal banner also prints the port, the mode and which engines were found:

```text
  0wn — Own It
  Dashboard : http://localhost:6800
  API       : http://localhost:6800/api/health
  Mode      : development (Vite)
  Engines   : aria2c ✓   yt-dlp ✓   ffmpeg ✓
```

### Production / single build

```bash
npm run build   # bundles the dashboard into ./dist
npm start       # serves ./dist + API on http://localhost:6800
```

`npm start` uses the prebuilt `./dist` when it exists, otherwise it falls back to the Vite dev server.

### Useful commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Dashboard + API + HMR on port 6800 |
| `npm run build` | Bundle the dashboard into `./dist` |
| `npm start` | Serve the built dashboard + API |
| `npm run setup` | Download aria2c / yt-dlp / ffmpeg / deno into `./bin` |
| `npm run typecheck` | TypeScript check |
| `npm test` | Settings store tests |
| `PORT=6801 npm run dev` | Run on a different port |

---

## ⚙️ Settings

Click the gear next to **Add Download**. Everything here is saved to disk and applied immediately — no restart, and no picking a folder for every download.

- **Destinations** — separate folders for **video**, **audio**, **regular files** and **torrents** (default: your `Downloads`). Use **Browse…** for the native Windows/macOS/Linux folder dialog, or the folder icon for an in-app browser (works when dialogs are blocked, and accepts pasted or network paths). Recently picked folders are remembered.
- **Behaviour** — default quality, download speed limit (KB/s, `0` = unlimited), simultaneous downloads (1–16), file-name template, auto-start, and **resume unfinished downloads on launch**.
- **Engines** — live status and paths for `aria2c`, `yt-dlp` and `ffmpeg`.

Limit changes are pushed straight into aria2 (`max-overall-download-limit`, `max-concurrent-downloads`), so the cap applies to downloads already running.

The **Add Download** dialog shows the destination it will use for that link and lets you override it once without touching the global setting. Downloads remember their own folder, and each completed task has **Open file**, **Show in folder** and **Copy path** actions.

### Where settings and history live

| File | Contents |
| --- | --- |
| `%APPDATA%\0wn\settings.json` (Windows) / `~/.config/0wn/settings.json` | Folders, limits, template, recent folders |
| `%APPDATA%\0wn\tasks.json` / `~/.config/0wn/tasks.json` | Download history + queue, restored on launch |

### Local-only by design

0wn binds to `127.0.0.1` only, rejects state-changing requests whose `Origin` is not 0wn or its browser extension, and refuses download folders outside your home directory or the folders you configured. The API is not reachable from your network.

### Ports

| Port | Purpose |
| --- | --- |
| `6800` | 0wn dashboard, REST API (`/api/*`), WebSocket (`/ws`) |
| `6801` | Internal aria2c JSON-RPC (localhost only, not needed by the extension) |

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

The extension talks to `http://127.0.0.1:6800`, so **0wn must be running** when you use it.

---

## 🛠️ Architecture

- `server/`: Backend server in TypeScript (Express + WebSockets)
  - `aria2-service.ts`: aria2c daemon manager and RPC connector (from Motrix)
  - `ytdlp-service.ts`: yt-dlp inspection, execution, and ffmpeg muxer (from Parabolic)
  - `task-manager.ts`: Core orchestrator uniting both engines
- `src/`: React 19 + Tailwind CSS dashboard
- `extension/`: Manifest V3 extension tailored for Brave
- `scripts/setup-binaries.mjs`: downloads the engines into `bin/`
- `bin/` (git-ignored): local `aria2c`, `yt-dlp`, `ffmpeg` binaries + `deno` (yt-dlp's JavaScript runtime for YouTube)

---

## 🩺 Troubleshooting

**"The dashboard does not open"**
Check the terminal for `EADDRINUSE`. Something else is on port 6800 — stop it, or start with `PORT=6801 npm run dev`.
Then verify the API directly: `curl http://localhost:6800/api/health`.

**"Engines: aria2c ✗ / yt-dlp ✗ / ffmpeg ✗"**
Run `npm run setup` (downloads into `./bin`, ignored by git). Alternatively install them on your `PATH`:
`winget install aria2.aria2 Gyan.FFmpeg yt-dlp.yt-dlp` (Windows), `brew install aria2 ffmpeg yt-dlp` (macOS), `sudo apt install aria2 ffmpeg && pipx install yt-dlp` (Linux).
On macOS/Linux the setup script fetches yt-dlp and deno but leaves aria2/ffmpeg to your package manager. Restart 0wn afterwards.

**YouTube says "No supported JavaScript runtime could be found"**
Re-run `npm run setup` — it installs `deno`, which yt-dlp needs to solve YouTube's player challenges. 0wn adds `./bin` to yt-dlp's `PATH`, so no configuration is needed.

**"Downloads fail with a network / name resolution error"**
0wn runs aria2c with IPv6 disabled because broken IPv6 routes are a common cause of instant failures. If the whole machine is behind a proxy, set `HTTP_PROXY` / `HTTPS_PROXY` before starting 0wn.

**Extension says "Could not reach 0wn" / popup shows Offline**
0wn is not running, or it is on another port (the extension speaks to `http://127.0.0.1:6800`). Start `npm run dev` first.

**A download says the folder is not available**
The API only accepts folders inside your home directory or folders configured/picked in Settings. Choose the folder there (or with **Browse…** in Add Download) first.

**Settings did not stick**
Check that `%APPDATA%\0wn\settings.json` is writable; the Settings tab prints the exact path in its footer.

**Pause on Windows**
Windows has no `SIGSTOP`, so pausing a YouTube download stops yt-dlp, and resuming restarts it from the existing `.part` files.
