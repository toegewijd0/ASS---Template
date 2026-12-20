import { Check, Copy, Download } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { EqualizerConfig } from '../types/equalizer';
import type { ShortsTemplateConfig } from '../types/template';
import {
  generateColabCell,
  generateColabNotebook,
  generateFlaskApp,
  generateRequirementsTxt,
  generateRunPcBat,
} from '../utils/pythonGenerator';

interface ColabPcViewProps {
  eqConfig: EqualizerConfig;
  template: ShortsTemplateConfig;
}

type ExportSubTab = 'colab' | 'flask';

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

export function ColabPcView({ eqConfig, template }: ColabPcViewProps) {
  const [subTab, setSubTab] = useState<ExportSubTab>('colab');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const colabCell = useMemo(
    () => generateColabCell(eqConfig, template),
    [eqConfig, template],
  );
  const flaskApp = useMemo(
    () => generateFlaskApp(eqConfig, template),
    [eqConfig, template],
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
          Run in Google Colab &amp; On Your PC (Python / Flask)
        </h1>
        <p className="mt-2 max-w-[78ch] text-xs leading-relaxed text-[#A3ABB8]">
          This live web app is built with <strong className="text-[#E6E9ED]">HTML, TypeScript, React, Node.js (Express), and FFmpeg</strong>.
          Cloning this GitHub repo into Colab won&apos;t auto-open its web UI inside a notebook cell —
          so below you get a <strong className="text-[#E6E9ED]">single self-contained Colab cell</strong> with{' '}
          <span className="font-mono text-[#E6E9ED]">#@param</span> controls for every setting (plus inline preview image) and a{' '}
          <strong className="text-[#E6E9ED]">standalone Python Flask app</strong> for your PC (no Node.js required).
          Every slider you change in <strong className="text-[#E6E9ED]">Generator</strong> or{' '}
          <strong className="text-[#E6E9ED]">Shorts Template</strong> is synced directly into the generated code below.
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
            aria-selected={subTab === 'flask'}
            onClick={() => setSubTab('flask')}
            className={`flex-1 rounded px-3 py-1.5 text-center text-xs font-semibold transition-colors sm:flex-none sm:px-3.5 ${
              subTab === 'flask'
                ? 'bg-[#E86A33] text-[#111315]'
                : 'text-[#9AA2AE] hover:text-[#E6E9ED]'
            }`}
          >
            Local PC (Flask)
          </button>
        </div>

        <div className="font-mono text-[11px] text-[#8B939E]">
          Synced: <span className="text-[#E6E9ED]">{eqConfig.style}</span> ·{' '}
          {eqConfig.bandCount} bands · {template.width}×{template.height} ·{' '}
          {template.deviceLabel || 'no label'}
        </div>
      </div>

      {subTab === 'colab' ? (
        <section className="overflow-hidden rounded-lg border border-[#262A30] bg-[#181B1F]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#262A30] px-5 py-3.5">
            <div>
              <h2 className="text-sm font-semibold text-[#E6E9ED]">
                Single Self-Contained Colab Cell (Phase 1 EQ + Phase 2 Shorts Card)
              </h2>
              <p className="mt-0.5 text-xs text-[#8B939E]">
                Includes <span className="font-mono">#@param</span> sliders for all settings,{' '}
                <span className="font-mono">ffmpeg -vn -c:a copy</span> extraction, inline PNG preview,
                transparent overlay PNG, <span className="font-mono">.ass</span> export, and optional final MP4 render.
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
                    generateColabNotebook(eqConfig, template),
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

          <div className="border-b border-[#262A30] bg-[#14171B] px-5 py-3 text-xs text-[#A3ABB8]">
            <strong className="text-[#E6E9ED]">How to use in Colab:</strong> Upload{' '}
            <span className="font-mono text-[#E6E9ED]">ASS_EQ_Studio_Shorts_Template.ipynb</span>{' '}
            to Google Colab (or paste the cell code into a new cell). Turn on{' '}
            <span className="font-mono text-[#E6E9ED]">use_colab_upload_dialog</span> (or paste Drive paths
            like <span className="font-mono text-[#E6E9ED]">/content/drive/MyDrive/clip.mp4</span>), tweak any{' '}
            <span className="font-mono text-[#E6E9ED]">#@param</span> field, and hit Run. It displays a preview image
            directly under the cell and saves the <span className="font-mono text-[#E6E9ED]">.ass</span> + transparent overlay PNG.
          </div>

          <pre className="studio-scroll max-h-[500px] overflow-auto bg-[#111315] p-4 font-mono text-[11px] leading-relaxed text-[#C9D1DC]">
            {colabCell}
          </pre>
        </section>
      ) : (
        <section className="overflow-hidden rounded-lg border border-[#262A30] bg-[#181B1F]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#262A30] px-5 py-3.5">
            <div>
              <h2 className="text-sm font-semibold text-[#E6E9ED]">
                Standalone PC Web App — Python + Flask (No Node.js Needed)
              </h2>
              <p className="mt-0.5 text-xs text-[#8B939E]">
                Serves a dark HTML preview UI on <span className="font-mono">http://127.0.0.1:5000</span> using only
                Python (<span className="font-mono">flask</span>, <span className="font-mono">pillow</span>,{' '}
                <span className="font-mono">numpy</span>) and <span className="font-mono">ffmpeg</span>.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleCopy('flask', flaskApp)}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#323842] bg-[#111315] px-3 text-xs font-medium text-[#E6E9ED] transition-colors hover:bg-[#22262C]"
              >
                {copiedId === 'flask' ? (
                  <Check className="h-3.5 w-3.5 text-[#5FD18B]" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{copiedId === 'flask' ? 'Copied app' : 'Copy Flask App'}</span>
              </button>
              <button
                type="button"
                onClick={() => triggerDownload(generateRequirementsTxt(), 'requirements.txt')}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#323842] bg-[#111315] px-3 text-xs font-medium text-[#E6E9ED] transition-colors hover:bg-[#22262C]"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>requirements.txt</span>
              </button>
              <button
                type="button"
                onClick={() => triggerDownload(generateRunPcBat(), 'run_pc.bat')}
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#323842] bg-[#111315] px-3 text-xs font-medium text-[#E6E9ED] transition-colors hover:bg-[#22262C]"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>run_pc.bat</span>
              </button>
              <button
                type="button"
                onClick={() => triggerDownload(flaskApp, 'ass_eq_flask.py')}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#E86A33] px-3 text-xs font-semibold text-[#111315] transition-colors hover:bg-[#F07A46]"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download ass_eq_flask.py</span>
              </button>
            </div>
          </div>

          <div className="border-b border-[#262A30] bg-[#14171B] px-5 py-3 text-xs text-[#A3ABB8]">
            <strong className="text-[#E6E9ED]">Quick start on your PC:</strong> Put{' '}
            <span className="font-mono text-[#E6E9ED]">ass_eq_flask.py</span>,{' '}
            <span className="font-mono text-[#E6E9ED]">requirements.txt</span>, and (on Windows){' '}
            <span className="font-mono text-[#E6E9ED]">run_pc.bat</span> in one folder. Install{' '}
            <span className="font-mono text-[#E6E9ED]">ffmpeg</span>, then run:
            <code className="ml-2 rounded bg-[#111315] px-2 py-0.5 font-mono text-[11px] text-[#E6E9ED]">
              pip install flask pillow numpy &amp;&amp; python ass_eq_flask.py
            </code>
          </div>

          <pre className="studio-scroll max-h-[500px] overflow-auto bg-[#111315] p-4 font-mono text-[11px] leading-relaxed text-[#C9D1DC]">
            {flaskApp}
          </pre>
        </section>
      )}
    </div>
  );
}
