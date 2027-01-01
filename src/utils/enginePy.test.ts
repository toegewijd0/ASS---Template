import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { validateEnginePyPlan } from '../types/enginePy';
import { DEFAULT_CONFIG } from '../types/equalizer';
import { DEFAULT_YOUTUBE_TEMPLATE } from '../types/template';
import { TAFSIR_CINEMA_STYLE } from '../types/videoStyle';
import { generateEnginePyColabCell, generateEnginePyScript } from './enginePy';
import {
  generateColabOneGoEngine,
  generateColabRenderEngine,
  generateWindowsRenderEngine,
} from './shortsEngine';

test('EnginePY script and Colab cell are pure ASCII, leak-free, and default to plan-only with bumper off', () => {
  const pySrc = generateEnginePyScript();
  assert.ok(/^[\x00-\x7F]*$/.test(pySrc), 'engine_py.py must be pure ASCII');
  assert.match(pySrc, /SCHEMA_VERSION = "enginepy\.v1"/);
  assert.match(pySrc, /gemini-helium/);
  assert.match(pySrc, /interactions\.create/);
  assert.match(pySrc, /DEFAULT_INCLUDE_BUMPER = False/);
  assert.match(pySrc, /_extract_rms_envelope/);
  assert.match(pySrc, /_annotate_cues_with_acoustics/);
  assert.match(pySrc, /_load_word_timestamps/);
  assert.match(pySrc, /_solve_and_snap_plan/);
  assert.ok(!/Quran surah|Tafsir Lecture|COLOR_TEAL_BG/i.test(pySrc));
  assert.ok(!/AIza[0-9A-Za-z_-]{20,}/.test(pySrc));

  const cell = generateEnginePyColabCell();
  assert.ok(/^[\x00-\x7F]*$/.test(cell), 'EnginePY Colab cell must be pure ASCII');
  assert.match(cell, /PLAN_ONLY = True/);
  assert.match(cell, /INCLUDE_BRAND_BUMPER = False/);
  assert.match(cell, /TRANSCRIPTION_JSON_PATH/);
});

