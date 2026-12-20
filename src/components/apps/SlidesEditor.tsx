import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  MonitorPlay,
  Plus,
  Save,
  Share2,
  Star,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import type { SlideItem, WorkspaceItem } from '../../types/workspace';

interface SlidesEditorProps {
  items: WorkspaceItem[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onCreate: (title?: string) => Promise<void>;
  onSave: (id: string, patch: Partial<WorkspaceItem>) => Promise<void>;
  onConvertToVideo?: (title: string, slides: SlideItem[]) => void;
  onShare?: (item: WorkspaceItem, currentTitle: string, currentSlides: SlideItem[]) => void;
}

export function SlidesEditor({
  items,
  activeId,
  onSelect,
  onCreate,
  onSave,
  onConvertToVideo,
  onShare,
}: SlidesEditorProps) {
  const decks = items.filter((item) => item.type === 'slide');
  const activeDeck = decks.find((d) => d.id === activeId) || decks[0] || null;

  const [title, setTitle] = useState(activeDeck?.title || '');
  const [slides, setSlides] = useState<SlideItem[]>(activeDeck?.slides || []);
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [presenting, setPresenting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [coverImgFailed, setCoverImgFailed] = useState(false);

  useEffect(() => {
    setTitle(activeDeck?.title || '');
    setSlides(activeDeck?.slides || []);
    setActiveSlideIdx(0);
    setDirty(false);
  }, [activeDeck?.id, activeDeck?.title, activeDeck?.slides]);

  useEffect(() => {
    if (!presenting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPresenting(false);
      if (e.key === 'ArrowRight' || e.key === ' ') {
        setActiveSlideIdx((i) => Math.min(slides.length - 1, i + 1));
      }
      if (e.key === 'ArrowLeft') {
        setActiveSlideIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [presenting, slides.length]);

  const activeSlide = slides[activeSlideIdx] || null;

  const updateSlide = (patch: Partial<SlideItem>) => {
    setSlides((prev) =>
      prev.map((s, idx) => (idx === activeSlideIdx ? { ...s, ...patch } : s)),
    );
    setDirty(true);
  };

  const addSlide = () => {
    const nextSlide: SlideItem = {
      id: `slide-${Date.now()}`,
      title: `Slide ${slides.length + 1}`,
      subtitle: 'Key takeaway or section subtitle',
      body: 'First point\nSecond point\nThird point',
      layout: 'bullets',
      notes: '',
      accentColor: '#111111',
    };
    const next = [...slides, nextSlide];
    setSlides(next);
    setActiveSlideIdx(next.length - 1);
    setDirty(true);
  };

  const deleteSlide = (idx: number) => {
    if (slides.length <= 1) return;
    const next = slides.filter((_, i) => i !== idx);
    setSlides(next);
    setActiveSlideIdx(Math.max(0, Math.min(idx, next.length - 1)));
    setDirty(true);
  };

  const handleSave = async () => {
    if (!activeDeck) return;
    setSaving(true);
    try {
      await onSave(activeDeck.id, {
        title: title.trim() || 'Untitled Presentation',
        slides,
      });
      setDirty(false);
    } finally {
      setSaving(false);
    }
  };

  const renderSlideCanvas = (slide: SlideItem, isFullscreen = false) => {
    const lines = slide.body.split('\n').filter(Boolean);
    return (
      <div
        className={`w-full aspect-video bg-white border border-neutral-200 rounded-xl overflow-hidden flex flex-col justify-between ${
          isFullscreen ? 'max-w-5xl border-neutral-700' : ''
        }`}
      >
        {slide.layout === 'cover' ? (
          <div className="flex-1 grid grid-cols-12 h-full">
            <div className="col-span-7 p-8 lg:p-12 flex flex-col justify-center space-y-4">
              <div
                className="w-10 h-1 rounded-full"
                style={{ backgroundColor: slide.accentColor || '#111111' }}
              />
              <h2 className="text-2xl lg:text-4xl font-bold text-black leading-tight text-balance">
                {slide.title}
              </h2>
              <p className="text-sm lg:text-base text-neutral-600">{slide.subtitle}</p>
              <p className="text-xs lg:text-sm text-neutral-500 pt-2">{slide.body}</p>
            </div>
            <div className="col-span-5 bg-neutral-100 relative overflow-hidden">
              {!coverImgFailed ? (
                <img
                  src="/src/assets/images/slide_cover_abstract_1797602468978.jpg"
                  alt="Presentation cover artwork"
                  referrerPolicy="no-referrer"
                  onError={() => setCoverImgFailed(true)}
                  className="w-full h-full object-cover grayscale contrast-125"
                />
              ) : (
                <div className="w-full h-full bg-neutral-900" />
              )}
            </div>
          </div>
        ) : slide.layout === 'metrics' ? (
          <div className="flex-1 p-8 lg:p-12 flex flex-col justify-between">
            <div>
              <h2 className="text-2xl lg:text-3xl font-bold text-black">{slide.title}</h2>
              <p className="text-sm text-neutral-500 mt-1">{slide.subtitle}</p>
            </div>
            <div className="grid grid-cols-3 gap-4 my-auto">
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
          <div className="flex-1 p-8 lg:p-12 flex flex-col justify-between">
            <div className="border-b border-neutral-200 pb-4">
              <h2 className="text-2xl lg:text-3xl font-bold text-black">{slide.title}</h2>
              <p className="text-sm text-neutral-500 mt-1">{slide.subtitle}</p>
            </div>
            <ul className="my-auto space-y-3">
              {lines.map((line, i) => (
                <li key={i} className="flex items-start gap-3 text-sm lg:text-base text-neutral-800">
                  <span
                    className="w-2 h-2 rounded-full mt-2 shrink-0"
                    style={{ backgroundColor: slide.accentColor || '#111111' }}
                  />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
            <div className="text-[11px] text-neutral-400 flex justify-between">
              <span>{title}</span>
              <span className="tabular-nums">
                {activeSlideIdx + 1} / {slides.length}
              </span>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex h-full bg-neutral-50 text-black">
      <aside className="w-60 shrink-0 bg-white border-r border-neutral-200 flex flex-col">
        <div className="p-3.5 border-b border-neutral-200 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-neutral-800">Presentations</span>
          <button
            type="button"
            onClick={() => onCreate()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-black rounded-md hover:bg-neutral-800 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            New Deck
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {decks.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => onSelect(d.id)}
              className={`w-full text-left px-3 py-2 rounded-lg text-xs transition-colors cursor-pointer ${
                activeDeck?.id === d.id
                  ? 'bg-black text-white font-semibold'
                  : 'text-neutral-700 hover:bg-neutral-100'
              }`}
            >
              <div className="truncate">{d.title}</div>
              <div
                className={`text-[11px] tabular-nums mt-0.5 ${
                  activeDeck?.id === d.id ? 'text-neutral-300' : 'text-neutral-500'
                }`}
              >
                {d.slides?.length || 0} slides
              </div>
            </button>
          ))}
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        {!activeDeck ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <p className="text-sm font-medium text-neutral-800">No presentation selected</p>
            <button
              type="button"
              onClick={() => onCreate('Untitled Presentation')}
              className="px-4 py-2 text-xs font-semibold text-white bg-black rounded-lg hover:bg-neutral-800 cursor-pointer"
            >
              Create First Presentation
            </button>
          </div>
        ) : (
          <>
            <div className="bg-white border-b border-neutral-200 px-5 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <input
                  type="text"
                  value={title}
                  maxLength={180}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    setDirty(true);
                  }}
                  aria-label="Presentation title"
                  className="text-base font-semibold text-black bg-transparent border border-transparent hover:border-neutral-200 focus:border-black focus:outline-none rounded-md px-2 py-1 min-w-0 w-full max-w-md"
                />
                <button
                  type="button"
                  onClick={() => onSave(activeDeck.id, { starred: !activeDeck.starred })}
                  className="p-1.5 rounded-md hover:bg-neutral-100 text-neutral-600 cursor-pointer shrink-0"
                >
                  <Star
                    className={`w-4 h-4 ${
                      activeDeck.starred ? 'fill-black text-black' : ''
                    }`}
                  />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={addSlide}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-neutral-800 bg-neutral-100 rounded-lg hover:bg-neutral-200 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Slide
                </button>
                {onConvertToVideo && (
                  <button
                    type="button"
                    onClick={() => onConvertToVideo(title, slides)}
                    title="Animate these slides in Video Studio"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-neutral-800 bg-neutral-100 rounded-lg hover:bg-neutral-200 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Video className="w-3.5 h-3.5" />
                    To Video
                  </button>
                )}
                {onShare && (
                  <button
                    type="button"
                    onClick={() => onShare(activeDeck, title, slides)}
                    title="Share read-only presentation link"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-neutral-800 bg-neutral-100 rounded-lg hover:bg-neutral-200 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    Share
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPresenting(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-800 bg-neutral-100 rounded-lg hover:bg-neutral-200 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <MonitorPlay className="w-3.5 h-3.5" />
                  Present
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-black rounded-lg hover:bg-neutral-800 disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? 'Saving...' : dirty ? 'Save Deck' : 'Saved'}
                </button>
              </div>
            </div>

            <div className="flex-1 flex min-h-0">
              <div className="w-44 border-r border-neutral-200 bg-white overflow-y-auto p-3 space-y-2.5 shrink-0">
                {slides.map((s, idx) => (
                  <div
                    key={s.id}
                    onClick={() => setActiveSlideIdx(idx)}
                    className={`p-2.5 rounded-lg border text-left cursor-pointer transition-colors group relative ${
                      idx === activeSlideIdx
                        ? 'border-black bg-neutral-100'
                        : 'border-neutral-200 hover:border-neutral-400'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] text-neutral-500 mb-1">
                      <span className="tabular-nums font-medium">{idx + 1}</span>
                      {slides.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteSlide(idx);
                          }}
                          className="opacity-0 group-hover:opacity-100 text-neutral-600 hover:text-black cursor-pointer"
                          title="Delete slide"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                    <div className="text-xs font-semibold text-black truncate">{s.title}</div>
                    <div className="text-[11px] text-neutral-500 truncate">{s.layout}</div>
                  </div>
                ))}
              </div>

              <div className="flex-1 overflow-y-auto p-6 space-y-5">
                {activeSlide && (
                  <>
                    <div className="max-w-4xl mx-auto">{renderSlideCanvas(activeSlide)}</div>

                    <div className="max-w-4xl mx-auto bg-white border border-neutral-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-neutral-700 mb-1">
                          Slide Title
                        </label>
                        <input
                          type="text"
                          value={activeSlide.title}
                          onChange={(e) => updateSlide({ title: e.target.value })}
                          className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg focus:outline-none focus:border-black"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-neutral-700 mb-1">
                            Layout
                          </label>
                          <select
                            value={activeSlide.layout}
                            onChange={(e) =>
                              updateSlide({ layout: e.target.value as SlideItem['layout'] })
                            }
                            className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg bg-white focus:outline-none focus:border-black"
                          >
                            <option value="cover">Cover</option>
                            <option value="bullets">Bullets</option>
                            <option value="split">Split</option>
                            <option value="metrics">Metrics</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-neutral-700 mb-1">
                            Accent Color
                          </label>
                          <input
                            type="color"
                            value={activeSlide.accentColor || '#111111'}
                            onChange={(e) => updateSlide({ accentColor: e.target.value })}
                            className="w-full h-8 rounded-lg border border-neutral-300 cursor-pointer"
                          />
                        </div>
                      </div>
                      <div className="md:col-span-2">
                        <label className="block text-xs font-medium text-neutral-700 mb-1">
                          Subtitle
                        </label>
                        <input
                          type="text"
                          value={activeSlide.subtitle}
                          onChange={(e) => updateSlide({ subtitle: e.target.value })}
                          className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg focus:outline-none focus:border-black"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-neutral-700 mb-1">
                          Slide Content (one line per bullet or metric)
                        </label>
                        <textarea
                          rows={4}
                          value={activeSlide.body}
                          onChange={(e) => updateSlide({ body: e.target.value })}
                          className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg focus:outline-none focus:border-black"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-neutral-700 mb-1">
                          Speaker Notes
                        </label>
                        <textarea
                          rows={4}
                          value={activeSlide.notes}
                          onChange={(e) => updateSlide({ notes: e.target.value })}
                          className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg focus:outline-none focus:border-black"
                        />
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {presenting && activeSlide && (
        <div className="fixed inset-0 z-50 bg-black flex flex-col items-center justify-center p-6">
          <div className="w-full max-w-5xl flex items-center justify-between text-neutral-300 mb-4">
            <span className="text-sm font-medium">{title}</span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setActiveSlideIdx((i) => Math.max(0, i - 1))}
                disabled={activeSlideIdx === 0}
                className="p-2 rounded-lg bg-neutral-900 hover:bg-neutral-800 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs tabular-nums">
                {activeSlideIdx + 1} / {slides.length}
              </span>
              <button
                type="button"
                onClick={() => setActiveSlideIdx((i) => Math.min(slides.length - 1, i + 1))}
                disabled={activeSlideIdx === slides.length - 1}
                className="p-2 rounded-lg bg-neutral-900 hover:bg-neutral-800 disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setPresenting(false)}
                className="p-2 rounded-lg bg-neutral-900 hover:bg-neutral-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          {renderSlideCanvas(activeSlide, true)}
        </div>
      )}
    </div>
  );
}
