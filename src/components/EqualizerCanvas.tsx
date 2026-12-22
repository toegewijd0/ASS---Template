import { useEffect, useRef } from 'react';
import type { EqualizerConfig, SpectrumFrame } from '../types/equalizer';
import { drawEqualizerAtOrigin } from '../utils/eqDraw';

interface EqualizerCanvasProps {
  config: EqualizerConfig;
  frame: SpectrumFrame | null;
}

export function EqualizerCanvas({ config, frame }: EqualizerCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { playResX, playResY } = config;
    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(playResX, playResY));
    const width = Math.max(320, Math.round(playResX * scale));
    const height = Math.max(180, Math.round(playResY * scale));

    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    ctx.save();
    ctx.clearRect(0, 0, width, height);

    // Subtle atmospheric dark backdrop matched gently to active theme hue
    const bgGrad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.48,
      width * 0.06,
      width * 0.5,
      height * 0.5,
      width * 0.72,
    );
    if (config.activeThemeId === 'horizon-pearl') {
      bgGrad.addColorStop(0, 'rgba(72, 58, 46, 0.88)');
      bgGrad.addColorStop(0.6, 'rgba(34, 29, 25, 0.94)');
      bgGrad.addColorStop(1, 'rgba(14, 13, 12, 0.98)');
    } else if (config.activeThemeId === 'silverish-blue' || config.activeThemeId === 'celestial-arc') {
      bgGrad.addColorStop(0, 'rgba(28, 39, 54, 0.92)');
      bgGrad.addColorStop(1, 'rgba(12, 15, 20, 0.97)');
    } else if (config.activeThemeId === 'botanical-nature') {
      bgGrad.addColorStop(0, 'rgba(24, 38, 31, 0.92)');
      bgGrad.addColorStop(1, 'rgba(12, 16, 14, 0.97)');
    } else if (config.activeThemeId === 'mystical-violet') {
      bgGrad.addColorStop(0, 'rgba(37, 29, 54, 0.92)');
      bgGrad.addColorStop(1, 'rgba(13, 12, 19, 0.97)');
    } else if (config.activeThemeId === 'crimson-noir') {
      bgGrad.addColorStop(0, 'rgba(46, 22, 26, 0.92)');
      bgGrad.addColorStop(1, 'rgba(14, 11, 12, 0.97)');
    } else if (config.activeThemeId === 'editorial-fashion') {
      bgGrad.addColorStop(0, 'rgba(38, 33, 27, 0.92)');
      bgGrad.addColorStop(1, 'rgba(13, 12, 11, 0.97)');
    } else {
      bgGrad.addColorStop(0, 'rgba(26, 29, 34, 0.92)');
      bgGrad.addColorStop(1, 'rgba(13, 15, 18, 0.97)');
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    ctx.scale(scale, scale);

    if (config.showSafeGuides) {
      ctx.save();
      ctx.strokeStyle = 'rgba(230, 233, 237, 0.16)';
      ctx.setLineDash([10, 8]);
      ctx.lineWidth = 1.5;
      ctx.strokeRect(playResX * 0.05, playResY * 0.05, playResX * 0.9, playResY * 0.9);
      ctx.strokeStyle = 'rgba(232, 106, 51, 0.25)';
      ctx.strokeRect(playResX * 0.1, playResY * 0.1, playResX * 0.8, playResY * 0.8);
      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(232, 106, 51, 0.45)';
      ctx.beginPath();
      ctx.moveTo(config.posX - 24, config.posY);
      ctx.lineTo(config.posX + 24, config.posY);
      ctx.moveTo(config.posX, config.posY - 24);
      ctx.lineTo(config.posX, config.posY + 24);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(config.posX, config.posY);
    drawEqualizerAtOrigin(ctx, config, frame);
    ctx.restore();

    if (config.showSampleSubtitle) {
      const fontSize = Math.round(Math.min(playResX, playResY) * 0.052);
      const subY =
        config.style === 'horizon'
          ? Math.max(fontSize + 24, config.posY - config.maxHeight - 44)
          : playResY - Math.round(playResY * 0.075);
      ctx.save();
      ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.lineWidth = Math.max(3, fontSize * 0.14);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
      ctx.lineJoin = 'round';
      ctx.strokeText('Sample subtitle line above EQ layer', playResX / 2, subY);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText('Sample subtitle line above EQ layer', playResX / 2, subY);
      ctx.restore();
    }

    ctx.restore();
  }, [config, frame]);

  const isPortrait = config.playResY > config.playResX;

  return (
    <div className="checker-stage relative flex w-full items-center justify-center overflow-hidden rounded-lg border border-[#262A30] p-2 sm:p-3">
      <canvas
        ref={canvasRef}
        data-testid="equalizer-canvas"
        aria-label={`Live ${config.style} equalizer preview at ${config.playResX} by ${config.playResY}`}
        style={{
          aspectRatio: `${config.playResX} / ${config.playResY}`,
          maxHeight: isPortrait ? '540px' : '580px',
        }}
        className={`${isPortrait ? 'h-auto w-auto max-w-full' : 'w-full h-auto'} rounded border border-[#2E343D] shadow-2xl`}
      />
    </div>
  );
}
