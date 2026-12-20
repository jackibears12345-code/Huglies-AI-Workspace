import { useEffect, useRef } from 'react';

interface MatrixRainCanvasProps {
  active?: boolean;
  className?: string;
  opacity?: number;
}

const MATRIX_GLYPHS =
  '01HUGLIESAICODEMATRIX{}[]()<>/=+-*;:0123456789ABCDEF';

export function MatrixRainCanvas({
  active = true,
  className = '',
  opacity = 0.32,
}: MatrixRainCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let lastTick = 0;
    const fontSize = 12;
    let columns: number[] = [];

    const resize = () => {
      const parent = canvas.parentElement;
      const w = parent ? parent.clientWidth : canvas.clientWidth || 320;
      const h = parent ? parent.clientHeight : canvas.clientHeight || 240;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(w * dpr));
      canvas.height = Math.max(1, Math.floor(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const colCount = Math.max(8, Math.floor(w / fontSize));
      columns = Array.from({ length: colCount }, () =>
        Math.floor(Math.random() * Math.max(8, h / fontSize)),
      );
    };

    resize();
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) {
      ro.observe(canvas.parentElement);
    }

    const drawFrame = (now: number) => {
      const w = canvas.clientWidth || 320;
      const h = canvas.clientHeight || 240;

      if (!reducedMotion && now - lastTick < 48) {
        rafId = requestAnimationFrame(drawFrame);
        return;
      }
      lastTick = now;

      ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
      ctx.fillRect(0, 0, w, h);

      ctx.font = `${fontSize}px "JetBrains Mono", monospace`;

      for (let i = 0; i < columns.length; i++) {
        const y = columns[i] * fontSize;
        const char = MATRIX_GLYPHS.charAt(
          Math.floor(Math.random() * MATRIX_GLYPHS.length),
        );
        const x = i * fontSize;

        // Crisp monochrome head & trailing glyphs
        ctx.fillStyle = Math.random() > 0.25 ? '#FFFFFF' : '#A3A3A3';
        ctx.fillText(char, x, y);

        if (y > h && Math.random() > 0.965) {
          columns[i] = 0;
        } else {
          columns[i] += 1;
        }
      }

      if (!reducedMotion) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, canvas.clientWidth || 320, canvas.clientHeight || 240);

    if (reducedMotion) {
      drawFrame(performance.now());
    } else {
      rafId = requestAnimationFrame(drawFrame);
    }

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [active]);

  if (!active) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{ opacity }}
      className={`pointer-events-none select-none w-full h-full block ${className}`}
    />
  );
}
