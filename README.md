# ASS EQ Studio — Run Locally on Your PC

This app is built with **TypeScript, React, Vite, Node.js (Express), and FFmpeg** — **not Python**.
That is why downloading the GitHub repository ZIP does not contain a `.py` file to run.

## Requirements
1. **Node.js 20+** — download from https://nodejs.org (choose LTS).
2. **FFmpeg** (for automatic `-c:a copy` audio extraction from videos) — download and add to your system `PATH`.
   - Windows quick install: `winget install Gyan.FFmpeg`
   - macOS quick install: `brew install ffmpeg`
   - Linux quick install: `sudo apt install ffmpeg`
3. *(Optional)* **yt-dlp** if you want to download audio from YouTube locally: `yt-dlp -x --audio-format mp3 "URL"`

## Quick Start (Windows)
1. Unzip the downloaded GitHub project folder.
2. Double-click **`run_pc.bat`**.
3. It automatically runs `npm install`, opens `http://localhost:3000`, and starts the app.

## Quick Start (macOS / Linux / Terminal)
```bash
npm install
npm run dev
```
Then open **http://localhost:3000** in your browser.

## Google Colab Alternative
If you want to run inside Google Colab without Node.js, open the app's **Colab & PC** tab and copy/download the single self-contained `#@param` Python cell (includes theme preset selector, auto face-in-frame via `general_data.json`, manual crop controls, `.ass` export, overlay PNG, and MP4 render).
