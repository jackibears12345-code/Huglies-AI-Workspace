import type { Timestamp } from 'firebase/firestore';

export type WorkspaceType = 'standard' | 'developer';
export type DevMode = 'vscode' | 'builder' | 'backend';
export type WorkspaceAppId = 'home' | 'files' | 'docs' | 'sheets' | 'slides' | 'video' | 'developer';
export type WorkspaceItemType = 'doc' | 'sheet' | 'slide' | 'file';
export type PlanTier = 'free' | 'starter' | 'pro' | 'expert' | 'enterprise';
export type AiTier = 'lite' | 'elite' | 'max';
export type AgentMode = 'build' | 'plan' | 'ask' | 'chat';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoUrl: string;
  workspaceType: WorkspaceType;
  onboardingCompleted: boolean;
  preferredDevMode: DevMode;
  plan?: PlanTier;
  credits?: number;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  lastStripeSessionId?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface SlideItem {
  id: string;
  title: string;
  subtitle: string;
  body: string;
  layout: 'cover' | 'bullets' | 'split' | 'metrics';
  notes: string;
  accentColor: string;
}

export interface WorkspaceItem {
  id: string;
  ownerId: string;
  type: WorkspaceItemType;
  title: string;
  folder: string;
  starred: boolean;
  docText: string;
  sheetCells: Record<string, string>;
  slides: SlideItem[];
  fileMeta: {
    mimeType?: string;
    sizeBytes?: number;
    summary?: string;
  };
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DevProject {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  slug: string;
  published: boolean;
  publishedUrl: string;
  enabledExtensions: string[];
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DevProjectFile {
  id: string;
  ownerId: string;
  projectId: string;
  path: string;
  language: string;
  content: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DevProjectRecord {
  id: string;
  ownerId: string;
  projectId: string;
  collectionName: string;
  data: Record<string, unknown>;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DevProjectApiRoute {
  id: string;
  ownerId: string;
  projectId: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  routePath: string;
  description: string;
  handlerCode: string;
  usesSecrets: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DevProjectSecret {
  id: string;
  ownerId: string;
  projectId: string;
  keyName: string;
  maskedPreview: string;
  sealedEnvelope: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface IdeExtension {
  id: string;
  name: string;
  publisher: string;
  description: string;
  category: 'Language' | 'AI' | 'Formatting' | 'API';
}

export interface SecretSyncResult {
  ok: boolean;
  keyName: string;
  maskedPreview: string;
  sealedEnvelope: string;
  routeAction: 'existing' | 'updated' | 'created';
  wiredRoute: {
    id?: string;
    method: 'GET' | 'POST' | 'PUT' | 'DELETE';
    routePath: string;
    description: string;
    handlerCode: string;
    usesSecrets: boolean;
  };
  testResult: {
    status: number;
    durationMs: number;
    data: unknown;
    logs: string[];
    leakedWarning?: boolean;
  };
  diagnostics: {
    unsealedKeys: string[];
    failedKeys: string[];
  };
}

export type VideoMode = 'text_to_video' | 'image_to_video' | 'video_edit' | 'video_extend';
export type VideoAspectRatio = '16:9' | '9:16';
export type VideoMotionPreset =
  | 'zoom_in'
  | 'zoom_out'
  | 'pan_left'
  | 'pan_right'
  | 'ken_burns'
  | 'static';
export type VideoTransitionPreset = 'crossfade' | 'slide_left' | 'zoom_cut' | 'none';
export type VideoFilterPreset = 'clean' | 'cinema' | 'monochrome' | 'warm' | 'cool';
export type VideoBgStyle = 'gradient' | 'grid' | 'waves' | 'particles' | 'editorial';

export interface VideoScene {
  id: string;
  headline: string;
  subtitle: string;
  captionPosition: 'center' | 'bottom' | 'top';
  durationSec: number;
  motion: VideoMotionPreset;
  transition: VideoTransitionPreset;
  bgStyle: VideoBgStyle;
  bgPrimary: string;
  bgSecondary: string;
  accentColor: string;
  textColor: string;
  imageIndex?: number;
}

export interface VideoStoryboard {
  scenes: VideoScene[];
  filter: VideoFilterPreset;
  speed: number;
  trimStartSec: number;
  trimEndSec: number;
  overlayTitle: string;
  showWatermark?: boolean;
}

export interface VideoProject {
  id: string;
  ownerId: string;
  title: string;
  prompt: string;
  mode: VideoMode;
  aspectRatio: VideoAspectRatio;
  durationSec: number;
  mimeType: 'video/mp4' | 'video/webm';
  storyboard: VideoStoryboard;
  posterDataUrl: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type SharedItemType = 'doc' | 'slide' | 'video';

export interface SharedItem {
  shareId: string;
  ownerId: string;
  authorName: string;
  itemType: SharedItemType;
  title: string;
  docText: string;
  slides: SlideItem[];
  storyboard: VideoStoryboard;
  posterDataUrl: string;
  aspectRatio: VideoAspectRatio;
  durationSec: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

