import { useEffect, useMemo, useRef, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  FileText,
  Film,
  Layers,
  Loader2,
  Pause,
  Play,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { drawStoryboardAtTime, getCanvasDimensions } from '../lib/videoEngine';
import { MarkdownPreview } from './MarkdownPreview';
import type { SharedItem, SlideItem } from '../types/workspace';

interface SharedViewProps {
  shareId: string;
  onOpenWorkspace: () => void;
}

export function SharedView({ shareId, onOpenWorkspace }: SharedViewProps) {
  const [item, setItem] = useState<SharedItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  const [slideIdx, setSlideIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const [playTime, setPlayTime] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let active = true;
    async function loadShared() {
      setLoading(true);
      setNotFound(false);
      try {
        const snap = await getDoc(doc(db, 'sharedItems', shareId));
        if (!active) return;
        if (!snap.exists()) {
          setNotFound(true);
          setItem(null);
        } else {
          setItem(snap.data() as SharedItem);
        }
      } catch {
        if (active) setNotFound(true);
      } finally {
        if (active) setLoading(false);
      }
    }
    loadShared();
    return () => {
      active = false;
    };
  }, [shareId]);

  const totalVideoDuration = useMemo(() => {
    if (!item || item.itemType !== 'video' || !item.storyboard?.scenes?.length) return 4;
    return Math.max(
      1,
      item.storyboard.scenes.reduce((acc, s) => acc + Math.max(0.5, s.durationSec || 3), 0),
    );
  }, [item]);

  useEffect(() => {
    if (!item || item.itemType !== 'video' || !isPlaying) return;
    let rafId = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      setPlayTime((prev) => {
        const next = prev + dt;
        return next >= totalVideoDuration ? 0 : Number(next.toFixed(2));
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [item, isPlaying, totalVideoDuration]);

  useEffect(() => {
    if (!item || item.itemType !== 'video') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height } = getCanvasDimensions(item.aspectRatio || '16:9');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    drawStoryboardAtTime(ctx, width, height, item.storyboard, playTime, []);
  }, [item, playTime]);

  useEffect(() => {
    if (!item || item.itemType !== 'slide') return;
    const total = item.slides?.length || 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === ' ') {
        setSlideIdx((i) => Math.min(Math.max(0, total - 1), i + 1));
      } else if (e.key === 'ArrowLeft') {
        setSlideIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [item]);

  const renderSharedSlide = (slide: SlideItem) => {
    const lines = (slide.body || '').split('\n').filter(Boolean);
    return (
      <div className="w-full max-w-4xl mx-auto aspect-video bg-white border border-neutral-200 rounded-2xl overflow-hidden shadow-sm flex flex-col justify-between">
        {slide.layout === 'cover' ? (
          <div className="flex-1 grid grid-cols-12 h-full">
            <div className="col-span-8 p-10 lg:p-14 flex flex-col justify-center space-y-4">
              <div
                className="w-10 h-1 rounded-full"
                style={{ backgroundColor: slide.accentColor || '#111111' }}
              />
              <h2 className="text-3xl font-bold text-black leading-tight text-balance">
                {slide.title}
              </h2>
              <p className="text-base text-neutral-600">{slide.subtitle}</p>
              <p className="text-sm text-neutral-500 pt-2">{slide.body}</p>
            </div>
            <div className="col-span-4 bg-neutral-900" />
          </div>
        ) : slide.layout === 'metrics' ? (
          <div className="flex-1 p-10 lg:p-12 flex flex-col justify-between">
            <div>
              <h2 className="text-2xl lg:text-3xl font-bold text-black">{slide.title}</h2>
              <p className="text-sm text-neutral-500 mt-1">{slide.subtitle}</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 my-auto">
              {lines.slice(0, 3).map((line, i) => {
                const [metric, label] = line.includes(':') ? line.split(':') : [line, 'Metric'];
                return (
                  <div key={i} className="p-5 bg-neutral-50 border border-neutral-200 rounded-xl">
                    <div className="text-2xl lg:text-3xl font-bold tabular-nums text-black">
                      {metric.trim()}
                    </div>
                    <div className="text-xs text-neutral-600 mt-1">{(label || '').trim()}</div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="flex-1 p-10 lg:p-12 flex flex-col justify-between">
            <div className="border-b border-neutral-200 pb-4">
              <h2 className="text-2xl lg:text-3xl font-bold text-black">{slide.title}</h2>
              <p className="text-sm text-neutral-500 mt-1">{slide.subtitle}</p>
            </div>
            <ul className="my-auto space-y-3">
              {lines.map((line, i) => (
                <li key={i} className="flex items-start gap-3 text-base text-neutral-800">
                  <span
                    className="w-2 h-2 rounded-full mt-2 shrink-0"
                    style={{ backgroundColor: slide.accentColor || '#111111' }}
                  />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-neutral-50 text-black flex flex-col">
      <header className="h-14 bg-white border-b border-neutral-200 px-5 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-sm font-bold tracking-tight font-display whitespace-nowrap">
            Huglies AI Workspace
          </span>
          {item && (
            <span className="text-xs text-neutral-500 truncate hidden sm:inline">
              · Shared by {item.authorName}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenWorkspace}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-black hover:bg-neutral-800 rounded-lg cursor-pointer whitespace-nowrap"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Open Workspace
        </button>
      </header>

      <main className="flex-1 overflow-y-auto p-6 lg:p-10">
        {loading ? (
          <div className="h-64 flex flex-col items-center justify-center gap-2 text-xs text-neutral-500">
            <Loader2 className="w-5 h-5 animate-spin text-black" />
            Loading shared snapshot...
          </div>
        ) : notFound || !item ? (
          <div className="max-w-md mx-auto bg-white border border-neutral-200 rounded-2xl p-8 text-center space-y-3 mt-12">
            <h1 className="text-base font-semibold text-black font-display">
              Shared Link Unavailable
            </h1>
            <p className="text-xs text-neutral-600 leading-relaxed">
              This shared snapshot may have been disabled or removed by its owner.
            </p>
            <button
              type="button"
              onClick={onOpenWorkspace}
              className="px-4 py-2 text-xs font-semibold text-white bg-black hover:bg-neutral-800 rounded-lg cursor-pointer"
            >
              Go to Huglies AI Workspace
            </button>
          </div>
        ) : item.itemType === 'doc' ? (
          <article className="max-w-3xl mx-auto bg-white border border-neutral-200 rounded-2xl p-8 lg:p-12 space-y-6">
            <div className="inline-flex items-center gap-1.5 text-xs text-neutral-500">
              <FileText className="w-3.5 h-3.5" />
              Read-only Document · {item.authorName}
            </div>
            <MarkdownPreview title={item.title} content={item.docText} />
          </article>
        ) : item.itemType === 'slide' ? (
          <div className="max-w-4xl mx-auto space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs text-neutral-500">
                  <Layers className="w-3.5 h-3.5" />
                  Read-only Presentation · {item.authorName}
                </div>
                <h1 className="text-xl font-bold text-black font-display">{item.title}</h1>
              </div>

              <div className="flex items-center gap-2 font-mono tabular-nums text-xs">
                <button
                  type="button"
                  disabled={slideIdx === 0}
                  onClick={() => setSlideIdx((i) => Math.max(0, i - 1))}
                  className="p-2 bg-white border border-neutral-200 hover:border-black rounded-lg disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="px-2">
                  {slideIdx + 1} / {Math.max(1, item.slides.length)}
                </span>
                <button
                  type="button"
                  disabled={slideIdx >= item.slides.length - 1}
                  onClick={() => setSlideIdx((i) => Math.min(item.slides.length - 1, i + 1))}
                  className="p-2 bg-white border border-neutral-200 hover:border-black rounded-lg disabled:opacity-40 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {item.slides[slideIdx] ? renderSharedSlide(item.slides[slideIdx]) : null}

            {item.slides[slideIdx]?.notes && (
              <div className="bg-white border border-neutral-200 rounded-xl p-4 text-xs text-neutral-600">
                <span className="font-semibold text-black">Speaker notes: </span>
                {item.slides[slideIdx].notes}
              </div>
            )}
          </div>
        ) : (
          <div className="max-w-4xl mx-auto space-y-5">
            <div>
              <div className="inline-flex items-center gap-1.5 text-xs text-neutral-500">
                <Film className="w-3.5 h-3.5" />
                Shared Motion Storyboard · {item.authorName}
              </div>
              <h1 className="text-xl font-bold text-black font-display">{item.title}</h1>
            </div>

            <div className="bg-neutral-950 border border-neutral-800 rounded-2xl p-4 flex flex-col items-center gap-4">
              <canvas
                ref={canvasRef}
                className="max-h-[460px] max-w-full rounded-lg border border-neutral-800 object-contain"
              />
              <div className="w-full max-w-lg flex items-center gap-3 text-xs text-neutral-300 font-mono tabular-nums">
                <button
                  type="button"
                  onClick={() => setIsPlaying((p) => !p)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-sans font-semibold text-black bg-white hover:bg-neutral-200 rounded-lg cursor-pointer shrink-0"
                >
                  {isPlaying ? (
                    <>
                      <Pause className="w-3.5 h-3.5" />
                      Pause
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      Play
                    </>
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={totalVideoDuration}
                  step={0.1}
                  value={Math.min(playTime, totalVideoDuration)}
                  onChange={(e) => {
                    setIsPlaying(false);
                    setPlayTime(Number(e.target.value));
                  }}
                  className="flex-1 accent-white cursor-pointer"
                />
                <span>
                  {playTime.toFixed(1)}s / {totalVideoDuration.toFixed(1)}s
                </span>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
