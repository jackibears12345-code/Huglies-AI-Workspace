import { useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Edit3,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  Layers,
  Loader2,
  Plus,
  Search,
  Star,
  Table2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { buildWorkspacePayloadFromUpload, formatFileSize, processUploadedFile } from '../../lib/fileUpload';
import type { WorkspaceItem, WorkspaceItemType } from '../../types/workspace';

interface FilesDriveProps {
  items: WorkspaceItem[];
  onOpenItem: (item: WorkspaceItem) => void;
  onCreateItem: (
    type: WorkspaceItemType,
    title?: string,
    content?: string,
    fileMeta?: WorkspaceItem['fileMeta'],
    customCells?: Record<string, string>,
  ) => Promise<void>;
  onToggleStar: (item: WorkspaceItem) => Promise<void>;
  onRenameItem: (item: WorkspaceItem, newTitle: string) => Promise<void>;
  onMoveFolder: (item: WorkspaceItem, folder: string) => Promise<void>;
  onDuplicateItem: (item: WorkspaceItem) => Promise<void>;
  onDeleteItem: (id: string) => Promise<void>;
}

const DEFAULT_FOLDERS = ['Workspace', 'Finance', 'Presentations'];

function loadCustomFolders(): string[] {
  try {
    const raw = localStorage.getItem('huglies_custom_folders');
    if (!raw) return [];
    const parsed = JSON.parse(raw) as string[];
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string' && x.trim()) : [];
  } catch {
    return [];
  }
}

export function FilesDrive({
  items,
  onOpenItem,
  onCreateItem,
  onToggleStar,
  onRenameItem,
  onMoveFolder,
  onDuplicateItem,
  onDeleteItem,
}: FilesDriveProps) {
  const [filter, setFilter] = useState<'all' | 'starred' | WorkspaceItemType>('all');
  const [activeFolder, setActiveFolder] = useState<string>('ALL');
  const [customFolders, setCustomFolders] = useState<string[]>(loadCustomFolders);
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [query, setQuery] = useState('');
  const [previewFile, setPreviewFile] = useState<WorkspaceItem | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const folders = useMemo(() => {
    const set = new Set<string>([...DEFAULT_FOLDERS, ...customFolders]);
    for (const item of items) {
      if (item.folder && item.folder.trim()) {
        set.add(item.folder.trim());
      }
    }
    return Array.from(set);
  }, [items, customFolders]);

  const handleAddFolder = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newFolderName.trim().slice(0, 60);
    if (!cleaned) return;
    if (!folders.includes(cleaned)) {
      const next = [...customFolders, cleaned];
      setCustomFolders(next);
      try {
        localStorage.setItem('huglies_custom_folders', JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
    }
    setActiveFolder(cleaned);
    setNewFolderName('');
    setShowNewFolder(false);
  };

  const filtered = items.filter((item) => {
    if (activeFolder !== 'ALL' && (item.folder || 'Workspace') !== activeFolder) return false;
    if (filter === 'starred' && !item.starred) return false;
    if (filter !== 'all' && filter !== 'starred' && item.type !== filter) return false;
    if (query.trim() && !item.title.toLowerCase().includes(query.trim().toLowerCase())) {
      return false;
    }
    return true;
  });

  const handleFilesDropOrSelect = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setIsUploading(true);
    try {
      for (const file of Array.from(files).slice(0, 8)) {
        const processed = await processUploadedFile(file);
        const payload = buildWorkspacePayloadFromUpload(processed);
        await onCreateItem(
          payload.type,
          payload.title,
          payload.docText,
          payload.fileMeta,
          payload.sheetCells,
        );
      }
    } finally {
      setIsUploading(false);
    }
  };

  const handleDownloadPreview = (item: WorkspaceItem) => {
    const content = item.docText || '';
    let href = '';
    let revoke = false;
    if (content.startsWith('data:')) {
      href = content;
    } else {
      const blob = new Blob([content], { type: item.fileMeta?.mimeType || 'text/plain;charset=utf-8' });
      href = URL.createObjectURL(blob);
      revoke = true;
    }
    const a = document.createElement('a');
    a.href = href;
    a.download = item.title || 'download';
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (revoke) setTimeout(() => URL.revokeObjectURL(href), 1000);
  };

  const commitRename = async (item: WorkspaceItem) => {
    const cleaned = renameDraft.trim().slice(0, 180);
    if (cleaned && cleaned !== item.title) {
      await onRenameItem(item, cleaned);
    }
    setRenamingId(null);
  };

  const renderIcon = (item: WorkspaceItem) => {
    if (item.type === 'doc') return <FileText className="w-4 h-4 text-black" />;
    if (item.type === 'sheet') return <Table2 className="w-4 h-4 text-black" />;
    if (item.type === 'slide') return <Layers className="w-4 h-4 text-black" />;
    if (item.fileMeta?.mimeType?.startsWith('image/')) {
      return <ImageIcon className="w-4 h-4 text-neutral-700" />;
    }
    return <FileCode2 className="w-4 h-4 text-neutral-600" />;
  };

  return (
    <div className="flex flex-col h-full bg-neutral-50 text-black">
      <div className="bg-white border-b border-neutral-200 px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <FolderOpen className="w-5 h-5 text-black" />
          <div>
            <h1 className="text-base font-semibold text-black font-display">Huglies Files</h1>
            <p className="text-xs text-neutral-500 tabular-nums">
              {items.length} total items across {folders.length} folders
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            onChange={(e) => {
              handleFilesDropOrSelect(e.target.files);
              e.target.value = '';
            }}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => setShowNewFolder((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-800 bg-neutral-100 rounded-lg hover:bg-neutral-200 cursor-pointer whitespace-nowrap shrink-0"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            New Folder
          </button>
          <button
            type="button"
            disabled={isUploading}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-800 bg-neutral-100 rounded-lg hover:bg-neutral-200 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {isUploading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Upload className="w-3.5 h-3.5" />
            )}
            {isUploading ? 'Uploading...' : 'Upload Files'}
          </button>
          <button
            type="button"
            onClick={() => onCreateItem('doc', 'Untitled Document')}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-black rounded-lg hover:bg-neutral-800 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Doc
          </button>
          <button
            type="button"
            onClick={() => onCreateItem('sheet', 'Untitled Spreadsheet')}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-black bg-white border border-neutral-300 rounded-lg hover:bg-neutral-100 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Sheet
          </button>
          <button
            type="button"
            onClick={() => onCreateItem('slide', 'Untitled Presentation')}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-black bg-white border border-neutral-300 rounded-lg hover:bg-neutral-100 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Slide
          </button>
        </div>
      </div>

      {showNewFolder && (
        <form
          onSubmit={handleAddFolder}
          className="px-6 py-2.5 bg-neutral-50 border-b border-neutral-200 flex items-center gap-2"
        >
          <Folder className="w-4 h-4 text-neutral-500" />
          <input
            type="text"
            autoFocus
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder="Enter folder name (e.g. Marketing, Q3 Planning)..."
            className="flex-1 max-w-xs px-3 py-1.5 text-xs bg-white border border-neutral-300 rounded-lg focus:outline-none focus:border-black"
          />
          <button
            type="submit"
            className="px-3 py-1.5 text-xs font-semibold text-white bg-black rounded-lg hover:bg-neutral-800 cursor-pointer"
          >
            Create Folder
          </button>
          <button
            type="button"
            onClick={() => setShowNewFolder(false)}
            className="p-1.5 text-neutral-500 hover:text-black cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </form>
      )}

      <div className="px-6 py-3 bg-white border-b border-neutral-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg overflow-x-auto">
          {(
            [
              ['all', 'All'],
              ['starred', 'Starred'],
              ['doc', 'Docs'],
              ['sheet', 'Sheets'],
              ['slide', 'Slides'],
              ['file', 'Files'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                filter === key
                  ? 'bg-black text-white'
                  : 'text-neutral-600 hover:text-black'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search workspace files..."
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-neutral-50 border border-neutral-200 rounded-lg focus:outline-none focus:border-black"
          />
        </div>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          handleFilesDropOrSelect(e.dataTransfer.files);
        }}
        className={`flex-1 overflow-y-auto p-6 flex flex-col lg:flex-row gap-6 transition-colors ${
          isDragging ? 'bg-neutral-100' : ''
        }`}
      >
        {/* Folders Sidebar */}
        <aside className="w-full lg:w-52 shrink-0 space-y-1">
          <div className="px-2 pb-1 text-[11px] font-semibold text-neutral-500 uppercase tracking-wider">
            Folders
          </div>
          <button
            type="button"
            onClick={() => setActiveFolder('ALL')}
            className={`w-full px-3 py-2 rounded-lg text-xs flex items-center justify-between cursor-pointer ${
              activeFolder === 'ALL'
                ? 'bg-black text-white font-semibold'
                : 'text-neutral-700 hover:bg-white'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              <FolderOpen className="w-3.5 h-3.5" />
              All Folders
            </span>
            <span className="font-mono text-[11px] tabular-nums opacity-75">{items.length}</span>
          </button>
          {folders.map((folderName) => {
            const count = items.filter((i) => (i.folder || 'Workspace') === folderName).length;
            const isSelected = activeFolder === folderName;
            return (
              <button
                key={folderName}
                type="button"
                onClick={() => setActiveFolder(folderName)}
                className={`w-full px-3 py-2 rounded-lg text-xs flex items-center justify-between cursor-pointer ${
                  isSelected
                    ? 'bg-black text-white font-semibold'
                    : 'text-neutral-700 hover:bg-white'
                }`}
              >
                <span className="inline-flex items-center gap-2 truncate">
                  <Folder className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{folderName}</span>
                </span>
                <span className="font-mono text-[11px] tabular-nums opacity-75">{count}</span>
              </button>
            );
          })}
        </aside>

        <div className="flex-1 min-w-0">
          {filtered.length === 0 ? (
            <div className="bg-white border border-neutral-200 rounded-xl p-10 text-center space-y-2">
              <p className="text-sm font-medium text-neutral-900">No matching files found</p>
              <p className="text-xs text-neutral-500">
                Create a new Doc, Sheet, Slide deck, or move existing files into this folder.
              </p>
            </div>
          ) : (
            <div className="bg-white border border-neutral-200 rounded-xl overflow-hidden">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-neutral-200 bg-neutral-50 text-neutral-600">
                    <th className="py-2.5 px-4 font-semibold">Name</th>
                    <th className="py-2.5 px-4 font-semibold">Type</th>
                    <th className="py-2.5 px-4 font-semibold">Folder</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((item) => {
                    const isRenaming = renamingId === item.id;
                    return (
                      <tr
                        key={item.id}
                        onClick={() => {
                          if (isRenaming) return;
                          if (item.type === 'file') {
                            setPreviewFile(item);
                          } else {
                            onOpenItem(item);
                          }
                        }}
                        className="border-b last:border-b-0 border-neutral-100 hover:bg-neutral-50 cursor-pointer"
                      >
                        <td className="py-3 px-4 font-medium text-black">
                          {isRenaming ? (
                            <div
                              className="flex items-center gap-1.5"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="text"
                                autoFocus
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') commitRename(item);
                                  if (e.key === 'Escape') setRenamingId(null);
                                }}
                                className="px-2 py-1 text-xs bg-white border border-black rounded focus:outline-none w-52"
                              />
                              <button
                                type="button"
                                onClick={() => commitRename(item)}
                                className="p-1 text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setRenamingId(null)}
                                className="p-1 text-neutral-500 hover:bg-neutral-200 rounded cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2.5">
                              {renderIcon(item)}
                              <span className="truncate max-w-xs">{item.title}</span>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-neutral-600 capitalize">{item.type}</td>
                        <td className="py-3 px-4" onClick={(e) => e.stopPropagation()}>
                          <select
                            value={item.folder || 'Workspace'}
                            onChange={(e) => onMoveFolder(item, e.target.value)}
                            aria-label={`Folder for ${item.title}`}
                            className="px-2 py-1 text-[11px] bg-neutral-50 border border-neutral-200 rounded text-neutral-700 focus:outline-none focus:border-black cursor-pointer"
                          >
                            {folders.map((f) => (
                              <option key={f} value={f}>
                                {f}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-3 px-4 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingId(item.id);
                                setRenameDraft(item.title);
                              }}
                              className="p-1.5 rounded hover:bg-neutral-200 text-neutral-600 cursor-pointer"
                              title="Rename"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDuplicateItem(item)}
                              className="p-1.5 rounded hover:bg-neutral-200 text-neutral-600 cursor-pointer"
                              title="Duplicate"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onToggleStar(item)}
                              className="p-1.5 rounded hover:bg-neutral-200 text-neutral-600 cursor-pointer"
                              title="Toggle star"
                            >
                              <Star
                                className={`w-3.5 h-3.5 ${
                                  item.starred ? 'fill-black text-black' : ''
                                }`}
                              />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteItem(item.id)}
                              className="p-1.5 rounded hover:bg-neutral-200 text-neutral-500 hover:text-black cursor-pointer"
                              title="Delete item"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {previewFile && (
          <div className="w-96 shrink-0 bg-white border border-neutral-200 rounded-xl p-4 flex flex-col">
            <div className="flex items-center justify-between border-b border-neutral-200 pb-3 mb-3 gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-black truncate">{previewFile.title}</h3>
                <p className="text-[11px] text-neutral-500 truncate">
                  {previewFile.fileMeta?.mimeType || 'text/plain'}
                  {typeof previewFile.fileMeta?.sizeBytes === 'number'
                    ? ` · ${formatFileSize(previewFile.fileMeta.sizeBytes)}`
                    : ''}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDownloadPreview(previewFile)}
                  title="Download file"
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-black bg-neutral-100 hover:bg-neutral-200 rounded cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewFile(null)}
                  className="text-xs text-neutral-500 hover:text-black cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
            {previewFile.fileMeta?.mimeType?.startsWith('image/') &&
            previewFile.docText?.startsWith('data:image/') ? (
              <div className="flex-1 overflow-auto flex items-center justify-center bg-neutral-50 border border-neutral-200 rounded-lg p-3">
                <img
                  src={previewFile.docText}
                  alt={previewFile.title}
                  className="max-h-80 w-auto object-contain rounded"
                />
              </div>
            ) : previewFile.docText?.startsWith('data:') ? (
              <div className="flex-1 flex flex-col items-center justify-center gap-3 bg-neutral-50 border border-neutral-200 rounded-lg p-6 text-center">
                <FileCode2 className="w-8 h-8 text-neutral-500" />
                <p className="text-xs text-neutral-600">
                  Binary asset ready ({previewFile.fileMeta?.summary || 'Uploaded file'}).
                </p>
                <button
                  type="button"
                  onClick={() => handleDownloadPreview(previewFile)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-black rounded-lg hover:bg-neutral-800 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download File
                </button>
              </div>
            ) : (
              <pre className="flex-1 overflow-auto text-xs font-mono text-neutral-800 bg-neutral-50 border border-neutral-200 rounded-lg p-3 whitespace-pre-wrap">
                {previewFile.docText || '(Empty file)'}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
