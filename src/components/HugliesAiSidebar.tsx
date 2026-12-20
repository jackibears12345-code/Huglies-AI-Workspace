import { useEffect, useMemo, useRef, useState } from 'react';
import { AtSign, FileText, Layers, Loader2, Plus, Send, Sparkles, Table2, X } from 'lucide-react';
import { authedFetch } from '../lib/api';
import { buildWorkspacePayloadFromUpload, processUploadedFile } from '../lib/fileUpload';
import { evaluateCell } from '../lib/formulas';
import { AI_TIERS, getAiTierOption, getPlanDefinition } from '../lib/plans';
import type {
  AiTier,
  PlanTier,
  SlideItem,
  WorkspaceAppId,
  WorkspaceItem,
  WorkspaceItemType,
} from '../types/workspace';

export interface WorkspaceAiAction {
  reply: string;
  actionType: 'none' | 'update_doc' | 'update_sheet' | 'update_slides' | 'create_item';
  newItemType?: 'doc' | 'sheet' | 'slide' | 'file';
  title?: string;
  docMode?: 'replace' | 'append';
  docContent?: string;
  sheetCells?: Array<{ cell: string; value: string }>;
  slidesMode?: 'replace' | 'append';
  slides?: Array<Omit<SlideItem, 'id'>>;
}

interface HugliesAiSidebarProps {
  widthPx?: number;
  activeApp: WorkspaceAppId;
  activeItem: WorkspaceItem | null;
  allItems: WorkspaceItem[];
  currentPlan: PlanTier;
  credits: number;
  onConsumeCredits: (amount: number, aiTier?: AiTier) => Promise<void>;
  onOpenPlans: () => void;
  onApplyAction: (action: WorkspaceAiAction) => Promise<void>;
  onNavigateApp?: (app: WorkspaceAppId) => void;
  onClose?: () => void;
  queuedPrompt?: { id: number; text: string } | null;
  onQueuedPromptHandled?: () => void;
  onUploadLocalFile?: (
    type: WorkspaceItemType,
    title: string,
    content: string,
    fileMeta: WorkspaceItem['fileMeta'],
    sheetCells: Record<string, string>,
  ) => Promise<WorkspaceItem | null>;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  applied?: string;
  targetApp?: WorkspaceAppId;
  actionLabel?: string;
}

