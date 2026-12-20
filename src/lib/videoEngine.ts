import type {
  VideoAspectRatio,
  VideoFilterPreset,
  VideoMotionPreset,
  VideoScene,
  VideoStoryboard,
} from '../types/workspace';

export interface UploadedPicture {
  id: string;
  name: string;
  previewUrl: string;
  aiMimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  aiBase64: string;
  element: HTMLImageElement;
}

export interface RenderProgress {
  percent: number;
  elapsedSec: number;
  totalSec: number;
  phase: string;
}

export interface RenderResult {
  blob: Blob;
  mimeType: 'video/mp4' | 'video/webm';
  durationSec: number;
  posterDataUrl: string;
}

export function getCanvasDimensions(aspectRatio: VideoAspectRatio): { width: number; height: number } {
  return aspectRatio === '9:16'
    ? { width: 720, height: 1280 }
    : { width: 1280, height: 720 };
}

export function pickBestRecorderMimeType(hasAudio = false): {
  mimeType: 'video/mp4' | 'video/webm';
  recorderMime: string;
} {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: 'video/webm', recorderMime: 'video/webm' };
  }
  const candidates: Array<{ mimeType: 'video/mp4' | 'video/webm'; codec: string }> = hasAudio
    ? [
        { mimeType: 'video/mp4', codec: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2' },
        { mimeType: 'video/mp4', codec: 'video/mp4' },
        { mimeType: 'video/webm', codec: 'video/webm;codecs=vp9,opus' },
        { mimeType: 'video/webm', codec: 'video/webm;codecs=vp8,opus' },
        { mimeType: 'video/webm', codec: 'video/webm' },
      ]
    : [
        { mimeType: 'video/mp4', codec: 'video/mp4;codecs=avc1.42E01E' },
        { mimeType: 'video/mp4', codec: 'video/mp4' },
        { mimeType: 'video/webm', codec: 'video/webm;codecs=vp9' },
        { mimeType: 'video/webm', codec: 'video/webm;codecs=vp8' },
        { mimeType: 'video/webm', codec: 'video/webm' },
      ];
  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c.codec)) {
        return { mimeType: c.mimeType, recorderMime: c.codec };
      }
    } catch {
      // Ignore unsupported probe
    }
  }
  return { mimeType: 'video/webm', recorderMime: '' };
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image file.'));
    img.src = src;
  });
}

