import { useEffect, useMemo, useRef, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import {
  ArrowRight,
  Code2,
  FileText,
  Film,
  FolderOpen,
  Layers,
  Loader2,
  Paperclip,
  Plus,
  Search,
  Sparkles,
  Star,
  Table2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { buildWorkspacePayloadFromUpload, processUploadedFile } from '../../lib/fileUpload';
import { getPlanDefinition } from '../../lib/plans';
import { STARTER_TEMPLATES, type StarterTemplateId } from '../../lib/templates';
import type {
  DevProject,
  UserProfile,
  VideoProject,
  WorkspaceAppId,
  WorkspaceItem,
  WorkspaceItemType,
} from '../../types/workspace';

interface HomeWorkspaceProps {
  profile: UserProfile;
  items: WorkspaceItem[];
  onNavigateApp: (app: WorkspaceAppId) => void;
  onOpenWorkspaceItem: (item: WorkspaceItem) => void;
  onCreateWorkspaceItem: (type: WorkspaceItemType, title?: string) => void;
  onOpenVideoProject: (project: VideoProject) => void;
  onQuickPrompt: (targetApp: 'docs' | 'sheets' | 'slides' | 'video' | 'developer', promptText: string) => void;
  onUseTemplate: (templateId: StarterTemplateId) => void;
  onOpenSettings: () => void;
  onOpenUploadModal?: () => void;
  onSaveUploadedItem?: (
    type: WorkspaceItemType,
    title: string,
    content: string,
    fileMeta: WorkspaceItem['fileMeta'],
    sheetCells: Record<string, string>,
  ) => Promise<WorkspaceItem | null>;
}

type HomeFilter = 'all' | 'doc' | 'sheet' | 'slide' | 'video' | 'dev';

interface UnifiedRecentEntry {
  id: string;
  kind: 'doc' | 'sheet' | 'slide' | 'file' | 'video' | 'dev';
  title: string;
  subtitle: string;
  updatedMs: number;
  starred?: boolean;
  posterUrl?: string;
  rawItem?: WorkspaceItem;
  rawVideo?: VideoProject;
  rawDev?: DevProject;
}

const PROMPT_STARTERS: Array<{
  label: string;
  target: 'docs' | 'sheets' | 'slides' | 'video';
  prompt: string;
}> = [
  {
    label: 'Launch brief in Docs',
    target: 'docs',
    prompt: 'Draft a crisp Q2 product launch brief with goals, timeline, and key milestones.',
  },
  {
    label: 'Budget model in Sheets',
    target: 'sheets',
    prompt: 'Build a monthly SaaS budget and revenue forecast spreadsheet with SUM formulas.',
  },
  {
    label: 'Pitch deck in Slides',
    target: 'slides',
    prompt: 'Create a 5-slide executive product overview presentation with metrics and roadmap.',
  },
  {
    label: 'Promo clip in Video',
    target: 'video',
    prompt: 'Minimalist dark workspace launch reel showcasing speed, clarity, and creative power.',
  },
];

function formatRelativeDate(ms: number): string {
  if (!ms) return 'Saved';
  const diffMin = Math.round((Date.now() - ms) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.round(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(ms).toLocaleDateString();
}

export function HomeWorkspace({
  profile,
  items,
  onNavigateApp,
  onOpenWorkspaceItem,
  onCreateWorkspaceItem,
  onOpenVideoProject,
  onQuickPrompt,
  onUseTemplate,
  onOpenSettings,
  onOpenUploadModal,
  onSaveUploadedItem,
}: HomeWorkspaceProps) {
  const [quickPrompt, setQuickPrompt] = useState('');
  const [promptTarget, setPromptTarget] = useState<'docs' | 'sheets' | 'slides' | 'video' | 'developer'>('docs');
  const [showPlusMenu, setShowPlusMenu] = useState(false);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [attachedFiles, setAttachedFiles] = useState<Array<{ id: string; title: string; snippet: string }>>([]);
  const homeFileInputRef = useRef<HTMLInputElement | null>(null);
  const [recentVideos, setRecentVideos] = useState<VideoProject[]>([]);
  const [recentDevProjects, setRecentDevProjects] = useState<DevProject[]>([]);
  const [loadingExtras, setLoadingExtras] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<HomeFilter>('all');

  const planDef = getPlanDefinition(profile.plan || 'free');
  const firstName = profile.displayName.split(' ')[0] || profile.displayName;

  useEffect(() => {
    let active = true;
    async function loadRecentMediaAndDev() {
      setLoadingExtras(true);
      try {
        const videoQuery = query(
          collection(db, 'videoProjects'),
          where('ownerId', '==', profile.uid),
          limit(12),
        );
        const videoSnap = await getDocs(videoQuery);
        if (!active) return;
        setRecentVideos(
          videoSnap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<VideoProject, 'id'>),
          })),
        );

        if (profile.workspaceType === 'developer') {
          const devQuery = query(
            collection(db, 'devProjects'),
            where('ownerId', '==', profile.uid),
            limit(12),
          );
          const devSnap = await getDocs(devQuery);
          if (!active) return;
          setRecentDevProjects(
            devSnap.docs.map((d) => ({
              id: d.id,
              ...(d.data() as Omit<DevProject, 'id'>),
            })),
          );
        } else {
          setRecentDevProjects([]);
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'videoProjects');
      } finally {
        if (active) setLoadingExtras(false);
      }
    }

    loadRecentMediaAndDev();
    return () => {
      active = false;
    };
  }, [profile.uid, profile.workspaceType]);

  const handleAttachLocalFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingFiles(true);
    setShowPlusMenu(false);
    try {
      for (const file of Array.from(files).slice(0, 4)) {
        const processed = await processUploadedFile(file);
        const payload = buildWorkspacePayloadFromUpload(processed);
        if (onSaveUploadedItem) {
          await onSaveUploadedItem(
            payload.type,
            payload.title,
            payload.docText,
            payload.fileMeta,
            payload.sheetCells,
          );
        }
        const snippet =
          processed.kind === 'image'
            ? `[Image: ${processed.originalName}, ${processed.summary}]`
            : processed.kind === 'csv'
            ? processed.docText.slice(0, 3500)
            : processed.docText.slice(0, 3500);
        setAttachedFiles((prev) => [
          ...prev.slice(-3),
          { id: processed.id, title: processed.originalName, snippet },
        ]);
      }
    } finally {
      setUploadingFiles(false);
    }
  };

  const handleLaunchPrompt = (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleaned = quickPrompt.trim();
    if (!cleaned && attachedFiles.length === 0) {
      onNavigateApp(promptTarget);
      return;
    }
    const attachmentBlock =
      attachedFiles.length > 0
        ? `\n\nAttached uploaded files:\n${attachedFiles
            .map((f) => `--- ${f.title} ---\n${f.snippet}`)
            .join('\n\n')}`
        : '';
    const finalPrompt = `${cleaned || `Use the uploaded file(s) to create a structured ${promptTarget} draft.`}${attachmentBlock}`;
    setAttachedFiles([]);
    onQuickPrompt(promptTarget, finalPrompt);
  };

  const recentEntries: UnifiedRecentEntry[] = useMemo(() => {
    const list: UnifiedRecentEntry[] = [];

    for (const item of items) {
      const updatedMs = item.updatedAt?.toMillis?.() ?? item.createdAt?.toMillis?.() ?? 0;
      const typeLabel =
        item.type === 'doc'
          ? 'Docs'
          : item.type === 'sheet'
          ? 'Sheets'
          : item.type === 'slide'
          ? 'Slides'
          : 'Files';
      list.push({
        id: `item_${item.id}`,
        kind: item.type,
        title: item.title,
        subtitle: `${typeLabel} · ${item.folder || 'Workspace'}`,
        updatedMs,
        starred: item.starred,
        rawItem: item,
      });
    }

    for (const vid of recentVideos) {
      const updatedMs = vid.updatedAt?.toMillis?.() ?? vid.createdAt?.toMillis?.() ?? 0;
      list.push({
        id: `vid_${vid.id}`,
        kind: 'video',
        title: vid.title,
        subtitle: `Video · ${vid.aspectRatio} · ${vid.durationSec}s`,
        updatedMs,
        posterUrl: vid.posterDataUrl,
        rawVideo: vid,
      });
    }

    for (const proj of recentDevProjects) {
      const updatedMs = proj.updatedAt?.toMillis?.() ?? proj.createdAt?.toMillis?.() ?? 0;
      list.push({
        id: `dev_${proj.id}`,
        kind: 'dev',
        title: proj.name,
        subtitle: `Developer App · ${proj.published ? 'Published' : 'Draft'}`,
        updatedMs,
        rawDev: proj,
      });
    }

    list.sort((a, b) => b.updatedMs - a.updatedMs);

    return list.filter((entry) => {
      if (filter !== 'all' && entry.kind !== filter) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        return (
          entry.title.toLowerCase().includes(q) ||
          entry.subtitle.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [items, recentVideos, recentDevProjects, filter, search]);

  const studioCards = [
    {
      id: 'docs' as const,
      title: 'Huglies Docs',
      description: 'Write product briefs, reports, and notes with inline AI drafting.',
      actionLabel: 'New Document',
      icon: FileText,
      count: items.filter((i) => i.type === 'doc').length,
      onClick: () => onCreateWorkspaceItem('doc', 'Untitled Document'),
      onOpenApp: () => onNavigateApp('docs'),
    },
    {
      id: 'sheets' as const,
      title: 'Huglies Sheets',
      description: 'Model budgets, metrics, and schedules with live formula support.',
      actionLabel: 'New Sheet',
      icon: Table2,
      count: items.filter((i) => i.type === 'sheet').length,
      onClick: () => onCreateWorkspaceItem('sheet', 'Untitled Spreadsheet'),
      onOpenApp: () => onNavigateApp('sheets'),
    },
    {
      id: 'slides' as const,
      title: 'Huglies Slides',
      description: 'Build structured pitch decks and speaker notes in minutes.',
      actionLabel: 'New Deck',
      icon: Layers,
      count: items.filter((i) => i.type === 'slide').length,
      onClick: () => onCreateWorkspaceItem('slide', 'Untitled Presentation'),
      onOpenApp: () => onNavigateApp('slides'),
    },
    {
      id: 'video' as const,
      title: 'Video Studio',
      description: 'Turn pictures or text prompts into animated, downloadable motion clips.',
      actionLabel: 'Open Video Studio',
      icon: Video,
      count: recentVideos.length,
      onClick: () => onNavigateApp('video'),
      onOpenApp: () => onNavigateApp('video'),
    },
    {
      id: 'files' as const,
      title: 'Files & Drive',
      description: 'Organize, search, and star every document, sheet, and asset.',
      actionLabel: 'Browse Files',
      icon: FolderOpen,
      count: items.length,
      onClick: () => onNavigateApp('files'),
      onOpenApp: () => onNavigateApp('files'),
    },
    ...(profile.workspaceType === 'developer'
      ? [
          {
            id: 'developer' as const,
            title: 'Developer Studio',
            description: 'Build full-stack apps with AI IDE, backend APIs, and live publish.',
            actionLabel: 'Open IDE',
            icon: Code2,
            count: recentDevProjects.length,
            onClick: () => onNavigateApp('developer'),
            onOpenApp: () => onNavigateApp('developer'),
          },
        ]
      : []),
  ];

  const renderEntryIcon = (kind: UnifiedRecentEntry['kind']) => {
    switch (kind) {
      case 'doc':
        return <FileText className="w-4 h-4 text-neutral-700" />;
      case 'sheet':
        return <Table2 className="w-4 h-4 text-neutral-700" />;
      case 'slide':
        return <Layers className="w-4 h-4 text-neutral-700" />;
      case 'video':
        return <Film className="w-4 h-4 text-neutral-700" />;
      case 'dev':
        return <Code2 className="w-4 h-4 text-neutral-700" />;
      default:
        return <FolderOpen className="w-4 h-4 text-neutral-700" />;
    }
  };

  return (
    <div className="h-full w-full overflow-y-auto bg-neutral-50 text-black">
      <div className="max-w-5xl mx-auto px-6 py-10 space-y-10">
        {/* Centered AI Studio-style Hero & Quick Prompt Composer */}
        <section className="max-w-3xl mx-auto text-center space-y-5 pt-2">
          <div className="space-y-2">
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-black font-display text-balance">
              Welcome back, {firstName}
            </h1>
            <p className="text-sm text-neutral-600">
              Start with a prompt or jump straight into Docs, Sheets, Slides, Files, or Video Studio.
            </p>
          </div>

          <form
            onSubmit={handleLaunchPrompt}
            className="bg-white border border-neutral-200 focus-within:border-black rounded-2xl p-3.5 text-left shadow-sm transition-colors space-y-3"
          >
            <textarea
              rows={2}
              value={quickPrompt}
              onChange={(e) => setQuickPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleLaunchPrompt();
                }
              }}
              placeholder="What would you like to create? e.g. 'Draft a Q2 marketing brief' or 'Animate a product launch video'..."
              className="w-full text-sm text-black placeholder:text-neutral-400 bg-transparent focus:outline-none resize-none"
            />

            {attachedFiles.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {attachedFiles.map((f) => (
                  <span
                    key={f.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] bg-neutral-100 border border-neutral-200 rounded-md text-neutral-800"
                  >
                    <Paperclip className="w-3 h-3 text-neutral-500" />
                    <span className="truncate max-w-[180px]">{f.title}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setAttachedFiles((prev) => prev.filter((item) => item.id !== f.id))
                      }
                      className="text-neutral-500 hover:text-black cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-100">
              <div className="flex items-center gap-2 relative">
                <input
                  ref={homeFileInputRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    handleAttachLocalFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => setShowPlusMenu((v) => !v)}
                  title="Upload or add files (+)"
                  aria-label="Upload or attach files"
                  className={`w-8 h-8 rounded-full border flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                    showPlusMenu
                      ? 'bg-black text-white border-black'
                      : 'bg-neutral-50 text-black border-neutral-200 hover:bg-neutral-100 hover:border-black'
                  }`}
                >
                  {uploadingFiles ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Plus className="w-4 h-4" />
                  )}
                </button>

                {showPlusMenu && (
                  <div className="absolute left-0 bottom-10 z-30 w-56 bg-white border border-neutral-200 rounded-xl shadow-lg p-1.5 text-left space-y-0.5">
                    <button
                      type="button"
                      onClick={() => homeFileInputRef.current?.click()}
                      className="w-full px-3 py-2 text-xs font-medium text-black hover:bg-neutral-100 rounded-lg flex items-center gap-2 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5 text-neutral-600" />
                      Upload files to prompt
                    </button>
                    {onOpenUploadModal && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowPlusMenu(false);
                          onOpenUploadModal();
                        }}
                        className="w-full px-3 py-2 text-xs font-medium text-black hover:bg-neutral-100 rounded-lg flex items-center gap-2 cursor-pointer"
                      >
                        <FolderOpen className="w-3.5 h-3.5 text-neutral-600" />
                        Open Workspace Uploader
                      </button>
                    )}
                  </div>
                )}

                <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg overflow-x-auto">
                  {(
                    [
                      { id: 'docs', label: 'Docs' },
                      { id: 'sheets', label: 'Sheets' },
                      { id: 'slides', label: 'Slides' },
                      { id: 'video', label: 'Video' },
                      ...(profile.workspaceType === 'developer'
                        ? [{ id: 'developer' as const, label: 'Developer' }]
                        : []),
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setPromptTarget(t.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        promptTarget === t.id
                          ? 'bg-white text-black shadow-sm'
                          : 'text-neutral-600 hover:text-black'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-black hover:bg-neutral-800 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {quickPrompt.trim() || attachedFiles.length > 0
                  ? 'Create with AI'
                  : `Open ${promptTarget.charAt(0).toUpperCase() + promptTarget.slice(1)}`}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </form>

          {/* Prompt Starters */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            {PROMPT_STARTERS.map((starter) => (
              <button
                key={starter.label}
                type="button"
                onClick={() => {
                  setPromptTarget(starter.target);
                  setQuickPrompt(starter.prompt);
                }}
                className="px-3 py-1.5 text-xs text-neutral-700 bg-white border border-neutral-200 hover:border-black hover:text-black rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                {starter.label}
              </button>
            ))}
          </div>
        </section>

        {/* Starter Templates */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-sm font-semibold text-black font-display">Starter Templates</h2>
            <span className="text-xs text-neutral-500">One click to launch a prebuilt file or storyboard</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {STARTER_TEMPLATES.map((tpl) => {
              const Icon =
                tpl.kind === 'doc'
                  ? FileText
                  : tpl.kind === 'sheet'
                  ? Table2
                  : tpl.kind === 'slide'
                  ? Layers
                  : Film;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => onUseTemplate(tpl.id)}
                  className="bg-white border border-neutral-200 hover:border-black rounded-xl p-4 text-left flex flex-col justify-between gap-3 transition-colors cursor-pointer group"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-black font-display">
                        <Icon className="w-3.5 h-3.5 text-black" />
                        {tpl.title}
                      </span>
                      <span className="text-[11px] font-mono text-neutral-400">
                        {tpl.badgeLabel}
                      </span>
                    </div>
                    <p className="text-[11px] text-neutral-600 leading-relaxed">
                      {tpl.description}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-800 group-hover:text-black">
                    Use template
                    <ArrowRight className="w-3 h-3" />
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Studio Quick-Launch Grid */}
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-4">
            <h2 className="text-sm font-semibold text-black font-display">Workspace Studios</h2>
            <div className="flex items-center gap-2 text-xs text-neutral-500 font-mono tabular-nums">
              <span>{planDef.name}</span>
              <span aria-hidden="true">·</span>
              <span>{profile.credits ?? 20} credits</span>
              {profile.workspaceType !== 'developer' && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="font-sans text-black hover:underline cursor-pointer"
                  >
                    Enable Developer Mode
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {studioCards.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.id}
                  className="bg-white border border-neutral-200 hover:border-neutral-400 rounded-xl p-4 flex flex-col justify-between gap-4 transition-colors"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <button
                        type="button"
                        onClick={card.onOpenApp}
                        className="inline-flex items-center gap-2 text-sm font-semibold text-black hover:underline cursor-pointer font-display"
                      >
                        <Icon className="w-4 h-4 text-black" />
                        {card.title}
                      </button>
                      <span className="text-xs text-neutral-500 font-mono tabular-nums">
                        {card.count}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-600 leading-relaxed">
                      {card.description}
                    </p>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-neutral-100">
                    <button
                      type="button"
                      onClick={card.onClick}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-black hover:underline cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {card.actionLabel}
                    </button>
                    <button
                      type="button"
                      onClick={card.onOpenApp}
                      title={`Open ${card.title}`}
                      className="p-1 text-neutral-400 hover:text-black cursor-pointer"
                    >
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Recent Work & Saved Library */}
        <section className="space-y-4 pb-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-baseline gap-2">
              <h2 className="text-sm font-semibold text-black font-display">Recent Work</h2>
              <span className="text-xs text-neutral-500 font-mono tabular-nums">
                {recentEntries.length}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search workspace..."
                  className="pl-8 pr-3 py-1.5 text-xs bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-black w-48"
                />
              </div>

              <div className="flex items-center gap-1 p-1 bg-neutral-200/70 rounded-lg overflow-x-auto">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'doc', label: 'Docs' },
                    { id: 'sheet', label: 'Sheets' },
                    { id: 'slide', label: 'Slides' },
                    { id: 'video', label: 'Videos' },
                    ...(profile.workspaceType === 'developer'
                      ? [{ id: 'dev' as const, label: 'Apps' }]
                      : []),
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilter(tab.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      filter === tab.id
                        ? 'bg-white text-black shadow-sm'
                        : 'text-neutral-600 hover:text-black'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {loadingExtras && recentEntries.length === 0 ? (
            <div className="bg-white border border-neutral-200 rounded-xl divide-y divide-neutral-100">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-14 px-4 animate-pulse bg-neutral-50/40" />
              ))}
            </div>
          ) : recentEntries.length === 0 ? (
            <div className="bg-white border border-neutral-200 rounded-xl p-10 text-center space-y-3">
              <p className="text-sm font-medium text-black">Your workspace is ready</p>
              <p className="text-xs text-neutral-500 max-w-md mx-auto">
                Type a prompt above or create a Document, Spreadsheet, Slide deck, or Video to see your recent projects here.
              </p>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onCreateWorkspaceItem('doc', 'First Workspace Brief')}
                  className="px-3.5 py-2 text-xs font-semibold text-white bg-black hover:bg-neutral-800 rounded-lg cursor-pointer"
                >
                  Create First Doc
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateApp('video')}
                  className="px-3.5 py-2 text-xs font-medium text-black bg-neutral-100 hover:bg-neutral-200 rounded-lg cursor-pointer"
                >
                  Open Video Studio
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-white border border-neutral-200 rounded-xl divide-y divide-neutral-100 overflow-hidden">
              {recentEntries.slice(0, 15).map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => {
                    if (entry.rawItem) {
                      onOpenWorkspaceItem(entry.rawItem);
                    } else if (entry.rawVideo) {
                      onOpenVideoProject(entry.rawVideo);
                    } else if (entry.rawDev) {
                      onNavigateApp('developer');
                    }
                  }}
                  className="w-full px-4 py-3 flex items-center justify-between gap-4 text-left hover:bg-neutral-50 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {entry.posterUrl ? (
                      <img
                        src={entry.posterUrl}
                        alt={entry.title}
                        referrerPolicy="no-referrer"
                        className="w-12 h-7 rounded object-cover border border-neutral-200 shrink-0"
                      />
                    ) : (
                      <div className="w-8 h-8 rounded-lg bg-neutral-100 flex items-center justify-center shrink-0">
                        {renderEntryIcon(entry.kind)}
                      </div>
                    )}

                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold text-black truncate">
                          {entry.title}
                        </span>
                        {entry.starred && (
                          <Star className="w-3 h-3 text-amber-500 fill-amber-500 shrink-0" />
                        )}
                      </div>
                      <p className="text-[11px] text-neutral-500 truncate">
                        {entry.subtitle}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-[11px] text-neutral-400 font-mono tabular-nums whitespace-nowrap">
                      {formatRelativeDate(entry.updatedMs)}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-neutral-400" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
