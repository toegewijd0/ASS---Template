import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_SHORTS_TEMPLATE } from '../types/template';
import { buildStyleCacheFilename } from './shortsEngine';
import { buildBatchBgStyleEntries, generateBatchBgPrerenderScript } from './motionBatchPrerender';

describe('batch background pre-render generator', () => {
  it('matches render_shorts.py deterministic cache filenames', () => {
    const entries = buildBatchBgStyleEntries(DEFAULT_SHORTS_TEMPLATE, {
      styleIds: ['aurora-silk'],
      width: 1080,
      height: 1920,
      fps: 30,
      durationSec: 12,
      preset: 'veryslow',
      crf: 30,
      baseColor: DEFAULT_SHORTS_TEMPLATE.motionBgBaseColor,
      accentColor: DEFAULT_SHORTS_TEMPLATE.motionBgAccentColor,
      speed: DEFAULT_SHORTS_TEMPLATE.motionBgSpeed,
      intensity: DEFAULT_SHORTS_TEMPLATE.motionBgIntensity,
      bgDim: DEFAULT_SHORTS_TEMPLATE.bgDim,
    });
    assert.equal(entries.length, 1);
    const expected = buildStyleCacheFilename(
      {
        ...DEFAULT_SHORTS_TEMPLATE,
        bgMode: 'motion',
        motionBgStyle: 'aurora-silk',
        styleDurationSec: 12,
      },
      12,
    );
    assert.equal(entries[0].cacheFilename, expected);
    assert.equal(entries[0].outputFilename, expected);
  });

  it('generates separate sequential snippet sections for multiple selected styles', () => {
    const script = generateBatchBgPrerenderScript(DEFAULT_SHORTS_TEMPLATE, {
      styleIds: ['ambient-pillar', 'aurora-silk', 'ember-rise'],
      width: 1080,
      height: 1920,
      fps: 30,
      durationSec: 8,
      preset: 'fast',
      crf: 26,
      baseColor: '#0F161D',
      accentColor: '#E8C290',
      speed: 1.0,
      intensity: 1.0,
      bgDim: 0.14,
      appRoot: 'C:\\AssStudio',
      skipIfCached: true,
      mode: 'pc',
    });

    assert.ok(script.includes('[1/3] BG STYLE:'));
    assert.ok(script.includes('[2/3] BG STYLE:'));
    assert.ok(script.includes('[3/3] BG STYLE:'));
    assert.ok(script.includes('STYLE_JOB_1 ='));
    assert.ok(script.includes('STYLE_JOB_2 ='));
    assert.ok(script.includes('STYLE_JOB_3 ='));
    assert.ok(script.includes('render_single_bg_style(STYLE_JOB_1'));
    assert.ok(script.includes('render_single_bg_style(STYLE_JOB_2'));
    assert.ok(script.includes('render_single_bg_style(STYLE_JOB_3'));
    assert.ok(script.includes('style_cache'));
    assert.ok(script.includes('SKIP_IF_CACHED = True'));
  });

  it('supports custom motion background styles with embedded Python snippet', () => {
    const script = generateBatchBgPrerenderScript(DEFAULT_SHORTS_TEMPLATE, {
      styleIds: ['my-custom-nebula'],
      width: 1920,
      height: 1080,
      fps: 30,
      durationSec: 10,
      preset: 'medium',
      crf: 28,
      baseColor: '#081018',
      accentColor: '#66CCFF',
      speed: 1.2,
      intensity: 1.1,
      bgDim: 0.1,
      customStyles: [
        {
          id: 'my-custom-nebula',
          name: 'My Custom Nebula',
          mood: 'Custom test',
          baseColor: '#081018',
          accentColor: '#66CCFF',
          jsSnippet: 'ctx.fillRect(0,0,w,h);',
          pySnippet: 'rgb = rgb + 10.0',
          thumbGifDataUrl: 'data:image/gif;base64,',
          createdAt: 1700000000000,
        },
      ],
      mode: 'colab',
    });

    assert.ok(script.includes('#@title ASS EQ Studio'));
    assert.ok(script.includes('[CUSTOM]'));
    assert.ok(script.includes('rgb = rgb + 10.0'));
  });
});
