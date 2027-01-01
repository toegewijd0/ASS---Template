import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEnginePyPlan } from '../types/enginePy';
import {
  annotateEnginePyCues,
  buildEnginePyDirectorPrompt,
  buildSpeakerTimelineFromFaceTrack,
  extractEnginePyJsonBlock,
  formatEnginePySummary,
  parseSrtForEnginePy,
  parseWordTimestampsJson,
  solveAndSnapEnginePyPlan,
} from './enginePyRunner';

const SAMPLE_SRT = `1
00:00:00,400 --> 00:00:03,800
Two voices debate the quiet center of the question.

2
00:00:05,200 --> 00:00:09,000
Pause and hear what changes when pride steps back.

3
00:00:10,000 --> 00:00:14,500
A simple test reveals the real measure of strength.

4
00:00:16,000 --> 00:00:22,500
Then silence returns across the whole hall slowly.

5
00:00:24,000 --> 00:00:31,000
When tension rises, the final choice becomes unmistakable.
`;

test('parseSrtForEnginePy and parseWordTimestampsJson keep word-level JSON isolated from Helium prompt', () => {
  const cues = parseSrtForEnginePy(SAMPLE_SRT);
  assert.equal(cues.length, 5);
  assert.equal(cues[0].id, 1);
  assert.equal(cues[0].start, 0.4);

  const words = parseWordTimestampsJson(
    JSON.stringify({
      segments: [
        {
          words: [
            { word: 'Two', start: 0.48, end: 0.72 },
            { word: 'voices', start: 0.75, end: 1.15 },
            { word: 'Pause', start: 5.31, end: 5.7 },
            { word: 'back', start: 8.62, end: 8.95 },
          ],
        },
      ],
    }),
  );
  assert.equal(words.length, 4);

  const annotated = annotateEnginePyCues(cues, [], [{ start: 4.1, end: 5.0, mid: 4.55, dur: 0.9 }], [4.9]);
  assert.ok(annotated[1].tags.some((t) => t.startsWith('pause_before=')));
  assert.ok(annotated[1].tags.includes('scene_cut'));

  const speakers = buildSpeakerTimelineFromFaceTrack({
    targets: [
      { startTime: 0, endTime: 18, cx: 0.72, cy: 0.4 },
      { startTime: 18, endTime: 35, cx: 0.28, cy: 0.4 },
    ],
  });
  assert.ok(speakers.length >= 2);
  assert.equal(speakers[0].speaker_side, 'right');

  const prompt = buildEnginePyDirectorPrompt({
    meta: { width: 1920, height: 1080, fps: 30, duration: 35, has_audio: true },
    annotatedCues: annotated,
    silences: [{ start: 4.1, end: 5.0, mid: 4.55, dur: 0.9 }],
    cuts: [4.9],
    speakers,
  });
  // Word-level timestamps must NEVER be leaked inside the Gemini prompt
  assert.ok(!prompt.includes('0.48'));
  assert.ok(!prompt.includes('5.31'));
  assert.ok(prompt.includes('pause_before='));
  assert.ok(prompt.includes('concept_callout_slot'));
});

