import { useEffect, useRef, useState } from 'react';
import {
  Bold,
  Code,
  Columns2,
  Download,
  Edit3,
  Eye,
  Heading1,
  Heading2,
  History,
  Italic,
  Layers,
  List,
  Plus,
  Printer,
  Quote,
  RotateCcw,
  Save,
  Share2,
  Star,
  Video,
  X,
} from 'lucide-react';
import { MarkdownPreview } from '../MarkdownPreview';
import type { WorkspaceItem } from '../../types/workspace';

interface DocRevision {
  id: string;
  savedAt: string;
  title: string;
  content: string;
  words: number;
}

function loadRevisions(docId: string): DocRevision[] {
  try {
    const raw = localStorage.getItem(`huglies_doc_rev_${docId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as DocRevision[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveRevisions(docId: string, list: DocRevision[]) {
  try {
    localStorage.setItem(`huglies_doc_rev_${docId}`, JSON.stringify(list.slice(0, 12)));
  } catch {
    // Ignore storage quota errors
  }
}

interface DocsEditorProps {
  items: WorkspaceItem[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onCreate: (title?: string) => Promise<void>;
  onSave: (id: string, patch: Partial<WorkspaceItem>) => Promise<void>;
  onConvertToSlides?: (title: string, content: string) => void;
  onConvertToVideo?: (title: string, content: string) => void;
  onShare?: (item: WorkspaceItem, currentTitle: string, currentContent: string) => void;
}

export function DocsEditor({
  items,
  activeId,
  onSelect,
  onCreate,
  onSave,
  onConvertToSlides,
  onConvertToVideo,
  onShare,
}: DocsEditorProps) {
  const docs = items.filter((item) => item.type === 'doc');
  const activeDoc = docs.find((d) => d.id === activeId) || docs[0] || null;

  const [title, setTitle] = useState(activeDoc?.title || '');
  const [content, setContent] = useState(activeDoc?.docText || '');
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [viewMode, setViewMode] = useState<'edit' | 'split' | 'preview'>('edit');
  const [showHistory, setShowHistory] = useState(false);
  const [revisions, setRevisions] = useState<DocRevision[]>([]);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setTitle(activeDoc?.title || '');
    setContent(activeDoc?.docText || '');
    setDirty(false);
    if (activeDoc?.id) {
      setRevisions(loadRevisions(activeDoc.id));
    } else {
      setRevisions([]);
    }
  }, [activeDoc?.id, activeDoc?.title, activeDoc?.docText]);

  const recordRevision = (docId: string, snapTitle: string, snapContent: string) => {
    const existing = loadRevisions(docId);
    if (existing[0] && existing[0].content === snapContent && existing[0].title === snapTitle) {
      return;
    }
    const words = snapContent.trim() ? snapContent.trim().split(/\s+/).length : 0;
    const next: DocRevision[] = [
      {
        id: `rev_${Date.now()}`,
        savedAt: new Date().toLocaleString([], {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }),
        title: snapTitle.trim() || 'Untitled Document',
        content: snapContent,
        words,
      },
      ...existing,
    ].slice(0, 12);
    saveRevisions(docId, next);
    setRevisions(next);
  };

  const handleSave = async () => {
    if (!activeDoc) return;
    setSaving(true);
    try {
      const nextTitle = title.trim() || 'Untitled Document';
      await onSave(activeDoc.id, {
        title: nextTitle,
        docText: content,
      });
      recordRevision(activeDoc.id, nextTitle, content);
      setDirty(false);
    } finally {
      setSaving(false);
    }
  };

  const insertFormatting = (prefix: string, suffix = '') => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = content.slice(start, end) || 'text';
    const next = content.slice(0, start) + prefix + selected + suffix + content.slice(end);
    setContent(next);
    setDirty(true);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + prefix.length, start + prefix.length + selected.length);
    });
  };

  const handleExport = () => {
    if (!activeDoc) return;
    const blob = new Blob([`# ${title}\n\n${content}`], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(title || 'document').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePrintPdf = () => {
    window.print();
  };

  const wordCount = content.trim() ? content.trim().split(/\s+/).length : 0;
  const charCount = content.length;

  return (
    <div className="flex h-full bg-neutral-50 text-black">
      <aside className="w-60 shrink-0 bg-white border-r border-neutral-200 flex flex-col print:hidden">
        <div className="p-3.5 border-b border-neutral-200 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-neutral-800">Documents</span>
          <button
            type="button"
            onClick={() => onCreate()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-black rounded-md hover:bg-neutral-800 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            New Doc
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {docs.length === 0 ? (
            <p className="text-xs text-neutral-500 p-3">No documents yet. Create one to start writing.</p>
          ) : (
            docs.map((docItem) => (
              <button
                key={docItem.id}
                type="button"
                onClick={() => onSelect(docItem.id)}
                className={`w-full text-left px-3 py-2 rounded-lg text-xs transition-colors cursor-pointer ${
                  activeDoc?.id === docItem.id
                    ? 'bg-black text-white font-semibold'
                    : 'text-neutral-700 hover:bg-neutral-100'
                }`}
              >
                <div className="truncate">{docItem.title}</div>
                <div
                  className={`text-[11px] truncate mt-0.5 ${
                    activeDoc?.id === docItem.id ? 'text-neutral-300' : 'text-neutral-500'
                  }`}
                >
                  {docItem.folder}
                </div>
              </button>
            ))
          )}
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        {!activeDoc ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <p className="text-sm font-medium text-neutral-800">No document selected</p>
            <button
              type="button"
              onClick={() => onCreate('Untitled Document')}
              className="px-4 py-2 text-xs font-semibold text-white bg-black rounded-lg hover:bg-neutral-800 cursor-pointer"
            >
              Create First Document
            </button>
          </div>
        ) : (
          <>
            <div className="bg-white border-b border-neutral-200 px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 print:hidden">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <input
                  type="text"
                  value={title}
                  maxLength={180}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    setDirty(true);
                  }}
                  aria-label="Document title"
                  className="text-base font-semibold text-black bg-transparent border border-transparent hover:border-neutral-200 focus:border-black focus:outline-none rounded-md px-2 py-1 min-w-0 w-full max-w-md"
                />
                <button
                  type="button"
                  onClick={() => onSave(activeDoc.id, { starred: !activeDoc.starred })}
                  title={activeDoc.starred ? 'Unstar document' : 'Star document'}
                  className="p-1.5 rounded-md hover:bg-neutral-100 text-neutral-600 cursor-pointer shrink-0"
                >
                  <Star
                    className={`w-4 h-4 ${
                      activeDoc.starred ? 'fill-black text-black' : ''
                    }`}
                  />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <span className="text-xs text-neutral-500 tabular-nums whitespace-nowrap">
                  {wordCount} words · {charCount} chars
                </span>
                {onConvertToSlides && (
                  <button
                    type="button"
                    onClick={() => onConvertToSlides(title, content)}
                    title="Turn this document into a Slides presentation"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-neutral-800 bg-neutral-100 rounded-lg hover:bg-neutral-200 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    To Slides
                  </button>
                )}
                {onConvertToVideo && (
                  <button
                    type="button"
                    onClick={() => onConvertToVideo(title, content)}
                    title="Turn this document into a Video storyboard"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-neutral-800 bg-neutral-100 rounded-lg hover:bg-neutral-200 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Video className="w-3.5 h-3.5" />
                    To Video
                  </button>
                )}
                {onShare && (
                  <button
                    type="button"
                    onClick={() => onShare(activeDoc, title, content)}
                    title="Share read-only snapshot link"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-neutral-800 bg-neutral-100 rounded-lg hover:bg-neutral-200 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    Share
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowHistory((v) => !v)}
                  title="Version snapshots"
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap shrink-0 ${
                    showHistory
                      ? 'bg-black text-white'
                      : 'text-neutral-800 bg-neutral-100 hover:bg-neutral-200'
                  }`}
                >
                  <History className="w-3.5 h-3.5" />
                  History
                </button>
                <button
                  type="button"
                  onClick={handlePrintPdf}
                  title="Print or Save as PDF"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-neutral-800 bg-neutral-100 rounded-lg hover:bg-neutral-200 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Printer className="w-3.5 h-3.5" />
                  PDF
                </button>
                <button
                  type="button"
                  onClick={handleExport}
                  title="Download Markdown"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-neutral-800 bg-neutral-100 rounded-lg hover:bg-neutral-200 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  .md
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-black rounded-lg hover:bg-neutral-800 disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? 'Saving...' : dirty ? 'Save Changes' : 'Saved'}
                </button>
              </div>
            </div>

            <div className="bg-white border-b border-neutral-200 px-5 py-1.5 flex items-center justify-between gap-3 overflow-x-auto print:hidden">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => insertFormatting('# ')}
                  title="Heading 1"
                  className="p-1.5 rounded hover:bg-neutral-100 text-neutral-800 cursor-pointer"
                >
                  <Heading1 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => insertFormatting('## ')}
                  title="Heading 2"
                  className="p-1.5 rounded hover:bg-neutral-100 text-neutral-800 cursor-pointer"
                >
                  <Heading2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => insertFormatting('**', '**')}
                  title="Bold"
                  className="p-1.5 rounded hover:bg-neutral-100 text-neutral-800 cursor-pointer"
                >
                  <Bold className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => insertFormatting('_', '_')}
                  title="Italic"
                  className="p-1.5 rounded hover:bg-neutral-100 text-neutral-800 cursor-pointer"
                >
                  <Italic className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => insertFormatting('- ')}
                  title="Bullet List"
                  className="p-1.5 rounded hover:bg-neutral-100 text-neutral-800 cursor-pointer"
                >
                  <List className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => insertFormatting('> ')}
                  title="Blockquote"
                  className="p-1.5 rounded hover:bg-neutral-100 text-neutral-800 cursor-pointer"
                >
                  <Quote className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => insertFormatting('`', '`')}
                  title="Inline Code"
                  className="p-1.5 rounded hover:bg-neutral-100 text-neutral-800 cursor-pointer"
                >
                  <Code className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-1 p-0.5 bg-neutral-100 rounded-lg shrink-0">
                {(
                  [
                    { id: 'edit', label: 'Edit', icon: Edit3 },
                    { id: 'split', label: 'Split', icon: Columns2 },
                    { id: 'preview', label: 'Preview', icon: Eye },
                  ] as const
                ).map((mode) => {
                  const Icon = mode.icon;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setViewMode(mode.id)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer whitespace-nowrap ${
                        viewMode === mode.id
                          ? 'bg-white text-black shadow-sm'
                          : 'text-neutral-600 hover:text-black'
                      }`}
                    >
                      <Icon className="w-3 h-3" />
                      {mode.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex-1 flex min-h-0 overflow-hidden">
              <div className="flex-1 overflow-y-auto p-6 lg:p-10 print:p-0 print:overflow-visible">
                {viewMode === 'edit' && (
                  <div className="max-w-3xl mx-auto bg-white border border-neutral-200 rounded-xl p-8 lg:p-12 min-h-[680px] print:hidden">
                    <textarea
                      ref={textareaRef}
                      value={content}
                      onChange={(e) => {
                        setContent(e.target.value);
                        setDirty(true);
                      }}
                      placeholder="Start writing or ask Huglies AI on the right to draft, summarize, or structure this document..."
                      className="w-full min-h-[600px] resize-none text-[15px] leading-relaxed text-neutral-900 bg-transparent focus:outline-none"
                    />
                  </div>
                )}

                {viewMode === 'split' && (
                  <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-2 gap-6 print:hidden">
                    <div className="bg-white border border-neutral-200 rounded-xl p-6 lg:p-8 min-h-[680px]">
                      <textarea
                        ref={textareaRef}
                        value={content}
                        onChange={(e) => {
                          setContent(e.target.value);
                          setDirty(true);
                        }}
                        placeholder="Write Markdown on the left, preview rendered output on the right..."
                        className="w-full min-h-[600px] resize-none text-[14px] font-mono leading-relaxed text-neutral-900 bg-transparent focus:outline-none"
                      />
                    </div>
                    <div className="bg-white border border-neutral-200 rounded-xl p-6 lg:p-8 min-h-[680px]">
                      <MarkdownPreview title={title} content={content} />
                    </div>
                  </div>
                )}

                {viewMode === 'preview' && (
                  <div className="max-w-3xl mx-auto bg-white border border-neutral-200 rounded-xl p-8 lg:p-12 min-h-[680px] print:hidden">
                    <MarkdownPreview title={title} content={content} />
                  </div>
                )}

                {/* Dedicated Printable / PDF View */}
                <div className="hidden print:block p-8 bg-white text-black">
                  <MarkdownPreview title={title} content={content} />
                </div>
              </div>

              {showHistory && (
                <aside className="w-72 shrink-0 bg-white border-l border-neutral-200 flex flex-col print:hidden">
                  <div className="px-4 py-3 border-b border-neutral-200 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-black">Revision History</span>
                    <button
                      type="button"
                      onClick={() => setShowHistory(false)}
                      className="p-1 text-neutral-400 hover:text-black cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="p-3 border-b border-neutral-100">
                    <button
                      type="button"
                      onClick={() => recordRevision(activeDoc.id, title, content)}
                      className="w-full px-3 py-1.5 text-xs font-medium text-black bg-neutral-100 hover:bg-neutral-200 rounded-lg cursor-pointer"
                    >
                      Save Snapshot Now
                    </button>
                  </div>
                  <div className="flex-1 overflow-y-auto p-3 space-y-2">
                    {revisions.length === 0 ? (
                      <p className="text-xs text-neutral-500 text-center py-6">
                        Snapshots are saved automatically when you save changes.
                      </p>
                    ) : (
                      revisions.map((rev) => (
                        <div
                          key={rev.id}
                          className="p-3 bg-neutral-50 border border-neutral-200 rounded-xl space-y-2"
                        >
                          <div className="flex items-center justify-between text-[11px] text-neutral-500 font-mono tabular-nums">
                            <span>{rev.savedAt}</span>
                            <span>{rev.words}w</span>
                          </div>
                          <div className="text-xs font-medium text-black truncate">{rev.title}</div>
                          <p className="text-[11px] text-neutral-600 line-clamp-2">
                            {rev.content || '(Empty document)'}
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              setTitle(rev.title);
                              setContent(rev.content);
                              setDirty(true);
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-black hover:underline cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Restore Version
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </aside>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