test('EnginePY compiles and executes end-to-end (--no-ai --plan-only) with word-level snapping and valid enginepy.v1 JSON', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'enginepy-e2e-'));
  try {
    const pyFile = path.join(tmpDir, 'engine_py.py');
    fs.writeFileSync(pyFile, generateEnginePyScript(), 'utf8');
    execFileSync('python3', ['-m', 'py_compile', pyFile], { stdio: 'pipe' });

    const videoFile = path.join(tmpDir, 'clip.mp4');
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=#222222:s=320x180:r=24:d=28',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=220:sample_rate=16000:duration=28',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-c:a',
        'aac',
        '-shortest',
        videoFile,
      ],
      { stdio: 'pipe' },
    );

    const srtFile = path.join(tmpDir, 'clip.srt');
    fs.writeFileSync(
      srtFile,
      [
        '1',
        '00:00:00,200 --> 00:00:03,800',
        'This opening line introduces our core scientific paradox clearly.',
        '',
        '2',
        '00:00:06,200 --> 00:00:09,600',
        'Every measurement shifts when the observer changes frame.',
        '',
        '3',
        '00:00:11,000 --> 00:00:15,500',
        'Pause here and notice the quiet asymmetry beneath the data.',
        '',
        '4',
        '00:00:19,500 --> 00:00:24,800',
        'And that single insight reverses the entire conclusion we started with.',
        '',
      ].join('\n'),
      'utf8',
    );

    const trJson = path.join(tmpDir, 'transcription.json');
    fs.writeFileSync(
      trJson,
      JSON.stringify({
        words: [
          { word: 'This', start: 0.25, end: 0.55 },
          { word: 'opening', start: 0.56, end: 0.95 },
          { word: 'clearly.', start: 3.1, end: 3.72 },
          { word: 'Every', start: 6.24, end: 6.6 },
          { word: 'frame.', start: 9.0, end: 9.52 },
          { word: 'Pause', start: 11.08, end: 11.4 },
          { word: 'data.', start: 14.9, end: 15.4 },
          { word: 'And', start: 19.55, end: 19.8 },
          { word: 'with.', start: 24.1, end: 24.68 },
        ],
      }),
      'utf8',
    );

    const faceJson = path.join(tmpDir, 'general_data.json');
    fs.writeFileSync(
      faceJson,
      JSON.stringify([
        { t: 1.0, face_cx: 0.75 },
        { t: 12.0, face_cx: 0.25 },
        { t: 22.0, face_cx: 0.72 },
      ]),
      'utf8',
    );

    const planFile = path.join(tmpDir, 'enginepy_plan.json');
    const promptDump = execFileSync(
      'python3',
      [
        pyFile,
        '--video',
        videoFile,
        '--srt',
        srtFile,
        '--transcription-json',
        trJson,
        '--face-track',
        faceJson,
        '--dump-prompt',
      ],
      { encoding: 'utf8' },
    );
    assert.match(promptDump, /#1 \(0\.2-3\.8s\)/, 'Prompt must contain annotated SRT cue IDs');
    assert.ok(!/0\.56|9\.52|15\.4/.test(promptDump), 'Word-level transcription.json must NOT be dumped into Helium prompt');

    execFileSync(
      'python3',
      [
        pyFile,
        '--video',
        videoFile,
        '--srt',
        srtFile,
        '--transcription-json',
        trJson,
        '--face-track',
        faceJson,
        '--save-plan',
        planFile,
        '--plan-only',
        '--no-ai',
      ],
      { stdio: 'pipe' },
    );

    const parsed = JSON.parse(fs.readFileSync(planFile, 'utf8'));
    const check = validateEnginePyPlan(parsed);
    assert.equal(check.ok, true, `Invalid enginepy_plan.json: ${check.errors.join('; ')}`);
    assert.equal(check.plan!.audit.snapped_to_words > 0, true, 'Must snap cue boundaries to local transcription.json words');
    assert.ok(check.plan!.audit.bw_share_pct <= 30.0, 'B&W share must respect <=30% runtime cap');
    assert.equal(check.plan!.timeline.brand_bumper.enabled, false, 'Brand bumper must stay disabled by default');

    for (const c of check.plan!.timeline.gold_callouts) {
      const expectedSide = c.face_cx < 0.48 ? 'right' : 'left';
      assert.equal(c.side, expectedSide, 'Callout must anchor opposite the speaker face');
      for (const sp of check.plan!.timeline.split_screen_segments) {
        assert.ok(
          c.end <= sp.start || c.start >= sp.end,
          'Callout must never overlap a duality split-screen segment',
        );
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('EnginePY Phase 2 renders both split modes, B&W, wrapped RTL callouts, blur dissolves, and credit card from embedded plan', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'enginepy-p2-'));
  try {
    const pyFile = path.join(tmpDir, 'engine_py.py');
    fs.writeFileSync(pyFile, generateEnginePyScript(), 'utf8');
    execFileSync('python3', ['-m', 'py_compile', pyFile], { stdio: 'pipe' });

    const videoFile = path.join(tmpDir, 'sample.mp4');
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=s=320x180:r=24:d=12',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=240:sample_rate=48000:duration=12',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-c:a',
        'aac',
        '-shortest',
        videoFile,
      ],
      { stdio: 'pipe' },
    );

    const samplePlan = {
      schema_version: 'enginepy.v1' as const,
      generator: 'EnginePY (Studio Server)',
      model: 'gemini-helium',
      mode: 'helium' as const,
      media: {
        width: 640,
        height: 360,
        fps: 30,
        duration: 254.299,
        has_audio: true,
        silence_count: 68,
        scene_cut_count: 8,
        cue_count: 202,
        word_count: 0,
      },
      profile: {
        language: 'fa',
        direction: 'rtl' as const,
        topic_domain: 'test_domain',
        emotional_arc: 'test_arc',
      },
      archetypes: {
        concept_callout_slot: { empty_slot: true as const, style_locked: true as const },
        duality_split_slot: { empty_slot: true as const, style_locked: true as const },
        monochrome_beat_slot: { empty_slot: true as const, style_locked: true as const },
        whip_focus_slot: { empty_slot: true as const, style_locked: true as const },
        credit_card_slot: { empty_slot: true as const, style_locked: true as const },
        brand_bumper_slot: { empty_slot: true as const, style_locked: true as const },
      },
      timeline: {
        split_screen_segments: [
          {
            id: 'p1',
            archetype: 'duality_split_slot' as const,
            start: 0.4,
            end: 3.4,
            mode: 'color_left_bw_right' as const,
            echo_zoom: 1.33,
            focus_face_cx: 0.462,
            snapped_by: 'pause' as const,
            confidence: 0.94,
            scores: { intensity: 86, gravity: 72, contrast: 96 },
            reason: 'opening',
          },
          {
            id: 'p12',
            archetype: 'duality_split_slot' as const,
            start: 7.4,
            end: 10.4,
            mode: 'bw_left_color_right' as const,
            echo_zoom: 1.33,
            focus_face_cx: 0.462,
            snapped_by: 'pause' as const,
            confidence: 0.95,
            scores: { intensity: 88, gravity: 86, contrast: 97 },
            reason: 'climax',
          },
        ],
        bw_segments: [
          {
            id: 'p3',
            archetype: 'monochrome_beat_slot' as const,
            start: 3.6,
            end: 6.8,
            snapped_by: 'srt_cue' as const,
            confidence: 0.89,
            scores: { intensity: 42, gravity: 90, contrast: 74 },
            reason: 'solemn',
          },
        ],
        gold_callouts: [
          {
            id: 'p8',
            archetype: 'concept_callout_slot' as const,
            start: 4.0,
            end: 6.6,
            cue_start_id: 1,
            cue_end_id: 2,
            snapped_by: 'srt_cue' as const,
            kicker: 'رصد روزانه',
            headline: 'ماهواره‌های اسرائیل را داشتیم',
            citation: '',
            side: 'right' as const,
            face_cx: 0.442,
            direction: 'rtl' as const,
            confidence: 0.85,
            scores: { intensity: 66, gravity: 73, contrast: 75 },
            reason: 'long rtl headline wrap test',
          },
        ],
        blur_dissolves: [
          { at: 3.4, dur: 0.34, sigma: 24, snapped_by: 'pause' as const, trigger: 'p1_out' },
          { at: 7.4, dur: 0.34, sigma: 26, snapped_by: 'scene_cut' as const, trigger: 'p12_in' },
        ],
        credit_card: {
          archetype: 'credit_card_slot' as const,
          enabled: true,
          duration: 1.6,
          title: 'مذاکره و عهدشکنی دشمن',
          subtitle: 'تحلیل تاریخی و راهبردی',
          date_line: '',
          direction: 'rtl' as const,
        },
        brand_bumper: {
          archetype: 'brand_bumper_slot' as const,
          enabled: false,
          duration: 2.4,
          bg_hex: '#16202A',
          accent_hex: '#F1C553',
          logo_path: '',
        },
      },
      rejected_proposals: [],
      audit: {
        bw_share_pct: 10.4,
        dropped_overlaps: 0,
        dropped_cooldowns: 0,
        dropped_short: 0,
        dropped_bw_cap: 0,
        snapped_to_words: 0,
        snapped_to_pauses: 12,
        snapped_to_cuts: 0,
        notes: [],
      },
    };

    const planFile = path.join(tmpDir, 'plan.json');
    const outFile = path.join(tmpDir, 'out.mp4');
    fs.writeFileSync(planFile, JSON.stringify(samplePlan, null, 2), 'utf8');

    execFileSync(
      'python3',
      [pyFile, '--video', videoFile, '--plan', planFile, '--output', outFile],
      { stdio: 'pipe' },
    );
    const st = fs.statSync(outFile);
    assert.ok(st.size > 15_000, `Expected valid rendered MP4, got ${st.size} bytes`);

    const renderCell = generateEnginePyColabCell({ embeddedPlan: samplePlan, planOnly: false });
    assert.ok(/^[\x00-\x7F]*$/.test(renderCell), 'Embedded-plan Colab cell must be pure ASCII');
    assert.match(renderCell, /PLAN_ONLY = False/);
    assert.match(renderCell, /fonts-vazirmatn/);
    assert.match(renderCell, /enginepy_plan\.json/);
    assert.match(renderCell, /--plan/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ONE-GO Colab, Colab #@param, and Windows Python route tafsir-cinema to EnginePY with zero VHS leakage', () => {
  const driveVideo = '/content/drive/MyDrive/videos/03.mp4';
  const minimalPlan = {
    schema_version: 'enginepy.v1' as const,
    generator: 'EnginePY (Studio Server)',
    model: 'gemini-helium',
    mode: 'helium' as const,
    media: {
      width: 1920,
      height: 1080,
      fps: 30,
      duration: 95,
      has_audio: true,
      silence_count: 10,
      scene_cut_count: 4,
      cue_count: 40,
      word_count: 0,
    },
    profile: {
      language: 'en',
      direction: 'ltr' as const,
      topic_domain: 'History lecture',
      emotional_arc: 'Calm to emphatic',
    },
    archetypes: {
      concept_callout_slot: { empty_slot: true as const, style_locked: true as const },
      duality_split_slot: { empty_slot: true as const, style_locked: true as const },
      monochrome_beat_slot: { empty_slot: true as const, style_locked: true as const },
      whip_focus_slot: { empty_slot: true as const, style_locked: true as const },
      credit_card_slot: { empty_slot: true as const, style_locked: true as const },
      brand_bumper_slot: { empty_slot: true as const, style_locked: true as const },
    },
    timeline: {
      split_screen_segments: [],
      bw_segments: [],
      gold_callouts: [],
      blur_dissolves: [],
      credit_card: {
        archetype: 'credit_card_slot' as const,
        enabled: true,
        start: 0.4,
        end: 5.0,
        duration: 4.6,
        title: 'Episode 03',
        subtitle: 'Speaker',
        date_line: '2026',
        direction: 'ltr' as const,
      },
      brand_bumper: {
        archetype: 'brand_bumper_slot' as const,
        enabled: false,
        duration: 2.4,
        bg_hex: '#16202A',
        accent_hex: '#F1C553',
        logo_path: '',
      },
    },
    rejected_proposals: [],
    audit: {
      bw_share_pct: 0,
      dropped_overlaps: 0,
      dropped_cooldowns: 0,
      dropped_short: 0,
      dropped_bw_cap: 0,
      snapped_to_words: 0,
      snapped_to_pauses: 0,
      snapped_to_cuts: 0,
      notes: [],
    },
  };

  const oneGo = generateColabOneGoEngine(DEFAULT_CONFIG, DEFAULT_YOUTUBE_TEMPLATE, {
    videoStyle: TAFSIR_CINEMA_STYLE,
    enginePyPlan: minimalPlan,
    mainDriveColabPath: driveVideo,
  });
  assert.match(oneGo, /EnginePY \(enginepy\.v1\)/);
  assert.match(oneGo, /PLAN_ONLY = False/);
  assert.match(oneGo, /03\.mp4/);
  assert.match(oneGo, /--plan/);
  assert.doesNotMatch(oneGo, /vhs_grade_filters|build_vhs2_overlay_png|vhs2_sprocket|vhs_glitch_sfx/i);

  const colabParam = generateColabRenderEngine(DEFAULT_CONFIG, DEFAULT_YOUTUBE_TEMPLATE, {
    videoStyle: TAFSIR_CINEMA_STYLE,
    enginePyPlan: null,
    mainDriveColabPath: driveVideo,
  });
  assert.match(colabParam, /EnginePY \(enginepy\.v1\)/);
  assert.match(colabParam, /PLAN_ONLY = True/);
  assert.doesNotMatch(colabParam, /vhs_grade_filters|build_vhs2_overlay_png|vhs2_sprocket|vhs_glitch_sfx/i);

  const winPy = generateWindowsRenderEngine(DEFAULT_CONFIG, DEFAULT_YOUTUBE_TEMPLATE, {
    videoStyle: TAFSIR_CINEMA_STYLE,
  });
  assert.match(winPy, /SCHEMA_VERSION = "enginepy\.v1"/);
  assert.doesNotMatch(winPy, /vhs_grade_filters|build_vhs2_overlay_png|vhs2_sprocket|vhs_glitch_sfx/i);
});

