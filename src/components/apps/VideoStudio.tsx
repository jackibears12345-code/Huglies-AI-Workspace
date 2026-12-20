import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  ArrowLeft,
  ArrowRight,
  Clapperboard,
  Download,
  FileText,
  Film,
  ImagePlus,
  Loader2,
  Mic,
  Music,
  Pause,
  Play,
  Plus,
  Scissors,
  Search,
  Share2,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Video,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import { authedFetch } from '../../lib/api';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  drawStoryboardAtTime,
  generateSrtFromStoryboard,
  getCanvasDimensions,
  loadImageElement,
  loadVideoMetadata,
  prepareUploadedPicture,
  renderStoryboardToVideo,
  type RenderProgress,
  type UploadedPicture,
  type WatermarkPosition,
} from '../../lib/videoEngine';
import { deleteVideoBlob, loadVideoBlob, saveVideoBlob } from '../../lib/videoStorage';
import type {
  AiTier,
  VideoAspectRatio,
  VideoBgStyle,
  VideoFilterPreset,
  VideoMode,
  VideoMotionPreset,
  VideoProject,
  VideoScene,
  VideoStoryboard,
  VideoTransitionPreset,
} from '../../types/workspace';

export interface InitialVideoStoryboardPayload {
  title: string;
  prompt?: string;
  aspectRatio?: VideoAspectRatio;
  storyboard: VideoStoryboard;
}

interface VideoStudioProps {
  ownerId: string;
  onConsumeCredits: (amount: number, aiTier?: AiTier) => Promise<void>;
  initialPrompt?: string | null;
  initialProject?: VideoProject | null;
  initialStoryboard?: InitialVideoStoryboardPayload | null;
  onShareProject?: (payload: {
    sourceId: string;
    title: string;
    storyboard: VideoStoryboard;
    aspectRatio: VideoAspectRatio;
    durationSec: number;
    posterDataUrl?: string;
  }) => void;
  onClearInitial?: () => void;
}

interface ChoreographResponse {
  title: string;
  summary: string;
  filter: VideoFilterPreset;
  speed: number;
  overlayTitle?: string;
  scenes: VideoScene[];
}

const MODE_OPTIONS: Array<{ id: VideoMode; label: string }> = [
  { id: 'text_to_video', label: 'Text to Video' },
  { id: 'image_to_video', label: 'Picture to Video' },
  { id: 'video_edit', label: 'Edit Video' },
  { id: 'video_extend', label: 'Extend Clip' },
];

const TEXT_PROMPT_PRESETS = [
  'Minimalist product launch reel showcasing an AI workspace with bold stats and crisp dark slides',
  'Energetic 3-scene startup intro highlighting speed, clarity, and global collaboration',
  'Calm editorial quote reel about building thoughtful software with clean typography',
];

const MODE_LABELS: Record<VideoMode, string> = {
  text_to_video: 'Text to Video',
  image_to_video: 'Picture to Video',
  video_edit: 'Edited Clip',
  video_extend: 'Extended Clip',
};

function createDefaultScenesForPictures(pictures: UploadedPicture[], totalDurationSec: number): VideoScene[] {
  if (pictures.length === 0) {
    return [
      {
        id: `scene_${Date.now()}_0`,
        headline: 'Huglies Motion Studio',
        subtitle: 'Create animated scenes from text or pictures',
        captionPosition: 'center',
        durationSec: totalDurationSec,
        motion: 'ken_burns',
        transition: 'crossfade',
        bgStyle: 'gradient',
        bgPrimary: '#0f172a',
        bgSecondary: '#1e293b',
        accentColor: '#38bdf8',
        textColor: '#ffffff',
      },
    ];
  }
  const perScene = Number(Math.max(2, totalDurationSec / pictures.length).toFixed(1));
  const motions: VideoMotionPreset[] = ['ken_burns', 'zoom_in', 'pan_right', 'zoom_out', 'pan_left'];
  return pictures.map((pic, idx) => ({
    id: `scene_${Date.now()}_${idx}`,
    headline: '',
    subtitle: '',
    captionPosition: 'bottom',
    durationSec: perScene,
    motion: motions[idx % motions.length],
    transition: idx === 0 ? 'none' : 'crossfade',
    bgStyle: 'gradient',
    bgPrimary: '#09090b',
    bgSecondary: '#18181b',
    accentColor: '#ffffff',
    textColor: '#ffffff',
    imageIndex: idx,
  }));
}

