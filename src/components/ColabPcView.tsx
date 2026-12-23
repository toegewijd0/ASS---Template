import { Check, Copy, Download, Terminal } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { EqualizerConfig } from '../types/equalizer';
import type { ShortsTemplateConfig } from '../types/template';
import { generateColabRenderEngine, generateColabUiMotherCell } from '../utils/shortsEngine';
import { generateColabNotebook } from '../utils/pythonGenerator';

interface ColabPcViewProps {
  eqConfig: EqualizerConfig;
  template: ShortsTemplateConfig;
}

type ExportSubTab = 'colab' | 'colab-ui' | 'pc-node';

function triggerDownload(content: string, filename: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

const NODE_PC_COMMANDS = `# 1. Install Node.js 20+ (https://nodejs.org) and FFmpeg
#    Windows FFmpeg: winget install Gyan.FFmpeg
#    macOS FFmpeg:   brew install ffmpeg
#    Linux FFmpeg:   sudo apt install ffmpeg

# 2. Unzip the GitHub project folder, open a terminal inside it, and run:
npm install
npm run dev

# 3. Open http://localhost:3000 in your browser.`;

export function ColabPcView({ eqConfig, template }: ColabPcViewProps) {
  const [subTab, setSubTab] = useState<ExportSubTab>('colab');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showFramingParams, setShowFramingParams] = useState(false);
  const [showAudioParams, setShowAudioParams] = useState(false);

  const colabCell = useMemo(
    () =>
      generateColabRenderEngine(eqConfig, template, {
        includeColabFramingParams: showFramingParams,
        includeColabAudioParams: showAudioParams,
      }),
    [eqConfig, template, showFramingParams, showAudioParams],
  );

  const colabMotherCell = useMemo(
    () => generateColabUiMotherCell(),
    [],
  );

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      document.body.removeChild(area);
    }
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 2200);
  };

  return (
    <div className="mx-auto max-w-[1100px] space-y-6 px-4 py-6 sm:px-6">
      <div className="border-b border-[#262A30] pb-5">
        <h1 className="text-xl font-semibold tracking-tight text-[#E6E9ED]">
          Run on Your PC (GitHub ZIP) &amp; Google Colab
        </h1>
        <p className="mt-2 max-w-[78ch] text-xs leading-relaxed text-[#A3ABB8]">
          This app is built with <strong className="text-[#E6E9ED]">Node.js (Express), TypeScript, React, and FFmpeg</strong> — not Python.
          That&apos;s why the GitHub ZIP has no <span className="font-mono text-[#E6E9ED]">.py</span> script: on your PC you run it directly with{' '}
          <strong className="text-[#E6E9ED]">Node.js</strong> (or double-click <span className="font-mono text-[#E6E9ED]">run_pc.bat</span> on Windows).
          For <strong className="text-[#E6E9ED]">Google Colab</strong>, use the single self-contained{' '}
          <span className="font-mono text-[#E6E9ED]">#@param</span> cell below—now with a{' '}
          <strong className="text-[#E6E9ED]">Theme Preset selector</strong>,{' '}
          <strong className="text-[#E6E9ED]">Auto Face-in-Frame</strong> (<span className="font-mono text-[#E6E9ED]">general_data.json</span>), and{' '}
          <strong className="text-[#E6E9ED]">Manual Pan/Zoom</strong> framing.
        </p>
      </div>

      {/* Mode switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Export runtime"
          className="inline-flex w-full rounded-md border border-[#2E343D] bg-[#181B1F] p-1 sm:w-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'colab'}
            onClick={() => setSubTab('colab')}
            className={`flex-1 rounded px-3 py-1.5 text-center text-xs font-semibold transition-colors sm:flex-none sm:px-3.5 ${
              subTab === 'colab'
                ? 'bg-[#E86A33] text-[#111315]'
                : 'text-[#9AA2AE] hover:text-[#E6E9ED]'
            }`}
          >
            Google Colab (#@param)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'colab-ui'}
            onClick={() => setSubTab('colab-ui')}
            className={`flex-1 rounded px-3 py-1.5 text-center text-xs font-semibold transition-colors sm:flex-none sm:px-3.5 ${
              subTab === 'colab-ui'
                ? 'bg-[#E86A33] text-[#111315]'
                : 'text-[#9AA2AE] hover:text-[#E6E9ED]'
            }`}
          >
            Colab UI (Mother Cell)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'pc-node'}
            onClick={() => setSubTab('pc-node')}
            className={`flex-1 rounded px-3 py-1.5 text-center text-xs font-semibold transition-colors sm:flex-none sm:px-3.5 ${
              subTab === 'pc-node'
                ? 'bg-[#E86A33] text-[#111315]'
                : 'text-[#9AA2AE] hover:text-[#E6E9ED]'
            }`}
          >
            GitHub ZIP on PC (Node.js)
          </button>
        </div>

        <div className="font-mono text-[11px] text-[#8B939E]">
          Synced: <span className="text-[#E6E9ED]">{eqConfig.style}</span> ·{' '}
          {eqConfig.bandCount} bands · {template.videoFrameMode} · {template.width}×{template.height}
        </div>
      </div>

      {subTab === 'colab' ? (
        <section className="overflow-hidden rounded-lg border border-[#262A30] bg-[#181B1F]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#262A30] px-5 py-3.5">
            <div>
              <h2 className="text-sm font-semibold text-[#E6E9ED]">
                Single Self-Contained Colab Cell (Presets + Auto-Face + Manual Framing)
              </h2>
              <p className="mt-0.5 text-xs text-[#8B939E]">
                Choose any theme preset in <span className="font-mono">theme_preset</span>, enable{' '}
                <span className="font-mono">video_frame_mode = &quot;auto-face&quot;</span> with{' '}
                <span className="font-mono">general_data.json</span> (or <span className="font-mono">&quot;manual&quot;</span> pan/zoom),
                and render inline preview PNG + <span className="font-mono">.ass</span> + transparent overlay + MP4.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleCopy('colab', colabCell)}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#323842] bg-[#111315] px-3 text-xs font-medium text-[#E6E9ED] transition-colors hover:bg-[#22262C]"
              >
                {copiedId === 'colab' ? (
                  <Check className="h-3.5 w-3.5 text-[#5FD18B]" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{copiedId === 'colab' ? 'Copied cell' : 'Copy Colab Cell'}</span>
              </button>
              <button
                type="button"
                onClick={() => triggerDownload(colabCell, 'ass_eq_shorts_colab.py')}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#323842] bg-[#111315] px-3 text-xs font-medium text-[#E6E9ED] transition-colors hover:bg-[#22262C]"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Save .py</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  triggerDownload(
                    generateColabNotebook(eqConfig, template, colabCell),
                    'ASS_EQ_Studio_Shorts_Template.ipynb',
                    'application/x-ipynb+json;charset=utf-8',
                  )
                }
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#E86A33] px-3 text-xs font-semibold text-[#111315] transition-colors hover:bg-[#F07A46]"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download .ipynb</span>
              </button>
            </div>
          </div>

          <div className="space-y-2 border-b border-[#262A30] bg-[#14171B] px-5 py-3 text-xs text-[#A3ABB8]">
            <p>
              <strong className="text-[#E6E9ED]">Auto folder &amp; JSON lookup:</strong> The temp project folder matches the folder containing{' '}
              <span className="font-mono text-[#E6E9ED]">main_video_path</span>. Leave{' '}
              <span className="font-mono text-[#E6E9ED]">general_data_json_path</span> empty to auto-pick any{' '}
              <span className="font-mono text-[#E6E9ED]">.json</span> inside it (random if multiple). Turn on{' '}
              <span className="font-mono text-[#E6E9ED]">preview_without_render</span> to preview one exact frame with your main video and stop.
            </p>
            <div className="flex flex-wrap items-center gap-5 pt-0.5">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#E6E9ED]">
                <input
                  type="checkbox"
                  checked={showFramingParams}
                  onChange={(e) => setShowFramingParams(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#E86A33]"
                />
                <span>Show Main Video Framing in Colab cell</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#E6E9ED]">
                <input
                  type="checkbox"
                  checked={showAudioParams}
                  onChange={(e) => setShowAudioParams(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#E86A33]"
                />
                <span>Show Audio settings in Colab cell</span>
              </label>
            </div>
          </div>

          <pre className="studio-scroll max-h-[500px] overflow-auto bg-[#111315] p-4 font-mono text-[11px] leading-relaxed text-[#C9D1DC]">
            {colabCell}
          </pre>
        </section>
      ) : subTab === 'colab-ui' ? (
        <section className="overflow-hidden rounded-lg border border-[#262A30] bg-[#181B1F]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#262A30] px-5 py-3.5">
            <div>
              <h2 className="text-sm font-semibold text-[#E6E9ED]">
                Colab Mother Cell — Run the Full Node.js Studio UI Inside Colab
              </h2>
              <p className="mt-0.5 text-xs text-[#8B939E]">
                Clones <span className="font-mono">/content/drive/MyDrive/ai/EQ_ASS</span>, installs Node.js 20 + FFmpeg, launches{' '}
                <span className="font-mono">npm run dev</span> on port 3000, and displays this exact React interface right inside Colab (or via a public tunnel URL).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleCopy('colab-ui', colabMotherCell)}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#323842] bg-[#111315] px-3 text-xs font-medium text-[#E6E9ED] transition-colors hover:bg-[#22262C]"
              >
                {copiedId === 'colab-ui' ? (
                  <Check className="h-3.5 w-3.5 text-[#5FD18B]" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{copiedId === 'colab-ui' ? 'Copied cell' : 'Copy Mother Cell'}</span>
              </button>
              <button
                type="button"
                onClick={() => triggerDownload(colabMotherCell, 'ass_eq_studio_mother_cell.py')}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#E86A33] px-3 text-xs font-semibold text-[#111315] transition-colors hover:bg-[#F07A46]"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Save .py</span>
              </button>
            </div>
          </div>

          <div className="border-b border-[#262A30] bg-[#14171B] px-5 py-3 text-xs text-[#A3ABB8]">
            <strong className="text-[#E6E9ED]">Why native Node.js instead of Flask/Gradio?</strong> Running the real Express + React server directly keeps your exact canvas preview, face tracker, presets, and FFmpeg routes identical with zero duplication. Choose{' '}
            <span className="font-mono text-[#E6E9ED]">iframe</span> (inline in Colab),{' '}
            <span className="font-mono text-[#E6E9ED]">new_tab</span>, or{' '}
            <span className="font-mono text-[#E6E9ED]">cloudflared_tunnel</span>.
          </div>

          <pre className="studio-scroll max-h-[500px] overflow-auto bg-[#111315] p-4 font-mono text-[11px] leading-relaxed text-[#C9D1DC]">
            {colabMotherCell}
          </pre>
        </section>
      ) : (
        <section className="overflow-hidden rounded-lg border border-[#262A30] bg-[#181B1F]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#262A30] px-5 py-3.5">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-[#E6E9ED]">
                <Terminal className="h-4 w-4 text-[#E86A33]" aria-hidden="true" />
                <span>Run the Downloaded GitHub ZIP on Your PC (No Python Needed)</span>
              </h2>
              <p className="mt-0.5 text-xs text-[#8B939E]">
                Runs this exact same full studio interface locally at{' '}
                <span className="font-mono">http://localhost:3000</span> using Node.js and FFmpeg.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleCopy('node-cmd', NODE_PC_COMMANDS)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#323842] bg-[#111315] px-3 text-xs font-medium text-[#E6E9ED] transition-colors hover:bg-[#22262C]"
            >
              {copiedId === 'node-cmd' ? (
                <Check className="h-3.5 w-3.5 text-[#5FD18B]" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{copiedId === 'node-cmd' ? 'Copied commands' : 'Copy Commands'}</span>
            </button>
          </div>

          <div className="space-y-4 p-5 text-xs leading-relaxed text-[#A3ABB8]">
            <ol className="space-y-2">
              <li>
                <strong className="text-[#E6E9ED]">1. Install Node.js 20+</strong> from{' '}
                <span className="font-mono text-[#E6E9ED]">nodejs.org</span> (pick the LTS installer).
                This replaces Python — it is what executes <span className="font-mono text-[#E6E9ED]">server.ts</span> and the React UI.
              </li>
              <li>
                <strong className="text-[#E6E9ED]">2. Install FFmpeg</strong> so video uploads extract audio with{' '}
                <span className="font-mono text-[#E6E9ED]">ffmpeg -c:a copy</span>.
                On Windows PowerShell: <span className="font-mono text-[#E6E9ED]">winget install Gyan.FFmpeg</span>.
              </li>
              <li>
                <strong className="text-[#E6E9ED]">3. Unzip your GitHub download and start:</strong>{' '}
                On Windows you can simply double-click <span className="font-mono text-[#E6E9ED]">run_pc.bat</span> included in the repo,
                or run the commands below inside the unzipped folder.
              </li>
            </ol>

            <pre className="studio-scroll overflow-x-auto rounded border border-[#262A30] bg-[#111315] p-4 font-mono text-[11px] leading-relaxed text-[#D4DBE5]">
              {NODE_PC_COMMANDS}
            </pre>

            <p className="text-[11px] text-[#8B939E]">
              Note: <span className="font-mono">README.md</span>, <span className="font-mono">run_pc.bat</span> (Windows), and{' '}
              <span className="font-mono">run_pc.sh</span> (macOS/Linux) are now included directly in the project root so they come with your GitHub ZIP.
            </p>
          </div>
        </section>
      )}
    </div>
  );
}
