import { evaluateCell, SHEET_COLUMNS, SHEET_ROWS } from './formulas';
import type {
  SlideItem,
  VideoBgStyle,
  VideoMotionPreset,
  VideoScene,
  VideoStoryboard,
  VideoTransitionPreset,
} from '../types/workspace';

const PALETTES: Array<{ bgPrimary: string; bgSecondary: string; accentColor: string }> = [
  { bgPrimary: '#0f172a', bgSecondary: '#1e293b', accentColor: '#38bdf8' },
  { bgPrimary: '#111827', bgSecondary: '#1f2937', accentColor: '#a78bfa' },
  { bgPrimary: '#09090b', bgSecondary: '#27272a', accentColor: '#f59e0b' },
  { bgPrimary: '#141414', bgSecondary: '#262626', accentColor: '#34d399' },
  { bgPrimary: '#171717', bgSecondary: '#2e2e2e', accentColor: '#fb7185' },
];

const MOTIONS: VideoMotionPreset[] = [
  'ken_burns',
  'zoom_in',
  'pan_right',
  'zoom_out',
  'pan_left',
];

const BG_STYLES: VideoBgStyle[] = ['gradient', 'editorial', 'grid', 'waves', 'particles'];

export function convertDocToSlides(title: string, docText: string): SlideItem[] {
  const lines = docText
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const slides: SlideItem[] = [
    {
      id: `slide_${Date.now()}_0`,
      title: title.trim() || 'Document Presentation',
      subtitle: 'Generated from Huglies Docs',
      body: lines.slice(0, 2).join('\n').replace(/^#+\s*/g, '') || 'Executive Overview',
      layout: 'cover',
      notes: '',
      accentColor: '#111111',
    },
  ];

  let currentHeading = '';
  let currentBullets: string[] = [];

  const flushSection = () => {
    if (!currentHeading && currentBullets.length === 0) return;
    slides.push({
      id: `slide_${Date.now()}_${slides.length}`,
      title: (currentHeading || `Section ${slides.length}`).slice(0, 90),
      subtitle: title.trim() || 'Overview',
      body: (currentBullets.length > 0 ? currentBullets : [currentHeading]).slice(0, 6).join('\n'),
      layout: 'bullets',
      notes: '',
      accentColor: '#111111',
    });
    currentHeading = '';
    currentBullets = [];
  };

  for (const line of lines) {
    if (/^#{1,3}\s+/.test(line)) {
      const heading = line.replace(/^#{1,3}\s+/, '').trim();
      if (heading.toLowerCase() === (title || '').trim().toLowerCase() && slides.length === 1 && !currentHeading) {
        continue;
      }
      flushSection();
      currentHeading = heading;
    } else {
      const cleaned = line.replace(/^[-*•>\d.)]+\s*/, '').replace(/\*\*/g, '').trim();
      if (cleaned) {
        currentBullets.push(cleaned);
        if (currentBullets.length >= 5) {
          flushSection();
        }
      }
    }
  }
  flushSection();

  if (slides.length === 1) {
    slides.push({
      id: `slide_${Date.now()}_1`,
      title: 'Key Takeaways',
      subtitle: title.trim() || 'Summary',
      body: docText.trim().slice(0, 400) || 'Add key highlights here',
      layout: 'bullets',
      notes: '',
      accentColor: '#111111',
    });
  }

  return slides.slice(0, 12);
}

export function convertDocToStoryboard(title: string, docText: string): VideoStoryboard {
  const derivedSlides = convertDocToSlides(title, docText);
  return convertSlidesToStoryboard(derivedSlides);
}

export function convertSlidesToStoryboard(slides: SlideItem[]): VideoStoryboard {
  const usable = (slides.length > 0 ? slides : []).slice(0, 6);
  const scenes: VideoScene[] = usable.map((slide, idx) => {
    const palette = PALETTES[idx % PALETTES.length];
    const bodyLines = slide.body
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const subtitle = bodyLines.slice(0, 2).join(' · ') || slide.subtitle || '';
    const transition: VideoTransitionPreset = idx === 0 ? 'none' : idx % 2 === 1 ? 'crossfade' : 'slide_left';

    return {
      id: `scene_${Date.now()}_${idx}`,
      headline: (slide.title || `Scene ${idx + 1}`).slice(0, 90),
      subtitle: subtitle.slice(0, 160),
      captionPosition: idx === 0 ? 'center' : 'bottom',
      durationSec: idx === 0 ? 3.5 : 3,
      motion: MOTIONS[idx % MOTIONS.length],
      transition,
      bgStyle: BG_STYLES[idx % BG_STYLES.length],
      bgPrimary: palette.bgPrimary,
      bgSecondary: palette.bgSecondary,
      accentColor: slide.accentColor && slide.accentColor !== '#111111' ? slide.accentColor : palette.accentColor,
      textColor: '#ffffff',
    };
  });

  if (scenes.length === 0) {
    scenes.push({
      id: `scene_${Date.now()}_0`,
      headline: 'Huglies Motion Storyboard',
      subtitle: 'Add slides or text to build animated scenes',
      captionPosition: 'center',
      durationSec: 4,
      motion: 'ken_burns',
      transition: 'none',
      bgStyle: 'gradient',
      bgPrimary: '#0f172a',
      bgSecondary: '#1e293b',
      accentColor: '#38bdf8',
      textColor: '#ffffff',
    });
  }

  return {
    scenes,
    filter: 'clean',
    speed: 1,
    trimStartSec: 0,
    trimEndSec: 0,
    overlayTitle: usable[0]?.title ? usable[0].title.slice(0, 48) : '',
  };
}

export function convertSheetToSlide(
  sheetTitle: string,
  cells: Record<string, string>,
): SlideItem {
  const rows: string[][] = [];
  for (let r = 1; r <= SHEET_ROWS; r++) {
    const vals = SHEET_COLUMNS.map((col) => evaluateCell(`${col}${r}`, cells).trim());
    if (vals.some((v) => v.length > 0)) {
      rows.push(vals);
    }
  }

  const metricLines: string[] = [];
  for (const row of rows.slice(1)) {
    const label = row[0] || '';
    const numericVal = row.slice(1).find((v) => v && /[\d$%]/.test(v));
    if (label && numericVal) {
      metricLines.push(`${numericVal} : ${label}`);
    }
  }

  if (metricLines.length >= 2) {
    return {
      id: `slide_${Date.now()}`,
      title: `${sheetTitle.trim() || 'Spreadsheet'} Summary`,
      subtitle: 'Key figures exported from Huglies Sheets',
      body: metricLines.slice(0, 3).join('\n'),
      layout: 'metrics',
      notes: 'Exported automatically from spreadsheet metrics.',
      accentColor: '#111111',
    };
  }

  const summaryLines = rows
    .slice(0, 6)
    .map((r) => r.filter(Boolean).join(' · '))
    .filter(Boolean);

  return {
    id: `slide_${Date.now()}`,
    title: `${sheetTitle.trim() || 'Spreadsheet'} Summary`,
    subtitle: 'Data snapshot from Huglies Sheets',
    body: summaryLines.length > 0 ? summaryLines.join('\n') : 'No populated cells found',
    layout: 'bullets',
    notes: 'Exported from Huglies Sheets.',
    accentColor: '#111111',
  };
}