test('solveAndSnapEnginePyPlan enforces word snapping, <=30% B&W cap, no split/callout overlap, and opposite-face placement', () => {
  const cues = parseSrtForEnginePy(SAMPLE_SRT);
  const annotated = annotateEnginePyCues(cues, [], [], []);
  const words = parseWordTimestampsJson(
    JSON.stringify({
      words: [
        { word: 'Two', start: 0.51, end: 0.8 },
        { word: 'question', start: 3.3, end: 3.72 },
        { word: 'Pause', start: 5.25, end: 5.6 },
        { word: 'back', start: 8.5, end: 8.88 },
      ],
    }),
  );
  const speakers = buildSpeakerTimelineFromFaceTrack({
    targets: [{ startTime: 0, endTime: 35, cx: 0.74, cy: 0.4 }],
  });

  const rawDir = extractEnginePyJsonBlock(`\`\`\`json
{
  "language": "en",
  "direction": "ltr",
  "topic_domain": "debate",
  "emotional_arc": "tension to stillness to resolution",
  "proposals": [
    {"id": "s1", "archetype": "duality_split_slot", "cue_start_id": 1, "cue_end_id": 1, "split_mode": "color_left_bw_right", "confidence": 0.92, "scores": {"intensity": 86, "gravity": 60, "contrast": 92}, "reason": "hook"},
    {"id": "c_overlap", "archetype": "concept_callout_slot", "cue_start_id": 1, "cue_end_id": 1, "kicker": "Skip", "headline": "Should Drop", "confidence": 0.75, "scores": {"intensity": 70, "gravity": 60, "contrast": 70}, "reason": "overlaps split"},
    {"id": "c_valid", "archetype": "concept_callout_slot", "cue_start_id": 2, "cue_end_id": 2, "kicker": "Quiet Shift", "headline": "When Pride Steps Back", "citation": "", "confidence": 0.9, "scores": {"intensity": 74, "gravity": 72, "contrast": 80}, "reason": "key turn"},
    {"id": "bw1", "archetype": "monochrome_beat_slot", "cue_start_id": 4, "cue_end_id": 4, "confidence": 0.88, "scores": {"intensity": 52, "gravity": 92, "contrast": 68}, "reason": "solemn beat"},
    {"id": "bw_cap", "archetype": "monochrome_beat_slot", "cue_start_id": 5, "cue_end_id": 5, "confidence": 0.8, "scores": {"intensity": 55, "gravity": 85, "contrast": 70}, "reason": "would exceed 30%"}
  ],
  "credit_card": {"duration": 2.8, "title": "Quiet Center", "subtitle": "Speaker", "date_line": "2026"}
}
\`\`\``);

  const plan = solveAndSnapEnginePyPlan({
    rawDir,
    meta: { width: 1920, height: 1080, fps: 30, duration: 35, has_audio: true },
    annotatedCues: annotated,
    words,
    silences: [],
    cuts: [],
    speakers,
    modelName: 'gemini-helium',
    mode: 'helium',
  });

  const validation = validateEnginePyPlan(plan);
  assert.equal(validation.ok, true, validation.errors.join('; '));
  assert.equal(plan.timeline.split_screen_segments.length, 1);
  assert.equal(plan.timeline.split_screen_segments[0].start, 0.51);
  assert.equal(plan.timeline.gold_callouts.length, 1);
  assert.equal(plan.timeline.gold_callouts[0].id, 'c_valid');
  // Speaker is on right (0.74) -> callout MUST anchor on left
  assert.equal(plan.timeline.gold_callouts[0].side, 'left');
  // B&W cap <= 30%
  assert.ok(plan.audit.bw_share_pct <= 30, `B&W share ${plan.audit.bw_share_pct}% exceeded 30%`);
  assert.ok(plan.audit.dropped_overlaps >= 1);
  assert.ok(plan.audit.dropped_bw_cap >= 1);
  assert.ok(plan.audit.snapped_to_words >= 3);
  assert.equal(plan.timeline.brand_bumper.enabled, false);

  const summary = formatEnginePySummary(plan);
  assert.ok(summary.includes('enginepy.v1'));
  assert.ok(summary.includes('When Pride Steps Back'));
});

test('Phase 2 calibration snaps boundaries to scene cuts within 0.65s and shortens blur dissolves for short splits', () => {
  const cues = [
    { id: 1, start: 6.72, end: 10.18, text: 'Opening paradox hook line', rms: 0.2, rms_ratio: 1.2, wpm: 120, gap_before: 0.5, tags: ['energy_rise'] },
    { id: 2, start: 227.76, end: 234.48, text: 'Emotional closing beat before cut', rms: 0.1, rms_ratio: 0.7, wpm: 95, gap_before: 0.8, tags: ['slow'] },
  ];
  const plan = solveAndSnapEnginePyPlan({
    rawDir: {
      language: 'fa',
      direction: 'rtl',
      topic_domain: 'calibration',
      emotional_arc: 'short test',
      proposals: [
        {
          id: 'p1',
          archetype: 'duality_split_slot',
          cue_start_id: 1,
          cue_end_id: 1,
          split_mode: 'color_left_bw_right',
          confidence: 0.94,
          scores: { intensity: 86, gravity: 72, contrast: 96 },
          reason: 'short split',
        },
        {
          id: 'p13',
          archetype: 'monochrome_beat_slot',
          cue_start_id: 2,
          cue_end_id: 2,
          confidence: 0.93,
          scores: { intensity: 58, gravity: 98, contrast: 86 },
          reason: 'ends 0.52s before 235.0s cut',
        },
      ],
      credit_card: { duration: 2.8, title: 'Test', subtitle: '', date_line: '' },
    },
    meta: { width: 640, height: 360, fps: 30, duration: 254.3, has_audio: true },
    annotatedCues: cues,
    words: [],
    silences: [],
    cuts: [235.0],
    speakers: [{ t: 10, face_cx: 0.46, speaker_side: 'left' }],
    modelName: 'gemini-helium',
    mode: 'helium',
  });

  const p13 = plan.timeline.bw_segments.find((b) => b.id === 'p13');
  assert.ok(p13, 'Expected p13 B&W segment');
  assert.equal(p13!.end, 235.0, 'Expected p13 end to snap cleanly to the 235.0s scene cut (0.52s away)');

  const p1In = plan.timeline.blur_dissolves.find((d) => d.trigger === 'p1_in');
  assert.ok(p1In, 'Expected p1_in dissolve');
  assert.ok(p1In!.dur <= 0.42, `Expected adaptive shorter dissolve on 3.46s split, got ${p1In!.dur}`);

  const p13Out = plan.timeline.blur_dissolves.find((d) => d.trigger === 'p13_out');
  assert.ok(p13Out, 'Expected p13_out dissolve');
  assert.equal(p13Out!.snapped_by, 'scene_cut');
  assert.ok(p13Out!.dur <= 0.34, `Expected tight dissolve on scene cut, got ${p13Out!.dur}`);
});