export function HugliesAiSidebar({
  widthPx = 360,
  activeApp,
  activeItem,
  allItems,
  currentPlan,
  credits,
  onConsumeCredits,
  onOpenPlans,
  onApplyAction,
  onNavigateApp,
  onClose,
  queuedPrompt,
  onQueuedPromptHandled,
  onUploadLocalFile,
}: HugliesAiSidebarProps) {
  const [prompt, setPrompt] = useState('');
  const [aiTier, setAiTier] = useState<AiTier>('lite');
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [referencedIds, setReferencedIds] = useState<string[]>([]);
  const [uploadedCache, setUploadedCache] = useState<Record<string, WorkspaceItem>>({});
  const [showPicker, setShowPicker] = useState(false);
  const [mentionFilter, setMentionFilter] = useState<string | null>(null);
  const lastHandledPromptId = useRef<number | null>(null);
  const localFileInputRef = useRef<HTMLInputElement | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Huglies AI is connected to your active workspace. Ask me to draft a doc, populate a spreadsheet with formulas, generate a slide deck, or type @ to pull in another file.',
    },
  ]);

  const planDef = getPlanDefinition(currentPlan);

  const referencedItems = useMemo(
    () =>
      referencedIds
        .map((id) => allItems.find((i) => i.id === id) || uploadedCache[id])
        .filter((x): x is WorkspaceItem => Boolean(x)),
    [referencedIds, allItems, uploadedCache],
  );

  const pickerCandidates = useMemo(() => {
    const q = (mentionFilter || '').trim().toLowerCase();
    return allItems
      .filter((i) => i.id !== activeItem?.id && !referencedIds.includes(i.id))
      .filter((i) => !q || i.title.toLowerCase().includes(q) || i.type.toLowerCase().includes(q))
      .slice(0, 6);
  }, [allItems, activeItem?.id, referencedIds, mentionFilter]);

  const handleAttachMention = (item: WorkspaceItem) => {
    setReferencedIds((prev) =>
      prev.includes(item.id) || prev.length >= 3 ? prev : [...prev, item.id],
    );
    if (mentionFilter !== null) {
      setPrompt((prev) => prev.replace(/@[^\s@]*$/, `@${item.title} `));
    }
    setMentionFilter(null);
    setShowPicker(false);
  };

  const handleUploadFromSidebar = async (files: FileList | null) => {
    if (!files || files.length === 0 || !onUploadLocalFile) return;
    setUploading(true);
    try {
      for (const file of Array.from(files).slice(0, 3)) {
        const processed = await processUploadedFile(file);
        const payload = buildWorkspacePayloadFromUpload(processed);
        const created = await onUploadLocalFile(
          payload.type,
          payload.title,
          payload.docText,
          payload.fileMeta,
          payload.sheetCells,
        );
        if (created) {
          setUploadedCache((prev) => ({ ...prev, [created.id]: created }));
          setReferencedIds((prev) =>
            prev.includes(created.id) || prev.length >= 3 ? prev : [...prev, created.id],
          );
        }
      }
    } finally {
      setUploading(false);
    }
  };

  const suggestions =
    activeApp === 'docs'
      ? ['Expand this document with an action plan', 'Summarize key points at the top']
      : activeApp === 'sheets'
      ? ['Add Q2 forecast column with growth formulas', 'Create a SaaS monthly KPI table']
      : activeApp === 'slides'
      ? ['Create a 4-slide product roadmap deck', 'Add a metrics summary slide']
      : ['Create a new launch checklist Doc', 'Summarize all workspace files'];

  const handleSend = async (customPrompt?: string) => {
    const q = (customPrompt ?? prompt).trim();
    if (!q || loading) return;

    const tierOpt = getAiTierOption(aiTier);
    if (tierOpt.proRequired && !planDef.allowsEliteModels) {
      onOpenPlans();
      return;
    }
    if (credits < tierOpt.creditCost) {
      setMessages((prev) => [
        ...prev,
        {
          id: `c-${Date.now()}`,
          role: 'assistant',
          text: `You need ${tierOpt.creditCost} credit(s) for ${tierOpt.label}. Switch or reset your plan to add monthly credits.`,
        },
      ]);
      onOpenPlans();
      return;
    }

    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: 'user', text: q };
    setMessages((prev) => [...prev, userMsg]);
    if (!customPrompt) setPrompt('');
    setMentionFilter(null);
    setShowPicker(false);
    setLoading(true);

    const serializedReferencedFiles = referencedItems.map((ref) => {
      if (ref.type === 'sheet') {
        const evalMap: Record<string, string> = {};
        for (const [k, v] of Object.entries(ref.sheetCells || {}).slice(0, 80)) {
          evalMap[k] = `${v} (=${evaluateCell(k, ref.sheetCells || {})})`;
        }
        return { title: ref.title, type: ref.type, sheetCells: evalMap };
      }
      if (ref.type === 'slide') {
        return { title: ref.title, type: ref.type, slides: (ref.slides || []).slice(0, 15) };
      }
      return {
        title: ref.title,
        type: ref.type,
        docText: (ref.docText || '').slice(0, 8000),
      };
    });

    try {
      const result = await authedFetch<WorkspaceAiAction>('/api/ai/workspace', {
        method: 'POST',
        body: JSON.stringify({
          appType: activeApp === 'docs' ? 'doc' : activeApp === 'sheets' ? 'sheet' : activeApp === 'slides' ? 'slide' : 'general',
          prompt: q,
          aiTier,
          context: {
            activeTitle: activeItem?.title || null,
            activeType: activeItem?.type || null,
            docText: activeItem?.docText?.slice(0, 12000) || '',
            sheetCells: activeItem?.sheetCells || {},
            slides: activeItem?.slides || [],
            referencedFiles: serializedReferencedFiles,
            workspaceInventory: allItems.slice(0, 20).map((i) => ({ type: i.type, title: i.title })),
          },
        }),
      });

      await onConsumeCredits(tierOpt.creditCost, aiTier);

      let appliedLabel = '';
      let targetApp: WorkspaceAppId | undefined;
      let actionLabel = '';

      if (result.actionType && result.actionType !== 'none') {
        await onApplyAction(result);
        if (result.actionType === 'update_doc' || (result.actionType === 'create_item' && result.newItemType === 'doc')) {
          appliedLabel = 'Updated document';
          targetApp = 'docs';
          actionLabel = 'Go to Document';
        } else if (result.actionType === 'update_sheet' || (result.actionType === 'create_item' && result.newItemType === 'sheet')) {
          appliedLabel = 'Updated spreadsheet';
          targetApp = 'sheets';
          actionLabel = 'Go to Spreadsheet';
        } else if (result.actionType === 'update_slides' || (result.actionType === 'create_item' && result.newItemType === 'slide')) {
          appliedLabel = 'Updated slide deck';
          targetApp = 'slides';
          actionLabel = 'Go to Presentation';
        } else if (result.actionType === 'create_item' && result.newItemType === 'file') {
          appliedLabel = 'Created new file';
          targetApp = 'files';
          actionLabel = 'Go to Files';
        } else {
          appliedLabel = 'Performed workspace action';
        }
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: result.reply || 'Done.',
          applied: appliedLabel,
          targetApp,
          actionLabel,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: err instanceof Error ? err.message : 'Unable to complete AI action.',
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (queuedPrompt && queuedPrompt.id !== lastHandledPromptId.current && !loading) {
      lastHandledPromptId.current = queuedPrompt.id;
      handleSend(queuedPrompt.text);
      onQueuedPromptHandled?.();
    }
  }, [queuedPrompt, loading]);

  return (
    <aside
      style={{ width: widthPx }}
      className="print:hidden shrink-0 bg-white border-l border-neutral-200 flex flex-col h-full text-black"
    >
      <div className="px-4 py-3 border-b border-neutral-200 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-black" />
          <span className="text-sm font-semibold text-black">Huglies AI</span>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={aiTier}
            onChange={(e) => {
              const next = e.target.value as AiTier;
              const opt = getAiTierOption(next);
              if (opt.proRequired && !planDef.allowsEliteModels) {
                onOpenPlans();
                return;
              }
              setAiTier(next);
            }}
            aria-label="Select AI Model Tier"
            className="text-[11px] font-medium px-2 py-1 bg-neutral-100 border border-neutral-200 rounded-md text-black focus:outline-none"
          >
            {AI_TIERS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label} ({t.creditCost} cr){t.proRequired && !planDef.allowsEliteModels ? ' · Pro' : ''}
              </option>
            ))}
          </select>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1 text-neutral-500 hover:text-black rounded cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {activeItem && (
        <div className="px-4 py-2 bg-neutral-50 border-b border-neutral-200 text-[11px] text-neutral-600 truncate">
          Context: {activeItem.title} · {activeItem.type}
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {messages.map((m) => (
          <div
            key={m.id}
            className={`rounded-xl p-3 text-xs leading-relaxed ${
              m.role === 'user'
                ? 'bg-black text-white ml-6'
                : 'bg-neutral-100 text-neutral-900 mr-4'
            }`}
          >
            <div className="whitespace-pre-wrap">{m.text}</div>
            {m.applied && (
              <div className="mt-2 pt-2 border-t border-neutral-300 text-[11px] font-semibold text-black">
                {m.applied}
              </div>
            )}
            {m.targetApp && m.actionLabel && (
              <div className="mt-2.5">
                <button
                  type="button"
                  onClick={() => onNavigateApp?.(m.targetApp!)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-black text-white text-[11px] font-semibold rounded-md hover:bg-neutral-800 transition-colors cursor-pointer"
                >
                  {m.actionLabel}
                </button>
              </div>
            )}
          </div>
        ))}
        {loading && (
          <div className="bg-neutral-100 text-neutral-600 rounded-xl p-3 text-xs mr-4">
            Huglies AI is working in your workspace...
          </div>
        )}
      </div>

      <div className="p-3 border-t border-neutral-200 space-y-2.5 bg-white relative">
        {(showPicker || mentionFilter !== null) && pickerCandidates.length > 0 && (
          <div className="bg-white border border-neutral-200 rounded-xl shadow-lg p-1.5 space-y-0.5">
            <div className="px-2 py-1 text-[10px] font-semibold text-neutral-400 uppercase tracking-wider">
              Attach File Context
            </div>
            {pickerCandidates.map((cand) => {
              const Icon =
                cand.type === 'sheet'
                  ? Table2
                  : cand.type === 'slide'
                  ? Layers
                  : FileText;
              return (
                <button
                  key={cand.id}
                  type="button"
                  onClick={() => handleAttachMention(cand)}
                  className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs flex items-center justify-between gap-2 hover:bg-neutral-100 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2 truncate text-black font-medium">
                    <Icon className="w-3.5 h-3.5 text-neutral-600 shrink-0" />
                    <span className="truncate">{cand.title}</span>
                  </span>
                  <span className="text-[10px] text-neutral-400 uppercase shrink-0">
                    {cand.type}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {referencedItems.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {referencedItems.map((ref) => (
              <span
                key={ref.id}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] bg-neutral-100 border border-neutral-200 rounded-md text-neutral-800"
              >
                @{ref.title}
                <button
                  type="button"
                  onClick={() =>
                    setReferencedIds((prev) => prev.filter((id) => id !== ref.id))
                  }
                  className="text-neutral-500 hover:text-black cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="flex flex-wrap gap-1.5">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => handleSend(s)}
              disabled={loading}
              className="text-left text-[11px] px-2.5 py-1 bg-neutral-50 border border-neutral-200 rounded-md text-neutral-800 hover:bg-neutral-100 transition-colors cursor-pointer"
            >
              {s}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="flex items-end gap-1.5"
        >
          {onUploadLocalFile && (
            <>
              <input
                ref={localFileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  handleUploadFromSidebar(e.target.files);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => localFileInputRef.current?.click()}
                title="Upload file into chat & workspace (+)"
                aria-label="Upload file"
                className="p-2.5 rounded-lg border bg-neutral-50 text-black border-neutral-300 hover:bg-neutral-100 cursor-pointer shrink-0 disabled:opacity-50"
              >
                {uploading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              setMentionFilter(null);
              setShowPicker((v) => !v);
            }}
            title="Attach another file (@mention)"
            className={`p-2.5 rounded-lg border transition-colors cursor-pointer shrink-0 ${
              showPicker
                ? 'bg-black text-white border-black'
                : 'bg-neutral-50 text-neutral-700 border-neutral-300 hover:bg-neutral-100'
            }`}
          >
            <AtSign className="w-4 h-4" />
          </button>
          <textarea
            rows={2}
            value={prompt}
            onChange={(e) => {
              const val = e.target.value;
              setPrompt(val);
              const match = /(?:^|\s)@([^\s@]*)$/.exec(val);
              if (match) {
                setMentionFilter(match[1]);
              } else {
                setMentionFilter(null);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder="Ask Huglies AI or type @ to attach another file..."
            className="flex-1 text-xs p-2.5 border border-neutral-300 rounded-lg resize-none focus:outline-none focus:border-black"
          />
          <button
            type="submit"
            disabled={loading || !prompt.trim()}
            aria-label="Send prompt"
            className="p-2.5 bg-black text-white rounded-lg hover:bg-neutral-800 disabled:opacity-50 cursor-pointer shrink-0"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </aside>
  );
}