export async function prepareUploadedPicture(file: File): Promise<UploadedPicture> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const maxDim = 768;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const w = Math.max(64, Math.round((img.naturalWidth || 768) * scale));
    const h = Math.max(64, Math.round((img.naturalHeight || 768) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    ctx.drawImage(img, 0, 0, w, h);

    const previewUrl = canvas.toDataURL('image/jpeg', 0.86);
    const aiBase64 = previewUrl.split(',')[1] || '';
    return {
      id: `pic_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: file.name,
      previewUrl,
      aiMimeType: 'image/jpeg',
      aiBase64,
      element: img,
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

export function resolveCanvasFilter(filter: VideoFilterPreset): string {
  switch (filter) {
    case 'cinema':
      return 'contrast(1.16) saturate(1.12) brightness(0.96)';
    case 'monochrome':
      return 'grayscale(1) contrast(1.2)';
    case 'warm':
      return 'sepia(0.24) saturate(1.22) brightness(1.03)';
    case 'cool':
      return 'hue-rotate(12deg) saturate(1.08) contrast(1.06)';
    case 'clean':
    default:
      return 'none';
  }
}

function easeOutCubic(x: number): number {
  return 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 3);
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  align: CanvasTextAlign = 'center',
): number {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return y;
  const lines: string[] = [];
  let currentLine = words[0];

  for (let i = 1; i < words.length; i++) {
    const testLine = `${currentLine} ${words[i]}`;
    if (ctx.measureText(testLine).width <= maxWidth) {
      currentLine = testLine;
    } else {
      lines.push(currentLine);
      currentLine = words[i];
    }
  }
  lines.push(currentLine);

  ctx.textAlign = align;
  let cursorY = y;
  for (const line of lines) {
    ctx.fillText(line, x, cursorY);
    cursorY += lineHeight;
  }
  return cursorY;
}

function computeMotionTransform(
  motion: VideoMotionPreset,
  progress: number,
): { scale: number; tx: number; ty: number } {
  const p = Math.max(0, Math.min(1, progress));
  switch (motion) {
    case 'zoom_in':
      return { scale: 1.0 + p * 0.16, tx: 0, ty: 0 };
    case 'zoom_out':
      return { scale: 1.16 - p * 0.16, tx: 0, ty: 0 };
    case 'pan_left':
      return { scale: 1.14, tx: (0.5 - p) * 0.09, ty: 0 };
    case 'pan_right':
      return { scale: 1.14, tx: (p - 0.5) * 0.09, ty: 0 };
    case 'ken_burns':
      return { scale: 1.04 + p * 0.14, tx: (p - 0.5) * 0.06, ty: (0.5 - p) * 0.04 };
    case 'static':
    default:
      return { scale: 1.0, tx: 0, ty: 0 };
  }
}

function drawProceduralBackdrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: VideoScene,
  progress: number,
) {
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, scene.bgPrimary || '#0f172a');
  grad.addColorStop(1, scene.bgSecondary || '#1e293b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  if (scene.bgStyle === 'grid') {
    ctx.strokeStyle = scene.accentColor || '#ffffff';
    ctx.globalAlpha = 0.09;
    ctx.lineWidth = 1;
    const step = 64;
    const offset = (progress * 40) % step;
    for (let x = -step + offset; x < w + step; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = -step + offset; y < h + step; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
  } else if (scene.bgStyle === 'waves') {
    ctx.strokeStyle = scene.accentColor || '#ffffff';
    ctx.lineWidth = 2.5;
    for (let band = 0; band < 4; band++) {
      ctx.globalAlpha = 0.09 + band * 0.03;
      ctx.beginPath();
      const baseY = h * (0.58 + band * 0.08);
      for (let x = 0; x <= w; x += 24) {
        const y = baseY + Math.sin(x * 0.008 + progress * Math.PI * 2 + band * 0.9) * 28;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  } else if (scene.bgStyle === 'particles') {
    ctx.fillStyle = scene.accentColor || '#ffffff';
    for (let i = 0; i < 24; i++) {
      const seedX = ((i * 197) % 100) / 100;
      const seedY = ((i * 313) % 100) / 100;
      const px = ((seedX + progress * (0.06 + (i % 3) * 0.03)) % 1) * w;
      const py = ((seedY - progress * (0.05 + (i % 4) * 0.02) + 1) % 1) * h;
      const r = 3 + (i % 5) * 2.5;
      ctx.globalAlpha = 0.08 + (i % 3) * 0.05;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (scene.bgStyle === 'editorial') {
    ctx.fillStyle = scene.accentColor || '#ffffff';
    ctx.globalAlpha = 0.14;
    const barW = Math.round(w * 0.08);
    ctx.fillRect(0, 0, barW, h);
    ctx.globalAlpha = 0.25;
    ctx.fillRect(w * 0.12, h * 0.16, w * 0.14 * easeOutCubic(Math.min(1, progress * 2.5)), 4);
  } else {
    const cx = w * (0.25 + progress * 0.5);
    const cy = h * (0.3 + Math.sin(progress * Math.PI) * 0.25);
    const orb = ctx.createRadialGradient(cx, cy, 10, cx, cy, Math.max(w, h) * 0.55);
    orb.addColorStop(0, scene.accentColor || '#38bdf8');
    orb.addColorStop(1, 'transparent');
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = orb;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.restore();
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  img: HTMLImageElement,
  motion: VideoMotionPreset,
  progress: number,
) {
  const iw = img.naturalWidth || img.width || w;
  const ih = img.naturalHeight || img.height || h;
  const baseScale = Math.max(w / iw, h / ih);
  const { scale, tx, ty } = computeMotionTransform(motion, progress);
  const drawW = iw * baseScale * scale;
  const drawH = ih * baseScale * scale;
  const drawX = (w - drawW) / 2 + tx * w;
  const drawY = (h - drawH) / 2 + ty * h;

  ctx.fillStyle = '#09090b';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, drawX, drawY, drawW, drawH);
}

export function drawSceneContent(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: VideoScene,
  progress: number,
  images: UploadedPicture[],
  overlayTitle: string,
  filter: VideoFilterPreset,
) {
  ctx.save();
  ctx.filter = resolveCanvasFilter(filter);

  const img =
    typeof scene.imageIndex === 'number' && images[scene.imageIndex]
      ? images[scene.imageIndex].element
      : undefined;

  if (img) {
    drawCoverImage(ctx, w, h, img, scene.motion, progress);
  } else {
    drawProceduralBackdrop(ctx, w, h, scene, progress);
  }
  ctx.restore();

  const hasText = Boolean(scene.headline.trim() || scene.subtitle.trim());
  if (hasText) {
    if (img) {
      const scrim = ctx.createLinearGradient(
        0,
        scene.captionPosition === 'top' ? 0 : h * 0.35,
        0,
        scene.captionPosition === 'top' ? h * 0.48 : h,
      );
      if (scene.captionPosition === 'top') {
        scrim.addColorStop(0, 'rgba(0,0,0,0.78)');
        scrim.addColorStop(1, 'rgba(0,0,0,0)');
      } else {
        scrim.addColorStop(0, 'rgba(0,0,0,0)');
        scrim.addColorStop(0.55, 'rgba(0,0,0,0.52)');
        scrim.addColorStop(1, 'rgba(0,0,0,0.84)');
      }
      ctx.fillStyle = scrim;
      ctx.fillRect(0, 0, w, h);
    }

    const enterT = easeOutCubic(Math.min(1, progress / 0.18));
    const exitT = progress > 0.9 ? 1 - (progress - 0.9) / 0.1 : 1;
    const textAlpha = Math.max(0, Math.min(1, enterT * exitT));
    const yShift = (1 - enterT) * 26;

    ctx.save();
    ctx.globalAlpha = textAlpha;
    ctx.fillStyle = img ? '#ffffff' : scene.textColor || '#ffffff';

    const isPortrait = h > w;
    const headlineSize = isPortrait ? 50 : 62;
    const subtitleSize = isPortrait ? 24 : 28;
    const maxTextWidth = Math.round(w * 0.8);
    const centerX = w / 2;

    let baseY = h * 0.44;
    if (scene.captionPosition === 'bottom') {
      baseY = h * (isPortrait ? 0.72 : 0.7);
    } else if (scene.captionPosition === 'top') {
      baseY = h * 0.18;
    }
    baseY += yShift;

    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 18;
    ctx.font = `700 ${headlineSize}px "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif`;
    const afterHeadlineY = scene.headline.trim()
      ? drawWrappedText(ctx, scene.headline, centerX, baseY, maxTextWidth, headlineSize * 1.18, 'center')
      : baseY;

    if (scene.subtitle.trim()) {
      ctx.font = `500 ${subtitleSize}px "DM Sans", -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.globalAlpha = textAlpha * 0.9;
      drawWrappedText(
        ctx,
        scene.subtitle,
        centerX,
        afterHeadlineY + 14,
        maxTextWidth,
        subtitleSize * 1.35,
        'center',
      );
    }
    ctx.restore();
  }

  if (overlayTitle.trim()) {
    ctx.save();
    ctx.font = '600 18px "JetBrains Mono", monospace';
    const label = overlayTitle.trim();
    const metrics = ctx.measureText(label);
    const boxW = Math.min(w - 64, metrics.width + 28);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.62)';
    ctx.fillRect(32, 28, boxW, 36);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 46, 46, boxW - 24);
    ctx.restore();
  }
}

export type WatermarkPosition = 'top-right' | 'bottom-right' | 'bottom-left';

export function drawWatermarkLogo(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  logo: HTMLImageElement | null | undefined,
  position: WatermarkPosition = 'top-right',
) {
  if (!logo) return;
  const lw = logo.naturalWidth || logo.width;
  const lh = logo.naturalHeight || logo.height;
  if (!lw || !lh) return;

  const targetW = Math.round(Math.min(w, h) * 0.14);
  const scale = targetW / Math.max(lw, lh);
  const drawW = Math.round(lw * scale);
  const drawH = Math.round(lh * scale);
  const pad = 28;

  let x = w - drawW - pad;
  let y = pad;
  if (position === 'bottom-right') {
    x = w - drawW - pad;
    y = h - drawH - pad;
  } else if (position === 'bottom-left') {
    x = pad;
    y = h - drawH - pad;
  }

  ctx.save();
  ctx.globalAlpha = 0.85;
  ctx.drawImage(logo, x, y, drawW, drawH);
  ctx.restore();
}

export function drawStoryboardAtTime(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  storyboard: VideoStoryboard,
  timeSec: number,
  images: UploadedPicture[],
  watermarkLogo?: HTMLImageElement | null,
  watermarkPosition: WatermarkPosition = 'top-right',
) {
  const scenes = storyboard.scenes;
  if (!scenes || scenes.length === 0) {
    ctx.fillStyle = '#111111';
    ctx.fillRect(0, 0, w, h);
    drawWatermarkLogo(ctx, w, h, watermarkLogo, watermarkPosition);
    return;
  }

  let acc = 0;
  let activeIdx = scenes.length - 1;
  let localT = 1;
  for (let i = 0; i < scenes.length; i++) {
    const dur = Math.max(0.5, scenes[i].durationSec || 3);
    if (timeSec <= acc + dur || i === scenes.length - 1) {
      activeIdx = i;
      localT = Math.max(0, Math.min(1, (timeSec - acc) / dur));
      break;
    }
    acc += dur;
  }

  const activeScene = scenes[activeIdx];
  const transitionWindow = 0.14;
  if (activeIdx > 0 && localT < transitionWindow && activeScene.transition !== 'none') {
    const prevScene = scenes[activeIdx - 1];
    const blend = easeOutCubic(localT / transitionWindow);

    if (activeScene.transition === 'slide_left') {
      ctx.save();
      ctx.translate(-w * blend, 0);
      drawSceneContent(ctx, w, h, prevScene, 1, images, storyboard.overlayTitle, storyboard.filter);
      ctx.restore();

      ctx.save();
      ctx.translate(w * (1 - blend), 0);
      drawSceneContent(ctx, w, h, activeScene, localT, images, storyboard.overlayTitle, storyboard.filter);
      ctx.restore();
      drawWatermarkLogo(ctx, w, h, watermarkLogo, watermarkPosition);
      return;
    }

    drawSceneContent(ctx, w, h, prevScene, 1, images, storyboard.overlayTitle, storyboard.filter);
    ctx.save();
    ctx.globalAlpha = blend;
    drawSceneContent(ctx, w, h, activeScene, localT, images, storyboard.overlayTitle, storyboard.filter);
    ctx.restore();
    drawWatermarkLogo(ctx, w, h, watermarkLogo, watermarkPosition);
    return;
  }

  drawSceneContent(ctx, w, h, activeScene, localT, images, storyboard.overlayTitle, storyboard.filter);
  drawWatermarkLogo(ctx, w, h, watermarkLogo, watermarkPosition);
}

export async function loadVideoMetadata(src: string): Promise<{ durationSec: number; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.onloadedmetadata = () => {
      resolve({
        durationSec: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 5,
        width: video.videoWidth || 1280,
        height: video.videoHeight || 720,
      });
    };
    video.onerror = () => reject(new Error('Failed to load video metadata.'));
    video.src = src;
  });
}

function drawVideoCover(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  video: HTMLVideoElement,
  filter: VideoFilterPreset,
  overlayTitle: string,
) {
  const vw = video.videoWidth || w;
  const vh = video.videoHeight || h;
  const scale = Math.max(w / vw, h / vh);
  const drawW = vw * scale;
  const drawH = vh * scale;
  const dx = (w - drawW) / 2;
  const dy = (h - drawH) / 2;

  ctx.save();
  ctx.fillStyle = '#09090b';
  ctx.fillRect(0, 0, w, h);
  ctx.filter = resolveCanvasFilter(filter);
  ctx.drawImage(video, dx, dy, drawW, drawH);
  ctx.restore();

  if (overlayTitle.trim()) {
    ctx.save();
    ctx.font = '600 18px "JetBrains Mono", monospace';
    const label = overlayTitle.trim();
    const metrics = ctx.measureText(label);
    const boxW = Math.min(w - 64, metrics.width + 28);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.62)';
    ctx.fillRect(32, 28, boxW, 36);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 46, 46, boxW - 24);
    ctx.restore();
  }
}

export async function renderStoryboardToVideo(opts: {
  aspectRatio: VideoAspectRatio;
  storyboard: VideoStoryboard;
  images: UploadedPicture[];
  sourceVideoBlob?: Blob | null;
  includeSourceVideoFirst?: boolean;
  audioBlob?: Blob | null;
  audioVolume?: number;
  audioFadeSec?: number;
  watermarkLogo?: HTMLImageElement | null;
  watermarkPosition?: WatermarkPosition;
  onProgress?: (progress: RenderProgress) => void;
  signal?: AbortSignal;
}): Promise<RenderResult> {
  const { width, height } = getCanvasDimensions(opts.aspectRatio);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D rendering is not supported in this browser.');

  const canvasStream = canvas.captureStream(30);
  let audioUrl = '';
  let audioEl: HTMLAudioElement | null = null;
  let audioCtx: AudioContext | null = null;
  let gainNode: GainNode | null = null;
  let combinedStream: MediaStream = canvasStream;
  let hasAudioTrack = false;

  if (opts.audioBlob) {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        audioCtx = new AudioCtx();
        if (audioCtx.state === 'suspended') {
          await audioCtx.resume();
        }
        audioUrl = URL.createObjectURL(opts.audioBlob);
        audioEl = document.createElement('audio');
        audioEl.src = audioUrl;
        audioEl.loop = true;
        audioEl.crossOrigin = 'anonymous';
        await new Promise<void>((resolve) => {
          const done = () => resolve();
          audioEl!.addEventListener('loadedmetadata', done, { once: true });
          audioEl!.addEventListener('error', done, { once: true });
          setTimeout(done, 800);
        });
        const sourceNode = audioCtx.createMediaElementSource(audioEl);
        gainNode = audioCtx.createGain();
        gainNode.gain.value = Math.max(0, Math.min(1, opts.audioVolume ?? 0.85));
        const destNode = audioCtx.createMediaStreamDestination();
        sourceNode.connect(gainNode);
        gainNode.connect(destNode);
        const audioTracks = destNode.stream.getAudioTracks();
        if (audioTracks.length > 0) {
          combinedStream = new MediaStream([...canvasStream.getVideoTracks(), ...audioTracks]);
          hasAudioTrack = true;
        }
      }
    } catch {
      // Fallback to silent video stream if Web Audio mixing fails
      combinedStream = canvasStream;
      hasAudioTrack = false;
    }
  }

  const { mimeType, recorderMime } = pickBestRecorderMimeType(hasAudioTrack);
  let recorder: MediaRecorder;
  try {
    recorder = recorderMime
      ? new MediaRecorder(combinedStream, { mimeType: recorderMime, videoBitsPerSecond: 4_500_000 })
      : new MediaRecorder(combinedStream, { videoBitsPerSecond: 4_500_000 });
  } catch {
    recorder = new MediaRecorder(combinedStream);
  }

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const resolvedMime: 'video/mp4' | 'video/webm' =
    recorder.mimeType?.includes('mp4') || mimeType === 'video/mp4' ? 'video/mp4' : 'video/webm';

  const stoppedPromise = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: recorder.mimeType || recorderMime || resolvedMime }));
    };
    recorder.onerror = () => reject(new Error('MediaRecorder encoding failed.'));
  });

  let sourceVideoEl: HTMLVideoElement | null = null;
  let sourceUrl = '';
  let sourceSegmentDuration = 0;

  if (opts.sourceVideoBlob) {
    sourceUrl = URL.createObjectURL(opts.sourceVideoBlob);
    sourceVideoEl = document.createElement('video');
    sourceVideoEl.src = sourceUrl;
    sourceVideoEl.muted = true;
    sourceVideoEl.playsInline = true;
    sourceVideoEl.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      sourceVideoEl!.onloadedmetadata = () => resolve();
      sourceVideoEl!.onerror = () => reject(new Error('Unable to read source video clip.'));
    });

    const rawDur = Number.isFinite(sourceVideoEl.duration) ? sourceVideoEl.duration : 5;
    const trimStart = Math.max(0, Math.min(rawDur - 0.5, opts.storyboard.trimStartSec || 0));
    const trimEnd =
      opts.storyboard.trimEndSec > trimStart
        ? Math.min(rawDur, opts.storyboard.trimEndSec)
        : rawDur;
    const speed = Math.max(0.5, Math.min(2.0, opts.storyboard.speed || 1));
    sourceSegmentDuration = Math.max(0.5, (trimEnd - trimStart) / speed);
    sourceVideoEl.playbackRate = speed;
    sourceVideoEl.currentTime = trimStart;
    await new Promise<void>((resolve) => {
      const done = () => resolve();
      sourceVideoEl!.addEventListener('seeked', done, { once: true });
      setTimeout(done, 250);
    });
  }

  const sceneDuration = opts.includeSourceVideoFirst || !opts.sourceVideoBlob
    ? opts.storyboard.scenes.reduce((acc, s) => acc + Math.max(0.5, s.durationSec || 3), 0)
    : 0;
  const totalDuration = Math.max(1, sourceSegmentDuration + sceneDuration);

  // Capture crisp poster from initial frame or scene
  if (sourceVideoEl) {
    drawVideoCover(ctx, width, height, sourceVideoEl, opts.storyboard.filter, opts.storyboard.overlayTitle);
    drawWatermarkLogo(ctx, width, height, opts.watermarkLogo, opts.watermarkPosition);
  } else {
    drawStoryboardAtTime(
      ctx,
      width,
      height,
      opts.storyboard,
      Math.min(0.6, sceneDuration * 0.2),
      opts.images,
      opts.watermarkLogo,
      opts.watermarkPosition,
    );
  }
  const posterCanvas = document.createElement('canvas');
  posterCanvas.width = opts.aspectRatio === '9:16' ? 270 : 480;
  posterCanvas.height = opts.aspectRatio === '9:16' ? 480 : 270;
  const pCtx = posterCanvas.getContext('2d');
  let posterDataUrl = '';
  if (pCtx) {
    pCtx.drawImage(canvas, 0, 0, posterCanvas.width, posterCanvas.height);
    posterDataUrl = posterCanvas.toDataURL('image/jpeg', 0.78);
  }

  // Schedule smooth audio fade-in / fade-out envelope when requested
  if (audioCtx && gainNode) {
    const targetVol = Math.max(0.05, Math.min(1, opts.audioVolume ?? 0.85));
    const fadeSec = Math.max(0, Math.min(totalDuration * 0.4, opts.audioFadeSec ?? 0));
    const now = audioCtx.currentTime;
    if (fadeSec > 0) {
      gainNode.gain.setValueAtTime(0.001, now);
      gainNode.gain.linearRampToValueAtTime(targetVol, now + fadeSec);
      const fadeOutStart = Math.max(now + fadeSec, now + totalDuration - fadeSec);
      gainNode.gain.setValueAtTime(targetVol, fadeOutStart);
      gainNode.gain.linearRampToValueAtTime(0.001, now + totalDuration);
    } else {
      gainNode.gain.setValueAtTime(targetVol, now);
    }
  }

  recorder.start(250);
  if (audioEl) {
    audioEl.currentTime = 0;
    audioEl.play().catch(() => {});
  }

  try {
    if (sourceVideoEl && sourceSegmentDuration > 0) {
      await sourceVideoEl.play();
      const startMs = performance.now();
      const trimEnd =
        opts.storyboard.trimEndSec > (opts.storyboard.trimStartSec || 0)
          ? Math.min(sourceVideoEl.duration || sourceSegmentDuration, opts.storyboard.trimEndSec)
          : sourceVideoEl.duration || sourceSegmentDuration;

      await new Promise<void>((resolve, reject) => {
        const tick = () => {
          if (opts.signal?.aborted) {
            reject(new Error('Render cancelled.'));
            return;
          }
          const elapsed = (performance.now() - startMs) / 1000;
          drawVideoCover(
            ctx,
            width,
            height,
            sourceVideoEl!,
            opts.storyboard.filter,
            opts.storyboard.overlayTitle,
          );
          drawWatermarkLogo(ctx, width, height, opts.watermarkLogo, opts.watermarkPosition);
          opts.onProgress?.({
            percent: Math.min(99, Math.round((elapsed / totalDuration) * 100)),
            elapsedSec: Number(elapsed.toFixed(1)),
            totalSec: Number(totalDuration.toFixed(1)),
            phase: opts.includeSourceVideoFirst ? 'Capturing source clip...' : 'Applying edits & filters...',
          });

          if (elapsed >= sourceSegmentDuration || sourceVideoEl!.ended || sourceVideoEl!.currentTime >= trimEnd - 0.05) {
            sourceVideoEl!.pause();
            resolve();
            return;
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    }

    if (sceneDuration > 0) {
      const sceneStartMs = performance.now();
      await new Promise<void>((resolve, reject) => {
        const tick = () => {
          if (opts.signal?.aborted) {
            reject(new Error('Render cancelled.'));
            return;
          }
          const sceneElapsed = (performance.now() - sceneStartMs) / 1000;
          const clamped = Math.min(sceneDuration, sceneElapsed);
          drawStoryboardAtTime(
            ctx,
            width,
            height,
            opts.storyboard,
            clamped,
            opts.images,
            opts.watermarkLogo,
            opts.watermarkPosition,
          );
          const totalElapsed = sourceSegmentDuration + clamped;
          opts.onProgress?.({
            percent: Math.min(99, Math.round((totalElapsed / totalDuration) * 100)),
            elapsedSec: Number(totalElapsed.toFixed(1)),
            totalSec: Number(totalDuration.toFixed(1)),
            phase: opts.includeSourceVideoFirst ? 'Appending extension scenes...' : 'Rendering motion frames...',
          });

          if (sceneElapsed >= sceneDuration) {
            resolve();
            return;
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    }
  } finally {
    if (audioEl) {
      audioEl.pause();
    }
    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    combinedStream.getTracks().forEach((t) => t.stop());
    if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    if (audioCtx) {
      audioCtx.close().catch(() => {});
    }
  }

  const blob = await stoppedPromise;
  opts.onProgress?.({
    percent: 100,
    elapsedSec: Number(totalDuration.toFixed(1)),
    totalSec: Number(totalDuration.toFixed(1)),
    phase: 'Finalizing video...',
  });

  return {
    blob,
    mimeType: resolvedMime,
    durationSec: Math.max(3, Math.min(30, Math.round(totalDuration))),
    posterDataUrl,
  };
}

function formatSrtTime(totalSeconds: number): string {
  const msTotal = Math.max(0, Math.round(totalSeconds * 1000));
  const hrs = Math.floor(msTotal / 3_600_000);
  const mins = Math.floor((msTotal % 3_600_000) / 60_000);
  const secs = Math.floor((msTotal % 60_000) / 1000);
  const ms = msTotal % 1000;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function generateSrtFromStoryboard(storyboard: VideoStoryboard): string {
  const blocks: string[] = [];
  let cursor = 0;
  let cueIndex = 1;

  for (const scene of storyboard.scenes || []) {
    const dur = Math.max(0.5, scene.durationSec || 3);
    const lines = [scene.headline.trim(), scene.subtitle.trim()].filter(Boolean);
    if (lines.length > 0) {
      blocks.push(
        `${cueIndex++}\n${formatSrtTime(cursor)} --> ${formatSrtTime(cursor + dur)}\n${lines.join('\n')}`,
      );
    }
    cursor += dur;
  }

  return blocks.join('\n\n') + (blocks.length > 0 ? '\n' : '');
}

