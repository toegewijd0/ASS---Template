import { Check, Copy, Download } from 'lucide-react';
import { useState } from 'react';
import { AEGISUB_LUA_HELPER } from '../utils/assGenerator';

export function GuideView() {
  const [copiedLua, setCopiedLua] = useState(false);

  const handleCopyLua = async () => {
    try {
      await navigator.clipboard.writeText(AEGISUB_LUA_HELPER);
    } catch {
      const area = document.createElement('textarea');
      area.value = AEGISUB_LUA_HELPER;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      document.body.removeChild(area);
    }
    setCopiedLua(true);
    window.setTimeout(() => setCopiedLua(false), 2200);
  };

  const handleDownloadLua = () => {
    const blob = new Blob([AEGISUB_LUA_HELPER], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'eq_batch_helper.lua';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mx-auto max-w-[1000px] space-y-8 px-4 py-6 sm:px-6">
      <div className="border-b border-[#262A30] pb-5">
        <h1 className="text-xl font-semibold tracking-tight text-[#E6E9ED]">
          Can Aegisub Effects React to Audio?
        </h1>
        <p className="mt-2 max-w-[70ch] text-sm leading-relaxed text-[#A3ABB8]">
          Short answer: <strong className="text-[#E6E9ED]">No, not directly.</strong> Aegisub&apos;s
          built-in Karaoke Templater and <span className="font-mono text-[#E6E9ED]">Effect</span>{' '}
          column can run Lua math (<span className="font-mono text-[#E6E9ED]">math.sin</span>,{' '}
          <span className="font-mono text-[#E6E9ED]">\t</span> transforms, timing loops), but they
          cannot read audio frequencies or run FFT analysis on the loaded waveform.
        </p>
      </div>

      {/* Comparison table */}
      <section aria-label="Approach comparison" className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-[#2B3038] text-[#9AA2AE]">
              <th className="py-2.5 pr-4 font-semibold">Method</th>
              <th className="py-2.5 px-4 font-semibold">Reads real audio FFT?</th>
              <th className="py-2.5 px-4 font-semibold">Paste into .ass?</th>
              <th className="py-2.5 pl-4 font-semibold">Best for</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#22262C] text-[#CBD2DC]">
            <tr>
              <td className="py-3 pr-4 font-medium text-[#E6E9ED]">Aegisub Karaoke Templater</td>
              <td className="py-3 px-4 text-[#E58A87]">No (manual timing / fake math only)</td>
              <td className="py-3 px-4">Yes</td>
              <td className="py-3 pl-4 text-[#9AA2AE]">
                Decorative pulsing bars synced only to typed \k lyrics
              </td>
            </tr>
            <tr>
              <td className="py-3 pr-4 font-medium text-[#E6E9ED]">ASS EQ Studio (this tool)</td>
              <td className="py-3 px-4 text-[#5FD18B]">Yes (frame-accurate FFT)</td>
              <td className="py-3 px-4 text-[#5FD18B]">Yes (copy Dialogue lines)</td>
              <td className="py-3 pl-4 text-[#9AA2AE]">
                Real music visualizers pasted into your main .ass file
              </td>
            </tr>
            <tr>
              <td className="py-3 pr-4 font-medium text-[#E6E9ED]">
                Premiere Pro + After Effects
              </td>
              <td className="py-3 px-4 text-[#5FD18B]">Yes (native Audio Spectrum)</td>
              <td className="py-3 px-4 text-[#9AA2AE]">No (video layer only)</td>
              <td className="py-3 pl-4 text-[#9AA2AE]">
                Heavy glow/blur/particle effects via Dynamic Link
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      {/* Two workflow columns */}
      <div className="grid gap-6 md:grid-cols-2">
        <section className="rounded-lg border border-[#262A30] bg-[#181B1F] p-5">
          <h2 className="text-sm font-semibold text-[#E6E9ED]">
            Aegisub Workflow (Exact Copy-Paste)
          </h2>
          <ol className="mt-3 space-y-2.5 text-xs leading-relaxed text-[#A3ABB8]">
            <li>
              1. Upload your audio clip in <strong className="text-[#E6E9ED]">Generator</strong>,
              choose your video resolution (<span className="font-mono">PlayResX × PlayResY</span>)
              and frame rate.
            </li>
            <li>
              2. Keep <strong className="text-[#E6E9ED]">Compact (1/frame)</strong> enabled so all
              bars merge into a single fast <span className="font-mono">\p1</span> vector drawing
              per frame (much lighter for libass / VSFilter and Aegisub preview).
            </li>
            <li>
              3. Set <strong className="text-[#E6E9ED]">Shift output timestamps</strong> if this
              audio starts later in your video, and keep{' '}
              <strong className="text-[#E6E9ED]">Layer</strong> at <span className="font-mono">0</span>{' '}
              (with your main subtitles on Layer 2+).
            </li>
            <li>
              4. Open <strong className="text-[#E6E9ED]">ASS Output</strong>, copy the{' '}
              <span className="font-mono">Style:</span> line into{' '}
              <span className="font-mono">[V4+ Styles]</span>, and paste the{' '}
              <span className="font-mono">Dialogue:</span> lines into{' '}
              <span className="font-mono">[Events]</span> of your main{' '}
              <span className="font-mono">.ass</span> file.
            </li>
          </ol>
        </section>

        <section className="rounded-lg border border-[#262A30] bg-[#181B1F] p-5">
          <h2 className="text-sm font-semibold text-[#E6E9ED]">
            Premiere Pro Options
          </h2>
          <div className="mt-3 space-y-3 text-xs leading-relaxed text-[#A3ABB8]">
            <p>
              <strong className="text-[#E6E9ED]">Built-in route (After Effects Dynamic Link):</strong>{' '}
              Premiere Pro itself does not ship a native reactive equalizer effect, so editors
              right-click the audio clip → <em>Replace With After Effects Composition</em> → add{' '}
              <span className="font-mono text-[#E6E9ED]">Effect → Generate → Audio Spectrum</span>.
            </p>
            <p>
              <strong className="text-[#E6E9ED]">Bring this .ass into Premiere:</strong> You can
              burn the downloaded <span className="font-mono text-[#E6E9ED]">.ass</span> file onto a
              transparent video overlay with FFmpeg and drop it right on a Premiere track:
            </p>
            <pre className="studio-scroll overflow-x-auto rounded border border-[#262A30] bg-[#111315] p-2.5 font-mono text-[11px] text-[#D4DBE5]">
              ffmpeg -f lavfi -i color=c=black@0.0:s=1920x1080:r=30:d=8 -vf &quot;format=rgba,ass=equalizer.ass&quot; -c:v prores_ks -profile:v 4444 eq_overlay.mov
            </pre>
          </div>
        </section>
      </div>

      {/* Lua helper script */}
      <section className="rounded-lg border border-[#262A30] bg-[#181B1F] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#262A30] px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-[#E6E9ED]">
              Optional Aegisub Automation Lua Helper
            </h2>
            <p className="mt-0.5 text-xs text-[#8B939E]">
              Drop into Aegisub&apos;s <span className="font-mono">automation/autoload</span> folder
              to batch-shift timestamps or recolor pasted <span className="font-mono">eq-main</span>{' '}
              lines later.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyLua}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#323842] bg-[#111315] px-3 text-xs font-medium text-[#E6E9ED] transition-colors hover:bg-[#22262C]"
            >
              {copiedLua ? (
                <Check className="h-3.5 w-3.5 text-[#5FD18B]" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{copiedLua ? 'Copied Lua' : 'Copy Lua'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadLua}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#323842] bg-[#111315] px-3 text-xs font-medium text-[#E6E9ED] transition-colors hover:bg-[#22262C]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Save .lua</span>
            </button>
          </div>
        </div>
        <pre className="studio-scroll max-h-[340px] overflow-auto bg-[#111315] p-4 font-mono text-[11px] leading-relaxed text-[#C9D1DC]">
          {AEGISUB_LUA_HELPER}
        </pre>
      </section>

      {/* Run locally on your PC section */}
      <section className="rounded-lg border border-[#262A30] bg-[#181B1F] p-5">
        <h2 className="text-sm font-semibold text-[#E6E9ED]">
          Download &amp; Run on Your PC (Tech Stack)
        </h2>
        <p className="mt-2 text-xs leading-relaxed text-[#A3ABB8]">
          This live app is built with{' '}
          <strong className="text-[#E6E9ED]">HTML, TypeScript, React, Node.js (Express), and FFmpeg</strong>.
          If you only have <strong className="text-[#E6E9ED]">Python + FFmpeg</strong> on your PC
          (or want to run inside <strong className="text-[#E6E9ED]">Google Colab</strong>), open the{' '}
          <strong className="text-[#E6E9ED]">Colab &amp; PC</strong> tab to copy the single{' '}
          <span className="font-mono text-[#E6E9ED]">#@param</span> cell, download the{' '}
          <span className="font-mono text-[#E6E9ED]">.ipynb</span> notebook, or download the standalone{' '}
          <span className="font-mono text-[#E6E9ED]">ass_eq_flask.py</span> Flask web app.
        </p>
        <pre className="studio-scroll mt-3 overflow-x-auto rounded border border-[#262A30] bg-[#111315] p-3 font-mono text-[11px] leading-relaxed text-[#D4DBE5]">
{`# Option A — Python / Flask on your PC (no Node.js required):
pip install flask pillow numpy
python ass_eq_flask.py    # open http://127.0.0.1:5000

# Option B — Full React / Express app on your PC (requires Node.js 20+ and FFmpeg):
npm install
npm run dev               # open http://localhost:3000

# Local YouTube audio extraction helper:
yt-dlp -x --audio-format mp3 "https://youtu.be/VIDEO_ID"`}
        </pre>
      </section>
    </div>
  );
}
