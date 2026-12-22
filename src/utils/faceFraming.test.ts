import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildRecordedFaceTrackPlan,
  computeAdaptiveFaceZoom,
  computeVideoCropRect,
  generateFaceTrackEngineSnippet,
  getBaselineFaceHeight,
  parseGeneralDataJson,
} from './faceFraming';

describe('scale-aware auto face framing', () => {
  const sampleJson = {
    width: 1920,
    height: 1080,
    scenes: [
      { scene: 0, start: 0, end: 4, bbox: [800, 260, 1040, 500] },   // fh = 240/1080 = 0.2222 (baseline)
      { scene: 1, start: 4, end: 8, bbox: [700, 160, 1180, 640] },   // fh = 480/1080 = 0.4444 (2x close-up!)
      { scene: 2, start: 8, end: 12, bbox: [860, 320, 980, 440] },   // fh = 120/1080 = 0.1111 (0.5x wide shot!)
    ],
  };

  it('derives baseline face height from first valid target', () => {
    const track = parseGeneralDataJson(sampleJson, 'demo.json');
    assert.equal(track.targets.length, 3);
    const baseline = getBaselineFaceHeight(track);
    assert.ok(baseline !== null);
    assert.ok(Math.abs(baseline - 240 / 1080) < 0.005);
  });

  it('zooms out on close-up cuts and zooms in on wide cuts', () => {
    const track = parseGeneralDataJson(sampleJson, 'demo.json');
    const baseline = getBaselineFaceHeight(track)!;

    const baselineRes = computeAdaptiveFaceZoom({
      target: track.targets[0],
      baselineFaceHeight: baseline,
      baseZoom: 2.0,
      autoScaleMatch: true,
      scaleMode: 'auto-first',
      minZoom: 1.0,
      maxZoom: 4.5,
      sensitivity: 1.0,
    });
    assert.ok(Math.abs(baselineRes.zoom - 2.0) < 0.02);

    const closeUpRes = computeAdaptiveFaceZoom({
      target: track.targets[1],
      baselineFaceHeight: baseline,
      baseZoom: 2.0,
      autoScaleMatch: true,
      scaleMode: 'auto-first',
      minZoom: 1.0,
      maxZoom: 4.5,
      sensitivity: 1.0,
    });
    assert.ok(closeUpRes.scaleRatio > 1.9);
    assert.ok(Math.abs(closeUpRes.zoom - 1.0) < 0.05, `Expected zoom out to ~1.0x, got ${closeUpRes.zoom}`);

    const wideRes = computeAdaptiveFaceZoom({
      target: track.targets[2],
      baselineFaceHeight: baseline,
      baseZoom: 2.0,
      autoScaleMatch: true,
      scaleMode: 'auto-first',
      minZoom: 1.0,
      maxZoom: 4.5,
      sensitivity: 1.0,
    });
    assert.ok(wideRes.scaleRatio < 0.55);
    assert.ok(Math.abs(wideRes.zoom - 4.0) < 0.08, `Expected zoom in to ~4.0x, got ${wideRes.zoom}`);
  });

  it('respects minZoom/maxZoom clamps and sensitivity blending', () => {
    const track = parseGeneralDataJson(sampleJson, 'demo.json');
    const baseline = getBaselineFaceHeight(track)!;

    const clamped = computeAdaptiveFaceZoom({
      target: track.targets[2],
      baselineFaceHeight: baseline,
      baseZoom: 2.0,
      autoScaleMatch: true,
      minZoom: 1.2,
      maxZoom: 2.8,
      sensitivity: 1.0,
    });
    assert.equal(clamped.zoom, 2.8);
    assert.equal(clamped.clamped, true);

    const soft = computeAdaptiveFaceZoom({
      target: track.targets[1],
      baselineFaceHeight: baseline,
      baseZoom: 2.0,
      autoScaleMatch: true,
      minZoom: 1.0,
      maxZoom: 4.0,
      sensitivity: 0.5,
    });
    assert.ok(soft.zoom > 1.2 && soft.zoom < 1.65, `Expected softened zoom ~1.41x, got ${soft.zoom}`);
  });

  it('keeps computeVideoCropRect backwards-compatible and applies effectiveZoom', () => {
    const baseCrop = computeVideoCropRect({
      srcW: 1920,
      srcH: 1080,
      dstW: 460,
      dstH: 452,
      zoom: 2.0,
      offsetXPercent: 0,
      offsetYPercent: 0,
    });
    const zoomOutCrop = computeVideoCropRect({
      srcW: 1920,
      srcH: 1080,
      dstW: 460,
      dstH: 452,
      zoom: 2.0,
      effectiveZoom: 1.0,
      offsetXPercent: 0,
      offsetYPercent: 0,
    });
    assert.ok(zoomOutCrop.sw > baseCrop.sw * 1.9);
  });

  it('records valid in-bounds keyframes and generates a rich Python engine snippet', () => {
    const track = parseGeneralDataJson(sampleJson, 'demo.json');
    const plan = buildRecordedFaceTrackPlan({
      track,
      srcW: 1920,
      srcH: 1080,
      dstW: 460,
      dstH: 452,
      durationSec: 12,
      baseZoom: 1.8,
      headroomBias: 0.38,
      autoScaleMatch: true,
      scaleMode: 'auto-first',
      targetHeightRatio: 0.28,
      minZoom: 1.0,
      maxZoom: 3.5,
      sensitivity: 1.0,
      transitionMode: 'smooth',
    });

    assert.ok(plan);
    assert.equal(plan.keyframes.length, 3);
    assert.equal(plan.sceneCount, 3);
    assert.ok(plan.keyframes[1].adaptiveZoom < plan.keyframes[0].adaptiveZoom);
    assert.ok(plan.keyframes[2].adaptiveZoom > plan.keyframes[0].adaptiveZoom);

    for (const kf of plan.keyframes) {
      assert.ok(kf.cropRectPx.sx >= 0);
      assert.ok(kf.cropRectPx.sy >= 0);
      assert.ok(kf.cropRectPx.sx + kf.cropRectPx.sw <= 1921);
      assert.ok(kf.cropRectPx.sy + kf.cropRectPx.sh <= 1081);
    }

    const snippet = generateFaceTrackEngineSnippet(plan, {
      inputVideo: 'speaker.mp4',
      outputVideo: 'tracked.mp4',
      fps: 30,
      preset: 'veryslow',
      crf: 30,
    });
    assert.ok(snippet.includes('RECORDED_FACE_TRACK = {'));
    assert.ok(snippet.includes('compute_scene_crop'));
    assert.ok(snippet.includes('build_filtergraph'));
    assert.ok(snippet.includes('speaker.mp4'));
    assert.ok(snippet.includes('adaptiveZoom'));
  });
});