export function VideoStudio({
  ownerId,
  onConsumeCredits,
  initialPrompt,
  initialProject,
  initialStoryboard,
  onShareProject,
  onClearInitial,
}: VideoStudioProps) {
  const [mode, setMode] = useState<VideoMode>('image_to_video');
  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState('');
  const [aspectRatio, setAspectRatio] = useState<VideoAspectRatio>('16:9');
  const [durationSec, setDurationSec] = useState<number>(8);
  const [useAiDirector, setUseAiDirector] = useState<boolean>(true);

  const [pictures, setPictures] = useState<UploadedPicture[]>([]);
  const [sourceVideoBlob, setSourceVideoBlob] = useState<Blob | null>(null);
  const [sourceVideoName, setSourceVideoName] = useState<string>('');
  const [sourceVideoDuration, setSourceVideoDuration] = useState<number>(8);

  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioName, setAudioName] = useState<string>('');
  const [audioPreviewUrl, setAudioPreviewUrl] = useState<string>('');
  const [audioVolume, setAudioVolume] = useState<number>(0.85);
  const [audioFadeSec, setAudioFadeSec] = useState<number>(0.5);
  const [isRecordingVoice, setIsRecordingVoice] = useState<boolean>(false);
  const [recordingSec, setRecordingSec] = useState<number>(0);

  const [watermarkLogo, setWatermarkLogo] = useState<{
    name: string;
    previewUrl: string;
    element: HTMLImageElement;
  } | null>(null);
  const [watermarkPosition, setWatermarkPosition] = useState<WatermarkPosition>('top-right');

  const [filter, setFilter] = useState<VideoFilterPreset>('clean');
  const [speed, setSpeed] = useState<number>(1);
  const [trimStartSec, setTrimStartSec] = useState<number>(0);
  const [trimEndSec, setTrimEndSec] = useState<number>(0);
  const [overlayTitle, setOverlayTitle] = useState<string>('');

  const [scenes, setScenes] = useState<VideoScene[]>([]);
  const [directorNote, setDirectorNote] = useState<string>('');
  const [previewTime, setPreviewTime] = useState<number>(0.5);
  const [isPreviewPlaying, setIsPreviewPlaying] = useState<boolean>(false);
  const [showSceneEditor, setShowSceneEditor] = useState<boolean>(false);

  const [isRendering, setIsRendering] = useState<boolean>(false);
  const [renderProgress, setRenderProgress] = useState<RenderProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>('');

  const [library, setLibrary] = useState<VideoProject[]>([]);
  const [loadingLibrary, setLoadingLibrary] = useState<boolean>(true);
  const [activeProject, setActiveProject] = useState<VideoProject | null>(null);
  const [activeVideoUrl, setActiveVideoUrl] = useState<string>('');
  const [activeBlob, setActiveBlob] = useState<Blob | null>(null);

  const [librarySearch, setLibrarySearch] = useState<string>('');
  const [libraryFilter, setLibraryFilter] = useState<'all' | VideoMode>('all');

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const voiceRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceStreamRef = useRef<MediaStream | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const picInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  // Load saved video projects from Firestore on mount
  useEffect(() => {
    let active = true;
    async function loadLibrary() {
      setLoadingLibrary(true);
      try {
        const q = query(
          collection(db, 'videoProjects'),
          where('ownerId', '==', ownerId),
          limit(50),
        );
        const snap = await getDocs(q);
        if (!active) return;
        const rows = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<VideoProject, 'id'>),
        }));
        rows.sort((a, b) => {
          const ta = a.updatedAt?.toMillis?.() ?? a.createdAt?.toMillis?.() ?? 0;
          const tb = b.updatedAt?.toMillis?.() ?? b.createdAt?.toMillis?.() ?? 0;
          return tb - ta;
        });
        setLibrary(rows);
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'videoProjects');
      } finally {
        if (active) setLoadingLibrary(false);
      }
    }
    loadLibrary();
    return () => {
      active = false;
    };
  }, [ownerId]);

  // Clean up object URL when activeVideoUrl or audioPreviewUrl changes
  useEffect(() => {
    return () => {
      if (activeVideoUrl) URL.revokeObjectURL(activeVideoUrl);
    };
  }, [activeVideoUrl]);

  useEffect(() => {
    return () => {
      if (audioPreviewUrl) URL.revokeObjectURL(audioPreviewUrl);
    };
  }, [audioPreviewUrl]);

  useEffect(() => {
    return () => {
      if (watermarkLogo?.previewUrl) URL.revokeObjectURL(watermarkLogo.previewUrl);
    };
  }, [watermarkLogo]);

  useEffect(() => {
    return () => {
      voiceStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  useEffect(() => {
    if (!isRecordingVoice) {
      setRecordingSec(0);
      return;
    }
    const timer = window.setInterval(() => {
      setRecordingSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isRecordingVoice]);

  const currentStoryboard: VideoStoryboard = useMemo(
    () => ({
      scenes:
        scenes.length > 0
          ? scenes
          : mode === 'image_to_video' && pictures.length > 0
          ? createDefaultScenesForPictures(pictures, durationSec)
          : [
              {
                id: 'preview_default',
                headline: title.trim() || 'Huglies Video Studio',
                subtitle: prompt.trim() || 'Describe your video or upload pictures to begin',
                captionPosition: 'center',
                durationSec,
                motion: 'ken_burns',
                transition: 'none',
                bgStyle: 'gradient',
                bgPrimary: '#0f172a',
                bgSecondary: '#1e293b',
                accentColor: '#38bdf8',
                textColor: '#ffffff',
                ...(pictures.length > 0 ? { imageIndex: 0 } : {}),
              },
            ],
      filter,
      speed,
      trimStartSec,
      trimEndSec,
      overlayTitle,
    }),
    [scenes, mode, pictures, durationSec, title, prompt, filter, speed, trimStartSec, trimEndSec, overlayTitle],
  );

  const totalPreviewDuration = useMemo(
    () =>
      Math.max(
        1,
        currentStoryboard.scenes.reduce((acc, s) => acc + Math.max(0.5, s.durationSec || 3), 0),
      ),
    [currentStoryboard.scenes],
  );

  // Live Play/Pause animation loop for pre-render canvas preview
  useEffect(() => {
    if (!isPreviewPlaying || activeVideoUrl || isRendering) {
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
      }
      return;
    }
    if (previewAudioRef.current && audioPreviewUrl) {
      previewAudioRef.current.volume = audioVolume;
      previewAudioRef.current.play().catch(() => {});
    }

    let rafId = 0;
    let lastTs = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      setPreviewTime((prev) => {
        const next = prev + dt;
        return next >= totalPreviewDuration ? 0 : Number(next.toFixed(2));
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
      }
    };
  }, [isPreviewPlaying, activeVideoUrl, isRendering, totalPreviewDuration, audioPreviewUrl, audioVolume]);

  // Draw live preview frame on canvas when not playing a rendered video
  useEffect(() => {
    if (activeVideoUrl || isRendering) return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const { width, height } = getCanvasDimensions(aspectRatio);
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    drawStoryboardAtTime(
      ctx,
      width,
      height,
      currentStoryboard,
      Math.min(previewTime, totalPreviewDuration),
      pictures,
      watermarkLogo?.element,
      watermarkPosition,
    );
  }, [
    activeVideoUrl,
    isRendering,
    aspectRatio,
    currentStoryboard,
    previewTime,
    totalPreviewDuration,
    pictures,
    watermarkLogo,
    watermarkPosition,
  ]);

  const handleUploadPictures = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErrorMsg('');
    const allowed = Array.from(files).filter((f) =>
      ['image/png', 'image/jpeg', 'image/webp'].includes(f.type),
    );
    if (allowed.length === 0) {
      setErrorMsg('Please select PNG, JPEG, or WebP images.');
      return;
    }
    const slotsLeft = Math.max(0, 6 - pictures.length);
    const toProcess = allowed.slice(0, slotsLeft);
    if (toProcess.length === 0) {
      setErrorMsg('Maximum 6 pictures per video project.');
      return;
    }
    try {
      const prepared = await Promise.all(toProcess.map((f) => prepareUploadedPicture(f)));
      const nextPics = [...pictures, ...prepared];
      setPictures(nextPics);
      if (mode !== 'image_to_video') setMode('image_to_video');
      setScenes(createDefaultScenesForPictures(nextPics, durationSec));
      if (activeVideoUrl) setActiveVideoUrl('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load picture.');
    }
  };

  const handleRemovePicture = (idx: number) => {
    const nextPics = pictures.filter((_, i) => i !== idx);
    setPictures(nextPics);
    if (nextPics.length > 0) {
      setScenes(createDefaultScenesForPictures(nextPics, durationSec));
    } else {
      setScenes([]);
    }
  };

  const handleMovePicture = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= pictures.length) return;
    const copy = [...pictures];
    const [moved] = copy.splice(idx, 1);
    copy.splice(target, 0, moved);
    setPictures(copy);
    setScenes(createDefaultScenesForPictures(copy, durationSec));
  };

  const handleUploadSourceVideo = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    if (!file.type.startsWith('video/')) {
      setErrorMsg('Please select a valid MP4 or WebM video file.');
      return;
    }
    setErrorMsg('');
    const url = URL.createObjectURL(file);
    try {
      const meta = await loadVideoMetadata(url);
      setSourceVideoBlob(file);
      setSourceVideoName(file.name);
      const rounded = Math.max(1, Math.round(meta.durationSec));
      setSourceVideoDuration(rounded);
      setTrimStartSec(0);
      setTrimEndSec(rounded);
      if (mode !== 'video_edit' && mode !== 'video_extend') {
        setMode('video_edit');
      }
      if (!title.trim()) {
        setTitle(file.name.replace(/\.[^.]+$/, ''));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to read video file.');
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const handleUploadAudio = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    if (!file.type.startsWith('audio/')) {
      setErrorMsg('Please select an MP3, WAV, M4A, or OGG audio file.');
      return;
    }
    setErrorMsg('');
    setAudioBlob(file);
    setAudioName(file.name);
    setAudioPreviewUrl(URL.createObjectURL(file));
  };

  const handleUploadWatermarkLogo = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'].includes(file.type)) {
      setErrorMsg('Please select a PNG, JPEG, WebP, or SVG logo image.');
      return;
    }
    setErrorMsg('');
    const previewUrl = URL.createObjectURL(file);
    try {
      const element = await loadImageElement(previewUrl);
      setWatermarkLogo({ name: file.name, previewUrl, element });
    } catch {
      URL.revokeObjectURL(previewUrl);
      setErrorMsg('Could not load watermark image.');
    }
  };

  const handleToggleVoiceRecording = async () => {
    if (isRecordingVoice) {
      voiceRecorderRef.current?.stop();
      setIsRecordingVoice(false);
      return;
    }
    setErrorMsg('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('Microphone recording is not supported in this browser.');
      return;
    }
    try {
      const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      voiceStreamRef.current = micStream;
      const chunks: BlobPart[] = [];
      const rec = new MediaRecorder(micStream);
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      rec.onstop = () => {
        micStream.getTracks().forEach((t) => t.stop());
        voiceStreamRef.current = null;
        if (chunks.length > 0) {
          const voiceBlob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
          setAudioBlob(voiceBlob);
          setAudioName(`Voiceover (${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`);
          setAudioPreviewUrl(URL.createObjectURL(voiceBlob));
        }
      };
      voiceRecorderRef.current = rec;
      rec.start();
      setIsRecordingVoice(true);
    } catch {
      setErrorMsg('Microphone permission denied or unavailable.');
    }
  };

  const runAiChoreography = useCallback(
    async (targetMode: VideoMode): Promise<{
      nextTitle: string;
      storyboard: VideoStoryboard;
      summary: string;
    }> => {
      const data = await authedFetch<ChoreographResponse>('/api/video/choreograph', {
        method: 'POST',
        body: JSON.stringify({
          mode: targetMode,
          prompt: prompt.trim(),
          aspectRatio,
          durationSec,
          imageCount: pictures.length,
          images: pictures.map((p) => ({
            mimeType: p.aiMimeType,
            data: p.aiBase64,
          })),
          currentStoryboard: scenes.length > 0 ? currentStoryboard : undefined,
          aiTier: 'lite',
        }),
      });

      await onConsumeCredits(1, 'lite');

      const nextScenes =
        Array.isArray(data.scenes) && data.scenes.length > 0
          ? data.scenes
          : createDefaultScenesForPictures(pictures, durationSec);

      const nextStoryboard: VideoStoryboard = {
        scenes: nextScenes,
        filter: targetMode === 'video_edit' ? data.filter || filter : filter,
        speed: targetMode === 'video_edit' ? data.speed || speed : speed,
        trimStartSec,
        trimEndSec,
        overlayTitle:
          typeof data.overlayTitle === 'string' && data.overlayTitle.trim()
            ? data.overlayTitle.trim()
            : overlayTitle,
      };

      setScenes(nextStoryboard.scenes);
      setFilter(nextStoryboard.filter);
      setSpeed(nextStoryboard.speed);
      if (nextStoryboard.overlayTitle) setOverlayTitle(nextStoryboard.overlayTitle);
      if (data.summary) setDirectorNote(data.summary);

      const resolvedTitle = title.trim() || data.title || 'Motion Video Clip';
      if (!title.trim()) setTitle(resolvedTitle);

      return {
        nextTitle: resolvedTitle,
        storyboard: nextStoryboard,
        summary: data.summary || '',
      };
    },
    [
      prompt,
      aspectRatio,
      durationSec,
      pictures,
      scenes.length,
      currentStoryboard,
      filter,
      speed,
      trimStartSec,
      trimEndSec,
      overlayTitle,
      title,
      onConsumeCredits,
    ],
  );

  const handleChoreographOnly = async () => {
    setErrorMsg('');
    if (mode === 'text_to_video' && !prompt.trim()) {
      setErrorMsg('Enter a prompt describing the video you want to create.');
      return;
    }
    if (mode === 'image_to_video' && pictures.length === 0) {
      setErrorMsg('Upload at least 1 picture first.');
      return;
    }
    if ((mode === 'video_edit' || mode === 'video_extend') && !prompt.trim()) {
      setErrorMsg('Enter an instruction for how to edit or extend the clip.');
      return;
    }
    setIsRendering(true);
    setRenderProgress({
      percent: 15,
      elapsedSec: 0,
      totalSec: durationSec,
      phase: 'Choreographing storyboard with Huglies AI...',
    });
    try {
      await runAiChoreography(mode);
      setActiveVideoUrl('');
      setShowSceneEditor(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to choreograph scenes.');
    } finally {
      setIsRendering(false);
      setRenderProgress(null);
    }
  };

  const handleGenerateAndRender = async () => {
    setErrorMsg('');

    if (mode === 'text_to_video' && !prompt.trim()) {
      setErrorMsg('Describe the video scene you want to generate.');
      return;
    }
    if (mode === 'image_to_video' && pictures.length === 0) {
      setErrorMsg('Upload at least 1 picture for Picture-to-Video.');
      return;
    }
    if ((mode === 'video_edit' || mode === 'video_extend') && !sourceVideoBlob) {
      setErrorMsg('Select a clip from your Video Library or upload a local video first.');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setIsRendering(true);
    setRenderProgress({
      percent: 5,
      elapsedSec: 0,
      totalSec: durationSec,
      phase: 'Preparing studio timeline...',
    });

    try {
      let storyboardToRender: VideoStoryboard = {
        ...currentStoryboard,
        filter,
        speed,
        trimStartSec,
        trimEndSec,
        overlayTitle,
      };
      let projectTitle = title.trim() || `${MODE_LABELS[mode]} ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;

      const shouldCallAi =
        mode === 'text_to_video' ||
        (mode === 'image_to_video' && useAiDirector && (Boolean(prompt.trim()) || scenes.length === 0)) ||
        (mode === 'video_edit' && Boolean(prompt.trim())) ||
        mode === 'video_extend';

      if (shouldCallAi) {
        setRenderProgress({
          percent: 12,
          elapsedSec: 0,
          totalSec: durationSec,
          phase: 'Directing scenes with Huglies AI...',
        });
        const choreo = await runAiChoreography(mode);
        storyboardToRender = choreo.storyboard;
        projectTitle = choreo.nextTitle;
      } else if (mode === 'image_to_video' && storyboardToRender.scenes.length === 0) {
        storyboardToRender = {
          ...storyboardToRender,
          scenes: createDefaultScenesForPictures(pictures, durationSec),
        };
      }

      const result = await renderStoryboardToVideo({
        aspectRatio,
        storyboard: storyboardToRender,
        images: pictures,
        sourceVideoBlob: mode === 'video_edit' || mode === 'video_extend' ? sourceVideoBlob : null,
        includeSourceVideoFirst: mode === 'video_extend',
        audioBlob,
        audioVolume,
        audioFadeSec,
        watermarkLogo: watermarkLogo?.element,
        watermarkPosition,
        signal: controller.signal,
        onProgress: (p) => setRenderProgress(p),
      });

      const id = `vid_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      await saveVideoBlob(id, result.blob);

      // Keep Firestore storyboard strictly compact and JSON-clean
      const cleanStoryboard: VideoStoryboard = {
        scenes: storyboardToRender.scenes.slice(0, 12).map((s) => ({
          id: s.id,
          headline: s.headline.slice(0, 100),
          subtitle: s.subtitle.slice(0, 180),
          captionPosition: s.captionPosition,
          durationSec: s.durationSec,
          motion: s.motion,
          transition: s.transition,
          bgStyle: s.bgStyle,
          bgPrimary: s.bgPrimary,
          bgSecondary: s.bgSecondary,
          accentColor: s.accentColor,
          textColor: s.textColor,
          ...(typeof s.imageIndex === 'number' ? { imageIndex: s.imageIndex } : {}),
        })),
        filter: storyboardToRender.filter,
        speed: storyboardToRender.speed,
        trimStartSec: storyboardToRender.trimStartSec,
        trimEndSec: storyboardToRender.trimEndSec,
        overlayTitle: storyboardToRender.overlayTitle.slice(0, 80),
      };

      const record: Omit<VideoProject, 'id'> = {
        ownerId,
        title: projectTitle.slice(0, 180),
        prompt: prompt.trim().slice(0, 4000),
        mode,
        aspectRatio,
        durationSec: result.durationSec,
        mimeType: result.mimeType,
        storyboard: cleanStoryboard,
        posterDataUrl: result.posterDataUrl.slice(0, 118000),
      };

      await setDoc(doc(db, 'videoProjects', id), {
        ...record,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const savedItem: VideoProject = { id, ...record };
      setLibrary((prev) => [savedItem, ...prev]);
      setActiveProject(savedItem);
      setActiveBlob(result.blob);
      setActiveVideoUrl(URL.createObjectURL(result.blob));
    } catch (err) {
      if (err instanceof Error && err.message === 'Render cancelled.') {
        setErrorMsg('Video rendering was cancelled.');
      } else if (err instanceof Error && err.message.includes('Firebase')) {
        handleFirestoreError(err, OperationType.CREATE, 'videoProjects');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Video generation failed.');
      }
    } finally {
      abortRef.current = null;
      setIsRendering(false);
      setRenderProgress(null);
    }
  };

  const handleOpenLibraryProject = async (project: VideoProject) => {
    setErrorMsg('');
    setActiveProject(project);
    setTitle(project.title);
    setPrompt(project.prompt);
    setAspectRatio(project.aspectRatio);
    setDurationSec(Math.min(15, Math.max(3, project.durationSec)));
    setScenes(project.storyboard?.scenes || []);
    setFilter(project.storyboard?.filter || 'clean');
    setSpeed(project.storyboard?.speed || 1);
    setTrimStartSec(project.storyboard?.trimStartSec || 0);
    setTrimEndSec(project.storyboard?.trimEndSec || 0);
    setOverlayTitle(project.storyboard?.overlayTitle || '');

    const cachedBlob = await loadVideoBlob(project.id);
    if (cachedBlob) {
      setActiveBlob(cachedBlob);
      setActiveVideoUrl(URL.createObjectURL(cachedBlob));
    } else {
      setActiveBlob(null);
    setActiveVideoUrl('');
    setDirectorNote('Storyboard loaded from library. Click Generate Video to render on this device.');
    }
  };

  useEffect(() => {
    if (initialPrompt) {
      setMode('text_to_video');
      setPrompt(initialPrompt);
      setActiveProject(null);
      setActiveVideoUrl('');
      onClearInitial?.();
    }
  }, [initialPrompt, onClearInitial]);

  useEffect(() => {
    if (initialProject) {
      handleOpenLibraryProject(initialProject);
      onClearInitial?.();
    }
  }, [initialProject, onClearInitial]);

  useEffect(() => {
    if (initialStoryboard) {
      setErrorMsg('');
      setActiveProject(null);
      setActiveBlob(null);
      setActiveVideoUrl('');
      setMode('text_to_video');
      setTitle(initialStoryboard.title);
      setPrompt(initialStoryboard.prompt || '');
      if (initialStoryboard.aspectRatio) setAspectRatio(initialStoryboard.aspectRatio);
      const incoming = initialStoryboard.storyboard;
      setScenes(incoming.scenes);
      setFilter(incoming.filter || 'clean');
      setSpeed(incoming.speed || 1);
      setTrimStartSec(incoming.trimStartSec || 0);
      setTrimEndSec(incoming.trimEndSec || 0);
      setOverlayTitle(incoming.overlayTitle || '');
      const totalDur = Math.max(
        3,
        Math.min(15, Math.round(incoming.scenes.reduce((a, s) => a + (s.durationSec || 3), 0))),
      );
      setDurationSec(totalDur);
      setPreviewTime(0.4);
      setIsPreviewPlaying(true);
      setShowSceneEditor(true);
      setDirectorNote('Storyboard preloaded and ready to preview or render.');
      onClearInitial?.();
    }
  }, [initialStoryboard, onClearInitial]);

  const handleStartEditOrExtend = async (project: VideoProject | null, targetMode: 'video_edit' | 'video_extend') => {
    setErrorMsg('');
    let blobToUse = activeBlob;
    let clipTitle = activeProject?.title || title || 'Selected Clip';
    let clipDuration = activeProject?.durationSec || durationSec;

    if (project) {
      const loaded = await loadVideoBlob(project.id);
      if (!loaded) {
        setErrorMsg('Rendered video cache not found on this browser. Re-render the storyboard first.');
        return;
      }
      blobToUse = loaded;
      clipTitle = project.title;
      clipDuration = project.durationSec;
      setActiveProject(project);
      setActiveBlob(loaded);
      setActiveVideoUrl(URL.createObjectURL(loaded));
    }

    if (!blobToUse) {
      setErrorMsg('Generate or upload a video clip first to edit or extend it.');
      return;
    }

    setSourceVideoBlob(blobToUse);
    setSourceVideoName(`${clipTitle}.${activeProject?.mimeType === 'video/mp4' ? 'mp4' : 'webm'}`);
    setSourceVideoDuration(clipDuration);
    setTrimStartSec(0);
    setTrimEndSec(clipDuration);
    setMode(targetMode);
    setTitle(targetMode === 'video_edit' ? `${clipTitle} (Edited)` : `${clipTitle} (Extended)`);
    if (targetMode === 'video_extend') {
      setDurationSec(5);
    }
  };

  const handleDownloadBlob = async (blobToSave?: Blob | null, fileProject?: VideoProject | null) => {
    const targetProject = fileProject || activeProject;
    let blob = blobToSave;
    if (!blob && targetProject) {
      blob = await loadVideoBlob(targetProject.id);
    }
    if (!blob) {
      setErrorMsg('No rendered video file found to download. Click Generate Video first.');
      return;
    }
    const ext = targetProject?.mimeType === 'video/mp4' || blob.type.includes('mp4') ? 'mp4' : 'webm';
    const cleanName = (targetProject?.title || title || 'huglies-video')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'huglies-video';

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${cleanName}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleDownloadSrt = () => {
    const sb = activeProject?.storyboard || currentStoryboard;
    const srtContent = generateSrtFromStoryboard(sb);
    if (!srtContent.trim()) {
      setErrorMsg('Add scene headlines or subtitles first to export an .srt caption file.');
      return;
    }
    const cleanName = (activeProject?.title || title || 'huglies-captions')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'huglies-captions';
    const blob = new Blob([srtContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${cleanName}.srt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleDeleteProject = async (project: VideoProject) => {
    try {
      await deleteDoc(doc(db, 'videoProjects', project.id));
      await deleteVideoBlob(project.id);
      setLibrary((prev) => prev.filter((item) => item.id !== project.id));
      if (activeProject?.id === project.id) {
        setActiveProject(null);
        setActiveBlob(null);
        setActiveVideoUrl('');
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `videoProjects/${project.id}`);
    }
  };

  const updateSceneField = <K extends keyof VideoScene>(index: number, key: K, value: VideoScene[K]) => {
    setScenes((prev) => {
      const base = prev.length > 0 ? [...prev] : [...currentStoryboard.scenes];
      if (!base[index]) return prev;
      base[index] = { ...base[index], [key]: value };
      return base;
    });
  };

  const filteredLibrary = useMemo(() => {
    return library.filter((item) => {
      if (libraryFilter !== 'all' && item.mode !== libraryFilter) return false;
      if (librarySearch.trim()) {
        const q = librarySearch.trim().toLowerCase();
        return (
          item.title.toLowerCase().includes(q) ||
          item.prompt.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [library, libraryFilter, librarySearch]);

  return (
    <div className="h-full w-full flex flex-col lg:flex-row bg-neutral-50 text-black overflow-hidden">
      {/* Left Studio Composer Rail */}
      <aside className="w-full lg:w-[400px] shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-neutral-200 flex flex-col min-h-0 max-h-[52vh] lg:max-h-none">
        <div className="px-4 py-3 border-b border-neutral-200 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <Clapperboard className="w-4 h-4 text-black" />
            <h2 className="text-sm font-semibold tracking-tight font-display">Video Studio</h2>
          </div>
          <span className="text-[11px] text-neutral-500 whitespace-nowrap">Free Motion Engine</span>
        </div>

        {/* Mode Switcher */}
        <div className="p-3 border-b border-neutral-200 shrink-0">
          <div className="grid grid-cols-2 gap-1 p-1 bg-neutral-100 rounded-lg">
            {MODE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setMode(opt.id);
                  setErrorMsg('');
                }}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  mode === opt.id
                    ? 'bg-white text-black shadow-sm'
                    : 'text-neutral-600 hover:text-black'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Scrollable Composer Controls */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Project Title */}
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              Project Title
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Auto-generated if left blank"
              className="w-full px-3 py-2 text-xs bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-black"
            />
          </div>

          {/* Picture-to-Video Uploader */}
          {mode === 'image_to_video' && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-neutral-700">
                  Pictures ({pictures.length}/6)
                </span>
                <button
                  type="button"
                  onClick={() => picInputRef.current?.click()}
                  className="inline-flex items-center gap-1 text-xs font-medium text-black hover:underline cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Pictures
                </button>
              </div>
              <input
                ref={picInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                className="hidden"
                onChange={(e) => {
                  handleUploadPictures(e.target.files);
                  e.target.value = '';
                }}
              />

              {pictures.length === 0 ? (
                <button
                  type="button"
                  onClick={() => picInputRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleUploadPictures(e.dataTransfer.files);
                  }}
                  className="w-full border border-dashed border-neutral-300 rounded-xl p-5 flex flex-col items-center justify-center gap-2 text-center hover:border-black hover:bg-neutral-50 transition-colors cursor-pointer"
                >
                  <ImagePlus className="w-6 h-6 text-neutral-500" />
                  <span className="text-xs font-medium text-black">
                    Drop 1 to 6 pictures or click to browse
                  </span>
                  <span className="text-[11px] text-neutral-500">
                    PNG, JPEG, or WebP animated with Ken Burns motion
                  </span>
                </button>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {pictures.map((pic, idx) => (
                    <div
                      key={pic.id}
                      className="relative group border border-neutral-200 rounded-lg overflow-hidden bg-neutral-100 aspect-video"
                    >
                      <img
                        src={pic.previewUrl}
                        alt={pic.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-1.5 py-1 flex items-center justify-between opacity-0 group-hover:opacity-100 transition-opacity">
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => handleMovePicture(idx, -1)}
                            title="Move earlier"
                            className="p-0.5 text-white disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowLeft className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === pictures.length - 1}
                            onClick={() => handleMovePicture(idx, 1)}
                            title="Move later"
                            className="p-0.5 text-white disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowRight className="w-3 h-3" />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemovePicture(idx)}
                          title="Remove picture"
                          className="p-0.5 text-white hover:text-red-300 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <label className="flex items-center justify-between pt-1 cursor-pointer">
                <span className="text-xs text-neutral-700">AI Motion & Caption Director (1 cr)</span>
                <input
                  type="checkbox"
                  checked={useAiDirector}
                  onChange={(e) => setUseAiDirector(e.target.checked)}
                  className="rounded border-neutral-300 accent-black"
                />
              </label>
            </div>
          )}

          {/* Source Video Picker for Edit / Extend */}
          {(mode === 'video_edit' || mode === 'video_extend') && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-neutral-700">Source Video Clip</span>
                <button
                  type="button"
                  onClick={() => videoInputRef.current?.click()}
                  className="inline-flex items-center gap-1 text-xs font-medium text-black hover:underline cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload Clip
                </button>
              </div>
              <input
                ref={videoInputRef}
                type="file"
                accept="video/mp4,video/webm"
                className="hidden"
                onChange={(e) => {
                  handleUploadSourceVideo(e.target.files);
                  e.target.value = '';
                }}
              />
              {sourceVideoBlob ? (
                <div className="flex items-center justify-between gap-2 px-3 py-2 bg-neutral-50 border border-neutral-200 rounded-lg">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-black truncate">{sourceVideoName}</p>
                    <p className="text-[11px] text-neutral-500 font-mono tabular-nums">
                      {sourceVideoDuration}s source loaded
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSourceVideoBlob(null);
                      setSourceVideoName('');
                    }}
                    className="p-1 text-neutral-500 hover:text-black cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => videoInputRef.current?.click()}
                  className="w-full border border-dashed border-neutral-300 rounded-xl p-4 flex flex-col items-center justify-center gap-1.5 text-center hover:border-black hover:bg-neutral-50 cursor-pointer"
                >
                  <Film className="w-5 h-5 text-neutral-500" />
                  <span className="text-xs font-medium text-black">
                    Upload an MP4/WebM or pick a saved clip below
                  </span>
                </button>
              )}
            </div>
          )}

          {/* Prompt / Instruction */}
          <div>
            <label className="block text-xs font-medium text-neutral-700 mb-1">
              {mode === 'text_to_video'
                ? 'Video Prompt'
                : mode === 'image_to_video'
                ? 'Motion & Caption Guidance (Optional)'
                : mode === 'video_edit'
                ? 'Edit Instruction (Optional AI Filter/Title)'
                : 'Extension Scene Prompt'}
            </label>
            <textarea
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                mode === 'text_to_video'
                  ? 'Describe the scenes, pacing, mood, and on-screen message...'
                  : mode === 'image_to_video'
                  ? 'e.g., Slow cinematic zoom with warm sunset captions...'
                  : mode === 'video_edit'
                  ? 'e.g., Monochrome film contrast at 1.25x speed with title "Highlights"'
                  : 'e.g., Continue with a clean closing title card and call to action'
              }
              className="w-full px-3 py-2 text-xs bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-black resize-none"
            />
            {mode === 'text_to_video' && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {TEXT_PROMPT_PRESETS.map((preset, i) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setPrompt(preset)}
                    className="text-[11px] px-2 py-1 bg-neutral-100 hover:bg-neutral-200 text-neutral-700 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Preset {i + 1}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Format Controls */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">
                Aspect Ratio
              </label>
              <div className="grid grid-cols-2 gap-1 p-1 bg-neutral-100 rounded-lg">
                {(['16:9', '9:16'] as const).map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    onClick={() => setAspectRatio(ratio)}
                    className={`py-1.5 text-xs font-mono tabular-nums rounded-md cursor-pointer ${
                      aspectRatio === ratio ? 'bg-white text-black shadow-sm font-medium' : 'text-neutral-600'
                    }`}
                  >
                    {ratio}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">
                {mode === 'video_extend' ? 'Extension' : 'Duration'} ({durationSec}s)
              </label>
              <input
                type="range"
                min={3}
                max={mode === 'video_extend' ? 10 : 15}
                step={1}
                value={Math.min(durationSec, mode === 'video_extend' ? 10 : 15)}
                onChange={(e) => setDurationSec(Number(e.target.value))}
                className="w-full accent-black mt-2 cursor-pointer"
              />
            </div>
          </div>

          {/* Visual Filter, Speed, Trim & Overlay Controls */}
          <div className="pt-2 border-t border-neutral-200 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">
                  Color Grade
                </label>
                <select
                  value={filter}
                  onChange={(e) => setFilter(e.target.value as VideoFilterPreset)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-black"
                >
                  <option value="clean">Clean Natural</option>
                  <option value="cinema">Cinema Contrast</option>
                  <option value="monochrome">Monochrome Noir</option>
                  <option value="warm">Warm Golden</option>
                  <option value="cool">Cool Slate</option>
                </select>
              </div>

              {mode === 'video_edit' ? (
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">
                    Speed ({speed}x)
                  </label>
                  <select
                    value={speed}
                    onChange={(e) => setSpeed(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-black"
                  >
                    <option value={0.5}>0.5x Slow</option>
                    <option value={0.75}>0.75x</option>
                    <option value={1}>1.0x Normal</option>
                    <option value={1.25}>1.25x</option>
                    <option value={1.5}>1.5x</option>
                    <option value={2}>2.0x Fast</option>
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">
                    Corner Label
                  </label>
                  <input
                    type="text"
                    value={overlayTitle}
                    onChange={(e) => setOverlayTitle(e.target.value)}
                    placeholder="Optional watermark"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-black"
                  />
                </div>
              )}
            </div>

            {mode === 'video_edit' && (
              <div className="space-y-2">
                <div>
                  <label className="block text-xs font-medium text-neutral-700 mb-1">
                    Title Overlay
                  </label>
                  <input
                    type="text"
                    value={overlayTitle}
                    onChange={(e) => setOverlayTitle(e.target.value)}
                    placeholder="Optional top-left title tag"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-black"
                  />
                </div>
                {sourceVideoBlob && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-neutral-600 mb-1 font-mono tabular-nums">
                        Trim Start ({trimStartSec}s)
                      </label>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0, sourceVideoDuration - 1)}
                        step={0.5}
                        value={trimStartSec}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setTrimStartSec(v);
                          if (trimEndSec <= v) setTrimEndSec(Math.min(sourceVideoDuration, v + 1));
                        }}
                        className="w-full accent-black cursor-pointer"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-neutral-600 mb-1 font-mono tabular-nums">
                        Trim End ({trimEndSec || sourceVideoDuration}s)
                      </label>
                      <input
                        type="range"
                        min={Math.min(sourceVideoDuration, trimStartSec + 1)}
                        max={sourceVideoDuration}
                        step={0.5}
                        value={trimEndSec || sourceVideoDuration}
                        onChange={(e) => setTrimEndSec(Number(e.target.value))}
                        className="w-full accent-black cursor-pointer"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}
            {/* Brand Logo Watermark */}
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-neutral-700">Logo Watermark</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-neutral-800 bg-neutral-100 hover:bg-neutral-200 rounded cursor-pointer whitespace-nowrap"
                  >
                    <ImagePlus className="w-3 h-3" />
                    {watermarkLogo ? 'Change Logo' : 'Upload Logo'}
                  </button>
                  {watermarkLogo && (
                    <button
                      type="button"
                      onClick={() => setWatermarkLogo(null)}
                      title="Remove logo watermark"
                      className="p-1 text-neutral-400 hover:text-black cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <input
                ref={logoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                className="hidden"
                onChange={(e) => {
                  handleUploadWatermarkLogo(e.target.files);
                  e.target.value = '';
                }}
              />
              {watermarkLogo && (
                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-neutral-50 border border-neutral-200 rounded-lg">
                  <div className="flex items-center gap-2 min-w-0">
                    <img
                      src={watermarkLogo.previewUrl}
                      alt="Watermark logo"
                      className="w-6 h-6 object-contain rounded bg-neutral-200/70 shrink-0"
                    />
                    <span className="text-[11px] text-neutral-700 truncate">{watermarkLogo.name}</span>
                  </div>
                  <select
                    value={watermarkPosition}
                    onChange={(e) => setWatermarkPosition(e.target.value as WatermarkPosition)}
                    className="px-2 py-1 text-[11px] bg-white border border-neutral-200 rounded focus:outline-none focus:border-black"
                  >
                    <option value="top-right">Top Right</option>
                    <option value="bottom-right">Bottom Right</option>
                    <option value="bottom-left">Bottom Left</option>
                  </select>
                </div>
              )}
            </div>
          </div>

          {/* Audio & Voiceover Track */}
          <div className="pt-2 border-t border-neutral-200 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-700">
                <Music className="w-3.5 h-3.5 text-neutral-500" />
                Audio & Voiceover
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => audioInputRef.current?.click()}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-neutral-800 bg-neutral-100 hover:bg-neutral-200 rounded cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-3 h-3" />
                  Audio File
                </button>
                <button
                  type="button"
                  onClick={handleToggleVoiceRecording}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded cursor-pointer whitespace-nowrap ${
                    isRecordingVoice
                      ? 'bg-red-600 text-white hover:bg-red-700'
                      : 'bg-neutral-100 text-neutral-800 hover:bg-neutral-200'
                  }`}
                >
                  {isRecordingVoice ? (
                    <>
                      <Square className="w-2.5 h-2.5 fill-current" />
                      Stop ({recordingSec}s)
                    </>
                  ) : (
                    <>
                      <Mic className="w-3 h-3" />
                      Record
                    </>
                  )}
                </button>
              </div>
            </div>
            <input
              ref={audioInputRef}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                handleUploadAudio(e.target.files);
                e.target.value = '';
              }}
            />

            {audioPreviewUrl && (
              <div className="p-2.5 bg-neutral-50 border border-neutral-200 rounded-lg space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-black truncate">{audioName}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setAudioBlob(null);
                      setAudioName('');
                      setAudioPreviewUrl('');
                    }}
                    title="Remove audio track"
                    className="text-neutral-400 hover:text-black cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <audio
                  ref={previewAudioRef}
                  src={audioPreviewUrl}
                  controls
                  className="w-full h-8"
                />
                <div className="flex items-center gap-2 text-[11px] text-neutral-600 font-mono tabular-nums">
                  <Volume2 className="w-3.5 h-3.5 shrink-0" />
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={audioVolume}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setAudioVolume(val);
                      if (previewAudioRef.current) previewAudioRef.current.volume = val;
                    }}
                    className="flex-1 accent-black cursor-pointer"
                  />
                  <span>{Math.round(audioVolume * 100)}%</span>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-neutral-600">
                  <span>Audio Fade In / Out</span>
                  <select
                    value={audioFadeSec}
                    onChange={(e) => setAudioFadeSec(Number(e.target.value))}
                    className="px-2 py-1 text-[11px] font-mono tabular-nums bg-white border border-neutral-200 rounded focus:outline-none focus:border-black"
                  >
                    <option value={0}>None</option>
                    <option value={0.5}>0.5s</option>
                    <option value={1}>1.0s</option>
                    <option value={1.5}>1.5s</option>
                  </select>
                </div>
              </div>
            )}
          </div>

          {/* Collapsible Scene Storyboard Editor */}
          {mode !== 'video_edit' && (
            <div className="pt-2 border-t border-neutral-200">
              <button
                type="button"
                onClick={() => setShowSceneEditor((v) => !v)}
                className="w-full flex items-center justify-between text-xs font-medium text-neutral-800 hover:text-black cursor-pointer"
              >
                <span>Scene Storyboard ({currentStoryboard.scenes.length} scenes)</span>
                <span className="text-[11px] text-neutral-500">
                  {showSceneEditor ? 'Hide' : 'Customize'}
                </span>
              </button>

              {showSceneEditor && (
                <div className="mt-3 space-y-2.5">
                  {currentStoryboard.scenes.map((scene, idx) => (
                    <div
                      key={scene.id}
                      className="p-2.5 bg-neutral-50 border border-neutral-200 rounded-lg space-y-2"
                    >
                      <div className="flex items-center justify-between text-[11px] text-neutral-500 font-mono tabular-nums">
                        <span>Scene {idx + 1}</span>
                        <span>{scene.durationSec}s</span>
                      </div>
                      <input
                        type="text"
                        value={scene.headline}
                        onChange={(e) => updateSceneField(idx, 'headline', e.target.value)}
                        placeholder="Headline overlay"
                        className="w-full px-2 py-1 text-xs bg-white border border-neutral-200 rounded focus:outline-none focus:border-black"
                      />
                      <input
                        type="text"
                        value={scene.subtitle}
                        onChange={(e) => updateSceneField(idx, 'subtitle', e.target.value)}
                        placeholder="Subtitle overlay"
                        className="w-full px-2 py-1 text-xs bg-white border border-neutral-200 rounded focus:outline-none focus:border-black"
                      />
                      <div className="grid grid-cols-3 gap-1.5">
                        <select
                          value={scene.motion}
                          onChange={(e) =>
                            updateSceneField(idx, 'motion', e.target.value as VideoMotionPreset)
                          }
                          className="px-1.5 py-1 text-[11px] bg-white border border-neutral-200 rounded"
                        >
                          <option value="ken_burns">Ken Burns</option>
                          <option value="zoom_in">Zoom In</option>
                          <option value="zoom_out">Zoom Out</option>
                          <option value="pan_left">Pan Left</option>
                          <option value="pan_right">Pan Right</option>
                          <option value="static">Static</option>
                        </select>
                        <select
                          value={scene.transition}
                          onChange={(e) =>
                            updateSceneField(
                              idx,
                              'transition',
                              e.target.value as VideoTransitionPreset,
                            )
                          }
                          className="px-1.5 py-1 text-[11px] bg-white border border-neutral-200 rounded"
                        >
                          <option value="crossfade">Crossfade</option>
                          <option value="slide_left">Slide</option>
                          <option value="zoom_cut">Cut</option>
                          <option value="none">None</option>
                        </select>
                        <select
                          value={scene.bgStyle}
                          onChange={(e) =>
                            updateSceneField(idx, 'bgStyle', e.target.value as VideoBgStyle)
                          }
                          className="px-1.5 py-1 text-[11px] bg-white border border-neutral-200 rounded"
                        >
                          <option value="gradient">Gradient</option>
                          <option value="grid">Grid</option>
                          <option value="waves">Waves</option>
                          <option value="particles">Particles</option>
                          <option value="editorial">Editorial</option>
                        </select>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {directorNote && (
            <div className="p-2.5 bg-neutral-50 border border-neutral-200 rounded-lg text-[11px] text-neutral-700">
              <span className="font-medium text-black">Director note: </span>
              {directorNote}
            </div>
          )}
        </div>

        {/* Action Footer */}
        <div className="p-3 border-t border-neutral-200 bg-white flex items-center gap-2 shrink-0">
          {mode !== 'video_edit' && (
            <button
              type="button"
              disabled={isRendering}
              onClick={handleChoreographOnly}
              title="Preview AI storyboard scenes before rendering"
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-black bg-neutral-100 hover:bg-neutral-200 rounded-lg transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Preview Scenes
            </button>
          )}
          <button
            type="button"
            disabled={isRendering}
            onClick={handleGenerateAndRender}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-black hover:bg-neutral-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {isRendering ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Rendering...
              </>
            ) : (
              <>
                <Wand2 className="w-3.5 h-3.5" />
                {mode === 'video_edit'
                  ? 'Render Edited Clip'
                  : mode === 'video_extend'
                  ? 'Extend & Render'
                  : 'Generate Video'}
              </>
            )}
          </button>
        </div>
      </aside>

      {/* Main Stage & Video Library */}
      <div className="flex-1 min-w-0 overflow-y-auto p-6 space-y-6">
        {errorMsg && (
          <div className="px-4 py-3 bg-red-50 border border-red-200 rounded-xl flex items-center justify-between gap-3 text-xs text-red-700">
            <span>Error: {errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg('')}
              className="text-red-700 hover:text-red-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Stage Viewport Card */}
        <section className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-base font-semibold text-black font-display truncate">
                {activeProject?.title || title.trim() || 'Video Stage'}
              </h1>
              <div className="flex items-center gap-2 text-xs text-neutral-500 font-mono tabular-nums mt-0.5">
                <span>{MODE_LABELS[activeProject?.mode || mode]}</span>
                <span aria-hidden="true">·</span>
                <span>{activeProject?.aspectRatio || aspectRatio}</span>
                <span aria-hidden="true">·</span>
                <span>{activeProject?.durationSec || Math.round(totalPreviewDuration)}s</span>
                {activeVideoUrl && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-emerald-700 font-sans font-medium">
                      Ready ({activeProject?.mimeType === 'video/mp4' ? 'MP4' : 'WebM'})
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {isRendering && (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  Cancel
                </button>
              )}
              {!isRendering && (currentStoryboard.scenes.length > 0 || activeProject) && (
                <button
                  type="button"
                  onClick={handleDownloadSrt}
                  title="Download .srt captions"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-black bg-neutral-100 hover:bg-neutral-200 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <FileText className="w-3.5 h-3.5" />
                  .SRT
                </button>
              )}
              {!isRendering && onShareProject && (currentStoryboard.scenes.length > 0 || activeProject) && (
                <button
                  type="button"
                  onClick={() =>
                    onShareProject({
                      sourceId: activeProject?.id || `vid_draft_${Date.now()}`,
                      title: activeProject?.title || title.trim() || 'Motion Storyboard',
                      storyboard: activeProject?.storyboard || currentStoryboard,
                      aspectRatio: activeProject?.aspectRatio || aspectRatio,
                      durationSec: activeProject?.durationSec || Math.round(totalPreviewDuration),
                      posterDataUrl: activeProject?.posterDataUrl,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-black bg-neutral-100 hover:bg-neutral-200 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  Share
                </button>
              )}
              {activeVideoUrl && !isRendering && (
                <>
                  <button
                    type="button"
                    onClick={() => handleStartEditOrExtend(null, 'video_edit')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-black bg-neutral-100 hover:bg-neutral-200 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    <Scissors className="w-3.5 h-3.5" />
                    Edit Clip
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStartEditOrExtend(null, 'video_extend')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-black bg-neutral-100 hover:bg-neutral-200 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Extend
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadBlob(activeBlob, activeProject)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-black hover:bg-neutral-800 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download Video
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="bg-neutral-950 rounded-lg overflow-hidden border border-neutral-800 flex flex-col items-center justify-center min-h-[340px] relative">
            {isRendering ? (
              <div className="p-8 text-center space-y-3 max-w-sm">
                <Loader2 className="w-8 h-8 text-white animate-spin mx-auto" />
                <p className="text-sm font-medium text-white">
                  {renderProgress?.phase || 'Rendering video...'}
                </p>
                <div className="w-full h-1.5 bg-neutral-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-white transition-all duration-150"
                    style={{ width: `${renderProgress?.percent ?? 10}%` }}
                  />
                </div>
                <p className="text-xs text-neutral-400 font-mono tabular-nums">
                  {renderProgress?.percent ?? 0}% · {renderProgress?.elapsedSec ?? 0}s /{' '}
                  {renderProgress?.totalSec ?? durationSec}s
                </p>
              </div>
            ) : activeVideoUrl ? (
              <video
                key={activeVideoUrl}
                src={activeVideoUrl}
                controls
                autoPlay
                loop
                playsInline
                className="max-h-[440px] w-full object-contain bg-black"
              />
            ) : mode === 'text_to_video' ||
              (mode === 'image_to_video' && pictures.length > 0) ||
              scenes.length > 0 ? (
              <div className="w-full flex flex-col items-center p-4 gap-3">
                <canvas
                  ref={previewCanvasRef}
                  className="max-h-[380px] max-w-full rounded border border-neutral-800 object-contain"
                />
                <div className="w-full max-w-md flex items-center gap-3 text-xs text-neutral-300 font-mono tabular-nums">
                  <button
                    type="button"
                    onClick={() => setIsPreviewPlaying((p) => !p)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-sans font-medium text-black bg-white hover:bg-neutral-200 rounded-md cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {isPreviewPlaying ? (
                      <>
                        <Pause className="w-3 h-3" />
                        Pause
                      </>
                    ) : (
                      <>
                        <Play className="w-3 h-3" />
                        Play
                      </>
                    )}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={totalPreviewDuration}
                    step={0.1}
                    value={Math.min(previewTime, totalPreviewDuration)}
                    onChange={(e) => {
                      setIsPreviewPlaying(false);
                      setPreviewTime(Number(e.target.value));
                    }}
                    className="flex-1 accent-white cursor-pointer"
                  />
                  <span>
                    {previewTime.toFixed(1)}s / {totalPreviewDuration.toFixed(1)}s
                  </span>
                </div>
              </div>
            ) : (
              <div className="p-10 text-center space-y-3 max-w-md">
                <div className="w-12 h-12 rounded-xl bg-neutral-900 border border-neutral-800 flex items-center justify-center mx-auto">
                  <Video className="w-6 h-6 text-neutral-300" />
                </div>
                <h2 className="text-sm font-semibold text-white font-display">
                  Turn Pictures & Text into Motion Videos
                </h2>
                <p className="text-xs text-neutral-400 leading-relaxed">
                  Upload 1 to 6 pictures to animate with Ken Burns camera motion, or describe a
                  scene in Text to Video to generate multi-scene motion graphics right in your
                  browser.
                </p>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('image_to_video');
                      picInputRef.current?.click();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-black bg-white hover:bg-neutral-200 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                    Upload Pictures
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('text_to_video');
                      setPrompt(TEXT_PROMPT_PRESETS[0]);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-neutral-800 hover:bg-neutral-700 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Try Text Preset
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Video Library Section */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-baseline gap-2">
              <h2 className="text-sm font-semibold text-black font-display">Video Library</h2>
              <span className="text-xs text-neutral-500 font-mono tabular-nums">
                {filteredLibrary.length}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={librarySearch}
                  onChange={(e) => setLibrarySearch(e.target.value)}
                  placeholder="Search saved clips..."
                  className="pl-8 pr-3 py-1.5 text-xs bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-black w-48"
                />
              </div>

              <div className="flex items-center gap-1 p-1 bg-neutral-200/70 rounded-lg">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'text_to_video', label: 'Text' },
                    { id: 'image_to_video', label: 'Picture' },
                    { id: 'video_edit', label: 'Edited' },
                    { id: 'video_extend', label: 'Extended' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setLibraryFilter(f.id)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer whitespace-nowrap ${
                      libraryFilter === f.id
                        ? 'bg-white text-black shadow-sm'
                        : 'text-neutral-600 hover:text-black'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {loadingLibrary ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="h-56 bg-white border border-neutral-200 rounded-xl animate-pulse"
                />
              ))}
            </div>
          ) : filteredLibrary.length === 0 ? (
            <div className="bg-white border border-neutral-200 rounded-xl p-8 text-center space-y-2">
              <p className="text-xs font-medium text-black">No saved videos yet</p>
              <p className="text-xs text-neutral-500">
                Generated text-to-video and picture-to-video clips will appear here for replay,
                editing, extension, and download.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {filteredLibrary.map((item) => {
                const isSelected = activeProject?.id === item.id;
                return (
                  <article
                    key={item.id}
                    className={`bg-white border rounded-xl overflow-hidden flex flex-col transition-colors ${
                      isSelected ? 'border-black' : 'border-neutral-200 hover:border-neutral-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleOpenLibraryProject(item)}
                      className="relative aspect-video bg-neutral-900 overflow-hidden cursor-pointer group text-left"
                    >
                      {item.posterDataUrl ? (
                        <img
                          src={item.posterDataUrl}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-neutral-900 to-neutral-800">
                          <Film className="w-6 h-6 text-neutral-500" />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-black/0 group-hover:bg-black/35 transition-colors flex items-center justify-center">
                        <span className="w-9 h-9 rounded-full bg-white/90 text-black flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                          <Play className="w-4 h-4 ml-0.5" />
                        </span>
                      </div>
                    </button>

                    <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                      <div className="space-y-1">
                        <h3 className="text-xs font-semibold text-black truncate">
                          {item.title}
                        </h3>
                        <div className="flex items-center gap-1.5 text-[11px] text-neutral-500 font-mono tabular-nums">
                          <span className="font-sans">{MODE_LABELS[item.mode]}</span>
                          <span aria-hidden="true">·</span>
                          <span>{item.aspectRatio}</span>
                          <span aria-hidden="true">·</span>
                          <span>{item.durationSec}s</span>
                        </div>
                        {item.prompt && (
                          <p className="text-[11px] text-neutral-600 line-clamp-2 pt-0.5">
                            {item.prompt}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-neutral-100 gap-1">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleStartEditOrExtend(item, 'video_edit')}
                            title="Edit clip"
                            className="px-2 py-1 text-[11px] font-medium text-neutral-700 hover:text-black hover:bg-neutral-100 rounded cursor-pointer whitespace-nowrap"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleStartEditOrExtend(item, 'video_extend')}
                            title="Extend clip"
                            className="px-2 py-1 text-[11px] font-medium text-neutral-700 hover:text-black hover:bg-neutral-100 rounded cursor-pointer whitespace-nowrap"
                          >
                            Extend
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadBlob(null, item)}
                            title="Download video"
                            className="px-2 py-1 text-[11px] font-medium text-neutral-700 hover:text-black hover:bg-neutral-100 rounded cursor-pointer whitespace-nowrap"
                          >
                            Download
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteProject(item)}
                          title="Delete video"
                          className="p-1 text-neutral-400 hover:text-red-600 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
