import { useEffect, useMemo, useRef, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import {
  Code2,
  CornerDownLeft,
  CreditCard,
  FileText,
  Film,
  FolderOpen,
  Home,
  Layers,
  Plus,
  Search,
  Settings,
  Table2,
  Video,
  X,
} from 'lucide-react';
import { db } from '../lib/firebase';
import type {
  VideoProject,
  WorkspaceAppId,
  WorkspaceItem,
  WorkspaceItemType,
  WorkspaceType,
} from '../types/workspace';

interface CommandPaletteProps {
  ownerId: string;
  workspaceType: WorkspaceType;
  items: WorkspaceItem[];
  onClose: () => void;
  onNavigateApp: (app: WorkspaceAppId) => void;
  onOpenWorkspaceItem: (item: WorkspaceItem) => void;
  onOpenVideoProject: (project: VideoProject) => void;
  onCreateItem: (type: WorkspaceItemType, title?: string) => void;
  onOpenPlans: () => void;
  onOpenSettings: () => void;
}

interface PaletteEntry {
  id: string;
  group: 'Actions' | 'Apps' | 'Files & Docs' | 'Videos';
  title: string;
  subtitle: string;
  icon: typeof FileText;
  onRun: () => void;
}

export function CommandPalette({
  ownerId,
  workspaceType,
  items,
  onClose,
  onNavigateApp,
  onOpenWorkspaceItem,
  onOpenVideoProject,
  onCreateItem,
  onOpenPlans,
  onOpenSettings,
}: CommandPaletteProps) {
  const [queryText, setQueryText] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [videos, setVideos] = useState<VideoProject[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    let active = true;
    async function loadVideos() {
      try {
        const q = query(
          collection(db, 'videoProjects'),
          where('ownerId', '==', ownerId),
          limit(25),
        );
        const snap = await getDocs(q);
        if (!active) return;
        setVideos(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<VideoProject, 'id'>),
          })),
        );
      } catch {
        // Non-blocking in palette search
      }
    }
    loadVideos();
    return () => {
      active = false;
    };
  }, [ownerId]);

  const entries: PaletteEntry[] = useMemo(() => {
    const all: PaletteEntry[] = [
      {
        id: 'act_new_doc',
        group: 'Actions',
        title: 'New Document',
        subtitle: 'Create a blank document in Huglies Docs',
        icon: Plus,
        onRun: () => onCreateItem('doc', 'Untitled Document'),
      },
      {
        id: 'act_new_sheet',
        group: 'Actions',
        title: 'New Spreadsheet',
        subtitle: 'Create a spreadsheet with formula support',
        icon: Plus,
        onRun: () => onCreateItem('sheet', 'Untitled Spreadsheet'),
      },
      {
        id: 'act_new_slide',
        group: 'Actions',
        title: 'New Presentation',
        subtitle: 'Create a slide deck in Huglies Slides',
        icon: Plus,
        onRun: () => onCreateItem('slide', 'Untitled Presentation'),
      },
      {
        id: 'act_new_video',
        group: 'Actions',
        title: 'Open Video Studio',
        subtitle: 'Create text-to-video or picture-to-video clips',
        icon: Video,
        onRun: () => onNavigateApp('video'),
      },
      {
        id: 'act_plans',
        group: 'Actions',
        title: 'Plans & Credits',
        subtitle: 'View workspace plan and credit balance',
        icon: CreditCard,
        onRun: onOpenPlans,
      },
      {
        id: 'act_settings',
        group: 'Actions',
        title: 'Workspace Settings',
        subtitle: 'Manage display name and developer mode',
        icon: Settings,
        onRun: onOpenSettings,
      },
      {
        id: 'app_home',
        group: 'Apps',
        title: 'Home',
        subtitle: 'Workspace launcher, templates, and recent work',
        icon: Home,
        onRun: () => onNavigateApp('home'),
      },
      {
        id: 'app_files',
        group: 'Apps',
        title: 'Files & Drive',
        subtitle: 'Browse and organize all workspace items',
        icon: FolderOpen,
        onRun: () => onNavigateApp('files'),
      },
      {
        id: 'app_docs',
        group: 'Apps',
        title: 'Docs',
        subtitle: 'Switch to Documents editor',
        icon: FileText,
        onRun: () => onNavigateApp('docs'),
      },
      {
        id: 'app_sheets',
        group: 'Apps',
        title: 'Sheets',
        subtitle: 'Switch to Spreadsheets editor',
        icon: Table2,
        onRun: () => onNavigateApp('sheets'),
      },
      {
        id: 'app_slides',
        group: 'Apps',
        title: 'Slides',
        subtitle: 'Switch to Presentations editor',
        icon: Layers,
        onRun: () => onNavigateApp('slides'),
      },
      ...(workspaceType === 'developer'
        ? [
            {
              id: 'app_dev',
              group: 'Apps' as const,
              title: 'Developer Studio',
              subtitle: 'Open full-stack AI IDE',
              icon: Code2,
              onRun: () => onNavigateApp('developer'),
            },
          ]
        : []),
    ];

    for (const item of items) {
      const icon =
        item.type === 'doc'
          ? FileText
          : item.type === 'sheet'
          ? Table2
          : item.type === 'slide'
          ? Layers
          : FolderOpen;
      const typeLabel =
        item.type === 'doc'
          ? 'Docs'
          : item.type === 'sheet'
          ? 'Sheets'
          : item.type === 'slide'
          ? 'Slides'
          : 'Files';
      all.push({
        id: `item_${item.id}`,
        group: 'Files & Docs',
        title: item.title,
        subtitle: `${typeLabel} · ${item.folder || 'Workspace'}`,
        icon,
        onRun: () => onOpenWorkspaceItem(item),
      });
    }

    for (const vid of videos) {
      all.push({
        id: `vid_${vid.id}`,
        group: 'Videos',
        title: vid.title,
        subtitle: `Video · ${vid.aspectRatio} · ${vid.durationSec}s`,
        icon: Film,
        onRun: () => onOpenVideoProject(vid),
      });
    }

    const q = queryText.trim().toLowerCase();
    if (!q) return all.slice(0, 18);
    return all
      .filter(
        (e) =>
          e.title.toLowerCase().includes(q) ||
          e.subtitle.toLowerCase().includes(q) ||
          e.group.toLowerCase().includes(q),
      )
      .slice(0, 20);
  }, [
    items,
    videos,
    workspaceType,
    queryText,
    onCreateItem,
    onNavigateApp,
    onOpenPlans,
    onOpenSettings,
    onOpenWorkspaceItem,
    onOpenVideoProject,
  ]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [queryText]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIdx((i) => (entries.length ? (i + 1) % entries.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIdx((i) =>
          entries.length ? (i - 1 + entries.length) % entries.length : 0,
        );
      } else if (e.key === 'Enter' && entries[selectedIdx]) {
        e.preventDefault();
        entries[selectedIdx].onRun();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [entries, selectedIdx, onClose]);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-start justify-center pt-[12vh] px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-white border border-neutral-200 rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-neutral-200 flex items-center gap-3">
          <Search className="w-4 h-4 text-neutral-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Search docs, sheets, slides, videos, or jump to an action..."
            className="flex-1 text-sm text-black placeholder:text-neutral-400 bg-transparent focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-neutral-400 hover:text-black rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[380px] overflow-y-auto p-2 space-y-1">
          {entries.length === 0 ? (
            <div className="py-10 text-center text-xs text-neutral-500">
              No matching commands or workspace items found.
            </div>
          ) : (
            entries.map((entry, idx) => {
              const Icon = entry.icon;
              const isSelected = idx === selectedIdx;
              return (
                <button
                  key={entry.id}
                  type="button"
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => {
                    entry.onRun();
                    onClose();
                  }}
                  className={`w-full px-3 py-2.5 rounded-xl flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                    isSelected ? 'bg-black text-white' : 'text-black hover:bg-neutral-100'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                        isSelected ? 'bg-neutral-800 text-white' : 'bg-neutral-100 text-neutral-700'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{entry.title}</div>
                      <div
                        className={`text-[11px] truncate ${
                          isSelected ? 'text-neutral-300' : 'text-neutral-500'
                        }`}
                      >
                        {entry.subtitle}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`text-[10px] font-mono ${
                        isSelected ? 'text-neutral-300' : 'text-neutral-400'
                      }`}
                    >
                      {entry.group}
                    </span>
                    {isSelected && <CornerDownLeft className="w-3.5 h-3.5 text-neutral-300" />}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 border-t border-neutral-100 bg-neutral-50 flex items-center justify-between text-[11px] text-neutral-500 font-mono">
          <span>↑↓ Navigate · Enter Open</span>
          <span>Esc Close</span>
        </div>
      </div>
    </div>
  );
}
