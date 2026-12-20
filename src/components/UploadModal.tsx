import { useMemo, useRef, useState } from 'react';
import {
  Check,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Folder,
  Image as ImageIcon,
  Layers,
  Loader2,
  Plus,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import {
  buildWorkspacePayloadFromUpload,
  formatFileSize,
  processUploadedFile,
  type ProcessedUploadFile,
  type SuggestedImportMode,
} from '../lib/fileUpload';
import type { SlideItem, WorkspaceAppId, WorkspaceItem, WorkspaceItemType } from '../types/workspace';

interface UploadModalProps {
  existingItems: WorkspaceItem[];
  onClose: () => void;
  onUploadItem: (
    type: WorkspaceItemType,
    title: string,
    content: string,
    fileMeta: WorkspaceItem['fileMeta'],
    customCells: Record<string, string>,
    customSlides?: SlideItem[],
    opts?: { folder?: string; stayInCurrentApp?: boolean },
  ) => Promise<void>;
  onQuickCreate: (type: WorkspaceItemType | 'video', title?: string) => void;
  onNavigateApp: (app: WorkspaceAppId) => void;
}

const DEFAULT_FOLDERS = ['Workspace', 'Finance', 'Presentations'];

function loadAvailableFolders(items: WorkspaceItem[]): string[] {
  const set = new Set<string>(DEFAULT_FOLDERS);
  try {
    const raw = localStorage.getItem('huglies_custom_folders');
    if (raw) {
      const parsed = JSON.parse(raw) as string[];
      if (Array.isArray(parsed)) {
        for (const f of parsed) {
          if (typeof f === 'string' && f.trim()) set.add(f.trim());
        }
      }
    }
  } catch {
    // Ignore storage error
  }
  for (const item of items) {
    if (item.folder && item.folder.trim()) set.add(item.folder.trim());
  }
  return Array.from(set);
}

export function UploadModal({
  existingItems,
  onClose,
  onUploadItem,
  onQuickCreate,
  onNavigateApp,
}: UploadModalProps) {
  const folders = useMemo(() => loadAvailableFolders(existingItems), [existingItems]);
  const [targetFolder, setTargetFolder] = useState<string>('Workspace');
  const [queue, setQueue] = useState<ProcessedUploadFile[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isPreparing, setIsPreparing] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadedCount, setUploadedCount] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleFilesSelected = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    setErrorMsg('');
    setIsPreparing(true);
    try {
      const list = Array.from(files).slice(0, 10);
      const processed = await Promise.all(list.map((f) => processUploadedFile(f)));
      setQueue((prev) => [...prev, ...processed].slice(0, 12));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to prepare selected file(s).');
    } finally {
      setIsPreparing(false);
    }
  };

  const updateItemMode = (id: string, mode: SuggestedImportMode) => {
    setQueue((prev) => prev.map((q) => (q.id === id ? { ...q, selectedMode: mode } : q)));
  };

  const handleUploadAll = async () => {
    if (queue.length === 0 || isUploading) return;
    setErrorMsg('');
    setIsUploading(true);
    setUploadedCount(0);

    try {
      const stayInCurrentApp = queue.length > 1;
      for (const item of queue) {
        const payload = buildWorkspacePayloadFromUpload(item);
        await onUploadItem(
          payload.type,
          payload.title,
          payload.docText,
          payload.fileMeta,
          payload.sheetCells,
          undefined,
          { folder: targetFolder, stayInCurrentApp },
        );
        setUploadedCount((n) => n + 1);
      }

      if (queue.length > 1) {
        onNavigateApp('files');
      } else if (queue[0]?.selectedMode === 'file') {
        onNavigateApp('files');
      }
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save uploaded files.');
    } finally {
      setIsUploading(false);
    }
  };

  const renderThumb = (item: ProcessedUploadFile) => {
    if (item.previewImageUrl) {
      return (
        <img
          src={item.previewImageUrl}
          alt={item.originalName}
          className="w-10 h-10 rounded-lg object-cover border border-neutral-200 shrink-0 bg-neutral-100"
        />
      );
    }
    const Icon =
      item.kind === 'csv'
        ? FileSpreadsheet
        : item.kind === 'markdown' || item.kind === 'text'
        ? FileText
        : item.kind === 'image'
        ? ImageIcon
        : FileCode2;
    return (
      <div className="w-10 h-10 rounded-lg bg-neutral-100 border border-neutral-200 flex items-center justify-center shrink-0">
        <Icon className="w-4 h-4 text-neutral-700" />
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-xl bg-white border border-neutral-200 rounded-2xl shadow-xl overflow-hidden text-black">
        {/* Header */}
        <div className="px-5 py-4 border-b border-neutral-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-black text-white flex items-center justify-center">
              <Plus className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-black font-display">Upload & Add to Workspace</h2>
              <p className="text-[11px] text-neutral-500">
                Upload images, documents, CSV tables, code, or start a new file
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close upload dialog"
            className="p-1.5 text-neutral-500 hover:text-black hover:bg-neutral-100 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {errorMsg && (
            <div className="px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              {errorMsg}
            </div>
          )}

          {/* Drag & Drop Target */}
          <input
            ref={inputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              handleFilesSelected(e.target.files);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              handleFilesSelected(e.dataTransfer.files);
            }}
            className={`w-full border border-dashed rounded-xl p-6 flex flex-col items-center justify-center gap-2 text-center transition-colors cursor-pointer ${
              isDragging
                ? 'border-black bg-neutral-100'
                : 'border-neutral-300 bg-neutral-50/70 hover:border-black hover:bg-neutral-50'
            }`}
          >
            <div className="w-10 h-10 rounded-xl bg-white border border-neutral-200 flex items-center justify-center">
              {isPreparing ? (
                <Loader2 className="w-5 h-5 text-black animate-spin" />
              ) : (
                <Upload className="w-5 h-5 text-black" />
              )}
            </div>
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-black">
                {isPreparing ? 'Preparing files...' : 'Drop files here or click to browse'}
              </p>
              <p className="text-[11px] text-neutral-500">
                Supports PNG, JPEG, WebP, SVG, CSV, Markdown, TXT, JSON, Code, and PDF
              </p>
            </div>
          </button>

          {/* Queue List */}
          {queue.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-black">
                  Ready to Upload ({queue.length})
                </span>
                <div className="flex items-center gap-2 text-xs">
                  <Folder className="w-3.5 h-3.5 text-neutral-500" />
                  <select
                    value={targetFolder}
                    onChange={(e) => setTargetFolder(e.target.value)}
                    aria-label="Destination folder"
                    className="px-2 py-1 text-xs bg-white border border-neutral-200 rounded-lg focus:outline-none focus:border-black"
                  >
                    {folders.map((f) => (
                      <option key={f} value={f}>
                        Folder: {f}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="border border-neutral-200 rounded-xl divide-y divide-neutral-100 bg-white">
                {queue.map((item) => (
                  <div key={item.id} className="p-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {renderThumb(item)}
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-black truncate">
                          {item.originalName}
                        </p>
                        <p className="text-[11px] text-neutral-500 tabular-nums truncate">
                          {formatFileSize(item.sizeBytes)} · {item.summary}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {item.supportedModes.length > 1 ? (
                        <select
                          value={item.selectedMode}
                          onChange={(e) =>
                            updateItemMode(item.id, e.target.value as SuggestedImportMode)
                          }
                          aria-label={`Import mode for ${item.originalName}`}
                          className="px-2 py-1 text-[11px] font-medium bg-neutral-50 border border-neutral-200 rounded-md focus:outline-none focus:border-black"
                        >
                          {item.supportedModes.map((m) => (
                            <option key={m} value={m}>
                              {m === 'sheet'
                                ? 'Import as Sheet'
                                : m === 'doc'
                                ? 'Import as Doc'
                                : 'Save as File'}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-[11px] text-neutral-500 px-2">File</span>
                      )}

                      <button
                        type="button"
                        disabled={isUploading}
                        onClick={() => setQueue((prev) => prev.filter((q) => q.id !== item.id))}
                        title="Remove from upload queue"
                        className="p-1.5 text-neutral-400 hover:text-black rounded cursor-pointer disabled:opacity-40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={isUploading}
                  onClick={() => setQueue([])}
                  className="px-3 py-2 text-xs font-medium text-neutral-600 hover:text-black cursor-pointer"
                >
                  Clear
                </button>
                <button
                  type="button"
                  disabled={isUploading}
                  onClick={handleUploadAll}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-black hover:bg-neutral-800 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {isUploading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Uploading ({uploadedCount}/{queue.length})...
                    </>
                  ) : (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Upload {queue.length === 1 ? 'File' : `${queue.length} Files`}
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Quick Create Row */}
          <div className="pt-3 border-t border-neutral-200 space-y-2">
            <p className="text-[11px] font-semibold text-neutral-500 uppercase tracking-wider">
              Or Create New
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => {
                  onQuickCreate('doc', 'Untitled Document');
                  onClose();
                }}
                className="flex items-center gap-2 px-3 py-2 text-xs font-medium bg-neutral-50 hover:bg-neutral-100 border border-neutral-200 rounded-lg cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5 text-black" />
                New Doc
              </button>
              <button
                type="button"
                onClick={() => {
                  onQuickCreate('sheet', 'Untitled Spreadsheet');
                  onClose();
                }}
                className="flex items-center gap-2 px-3 py-2 text-xs font-medium bg-neutral-50 hover:bg-neutral-100 border border-neutral-200 rounded-lg cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-black" />
                New Sheet
              </button>
              <button
                type="button"
                onClick={() => {
                  onQuickCreate('slide', 'Untitled Presentation');
                  onClose();
                }}
                className="flex items-center gap-2 px-3 py-2 text-xs font-medium bg-neutral-50 hover:bg-neutral-100 border border-neutral-200 rounded-lg cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5 text-black" />
                New Deck
              </button>
              <button
                type="button"
                onClick={() => {
                  onQuickCreate('video');
                  onClose();
                }}
                className="flex items-center gap-2 px-3 py-2 text-xs font-medium bg-neutral-50 hover:bg-neutral-100 border border-neutral-200 rounded-lg cursor-pointer"
              >
                <Video className="w-3.5 h-3.5 text-black" />
                Video Studio
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
