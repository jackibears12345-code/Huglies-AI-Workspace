import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Hammer,
  Play,
  type LucideIcon,
} from 'lucide-react';
import type { AgentMode } from '../../types/workspace';
import { MatrixRainCanvas } from '../MatrixRainCanvas';

export interface RewrittenFileStat {
  path: string;
  added: number;
  removed: number;
  durationSec: number;
  deleted?: boolean;
}

export interface AgentActivityEntry {
  id: string;
  role: 'user' | 'assistant';
  mode?: AgentMode;
  text: string;
  thoughtSummary?: string;
  thoughtDurationSec?: number;
  planSteps?: string[];
  targetFiles?: string[];
  implementationPrompt?: string;
  planExecuted?: boolean;
  rewrittenFiles?: RewrittenFileStat[];
  editedRoutes?: string[];
  suggestedCommand?: string;
}

export interface QuickActionSuggestion {
  label: string;
  prompt?: string;
  icon: LucideIcon;
}

export interface LiveWritingState {
  path: string;
  lines: number;
  sec: number;
}

interface AgentActivityFeedProps {
  title?: string;
  subtitle?: string;
  shortcutHint?: boolean;
  quickActions: QuickActionSuggestion[];
  onQuickAction: (promptText: string) => void;
  entries: AgentActivityEntry[];
  loading: boolean;
  workingSeconds: number;
  liveThoughtSec: number | null;
  liveThoughtSummary?: string;
  liveReplyPreview: string;
  liveWriting: LiveWritingState | null;
  liveCompletedFiles: RewrittenFileStat[];
  onOpenFile: (path: string) => void;
  onRunSuggestedCommand?: (cmd: string) => void;
  onImplementPlan?: (entry: AgentActivityEntry) => void;
}

export function formatActivityTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function computeFileDiffStats(oldText: string, newText: string): { added: number; removed: number } {
  const oldLines = oldText ? oldText.split('\n') : [];
  const newLines = newText ? newText.split('\n') : [];
  const oldCounts = new Map<string, number>();
  for (const line of oldLines) {
    oldCounts.set(line, (oldCounts.get(line) || 0) + 1);
  }
  let matched = 0;
  for (const line of newLines) {
    const count = oldCounts.get(line) || 0;
    if (count > 0) {
      oldCounts.set(line, count - 1);
      matched++;
    }
  }
  return {
    added: Math.max(0, newLines.length - matched),
    removed: Math.max(0, oldLines.length - matched),
  };
}

export function AgentActivityFeed({
  title = 'AI Agent',
  subtitle = 'Ask about the code, or describe a change and it edits the files for you.',
  shortcutHint = false,
  quickActions,
  onQuickAction,
  entries,
  loading,
  workingSeconds,
  liveThoughtSec,
  liveThoughtSummary,
  liveReplyPreview,
  liveWriting,
  liveCompletedFiles,
  onOpenFile,
  onRunSuggestedCommand,
  onImplementPlan,
}: AgentActivityFeedProps) {
  const [expandedThoughts, setExpandedThoughts] = useState<Record<string, boolean>>({});
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [entries.length, loading, workingSeconds, liveThoughtSec, liveWriting?.lines, liveCompletedFiles.length]);

  const isIdle = entries.length === 0 && !loading;

  return (
    <div ref={scrollRef} className="flex-1 overflow-y-auto relative bg-black text-neutral-100">
      {loading && (
        <div className="sticky top-0 h-full -mb-[100%] pointer-events-none z-0 overflow-hidden">
          <MatrixRainCanvas active opacity={0.28} />
        </div>
      )}

      <div className="relative z-10 p-4 space-y-5 min-h-full">
        {isIdle ? (
          <div className="py-10 px-2 space-y-6">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="w-4 h-4 rounded-full bg-white text-black inline-flex items-center justify-center text-[10px] font-bold">
                  H
                </span>
                <h3 className="text-sm font-semibold text-white">{title}</h3>
              </div>
              <p className="text-xs text-neutral-400 leading-relaxed">{subtitle}</p>
            </div>

            <div className="space-y-2">
              <div className="text-[10px] font-semibold tracking-wider uppercase text-neutral-500">
                TRY
              </div>
              <div className="space-y-1">
                {quickActions.map((act) => {
                  const Icon = act.icon;
                  return (
                    <button
                      key={act.label}
                      type="button"
                      onClick={() => onQuickAction(act.prompt || act.label)}
                      className="w-full flex items-start gap-2.5 px-2.5 py-2 text-left text-xs text-neutral-300 hover:text-white hover:bg-neutral-900 rounded-md transition-colors cursor-pointer"
                    >
                      <Icon className="w-3.5 h-3.5 text-neutral-400 shrink-0 mt-0.5" />
                      <span className="leading-snug">{act.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {shortcutHint && (
              <div className="text-[11px] text-neutral-500 pt-2">
                Select code, then{' '}
                <kbd className="px-1.5 py-0.5 bg-neutral-900 border border-neutral-700 rounded text-[10px] font-mono text-neutral-300">
                  Ctrl+K
                </kbd>{' '}
                to ask about just that part.
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-5">
            {entries.map((entry) => (
              <div key={entry.id} className="space-y-2.5">
                {entry.role === 'user' ? (
                  <div className="px-3 py-2 rounded-lg bg-neutral-900 border border-neutral-800 text-xs text-white whitespace-pre-wrap leading-relaxed space-y-1">
                    {entry.mode && (
                      <div className="text-[10px] font-mono uppercase tracking-wider text-neutral-400">
                        {entry.mode}
                      </div>
                    )}
                    <div>{entry.text}</div>
                  </div>
                ) : (
                  <div className="space-y-2.5 text-xs text-neutral-200">
                    {(entry.thoughtSummary || entry.thoughtDurationSec) && (
                      <div>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedThoughts((prev) => ({
                              ...prev,
                              [entry.id]: !prev[entry.id],
                            }))
                          }
                          className="inline-flex items-center gap-1.5 text-[11px] text-neutral-400 hover:text-white cursor-pointer"
                        >
                          <Brain className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                          <span>Thought for {entry.thoughtDurationSec || 2}s</span>
                          {expandedThoughts[entry.id] ? (
                            <ChevronDown className="w-3 h-3" />
                          ) : (
                            <ChevronRight className="w-3 h-3" />
                          )}
                        </button>
                        {expandedThoughts[entry.id] && (
                          <div className="mt-1.5 p-2.5 rounded bg-neutral-950 border border-neutral-800 text-[11px] text-neutral-400 leading-relaxed space-y-1.5">
                            {entry.thoughtSummary && <p>{entry.thoughtSummary}</p>}
                            {entry.mode !== 'plan' && entry.mode !== 'ask' && entry.planSteps && entry.planSteps.length > 0 && (
                              <ul className="space-y-1 list-disc list-inside text-neutral-300">
                                {entry.planSteps.map((step, si) => (
                                  <li key={si}>{step}</li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="leading-relaxed whitespace-pre-wrap text-neutral-100">
                      {entry.text}
                    </div>

                    {(entry.mode === 'plan' || entry.mode === 'ask') &&
                      entry.planSteps &&
                      entry.planSteps.length > 0 && (
                        <div className="p-2.5 rounded-lg bg-neutral-950 border border-neutral-800 space-y-1.5">
                          <div className="text-[10px] font-mono uppercase tracking-wider text-neutral-400">
                            {entry.mode === 'plan' ? 'Execution Plan' : 'Key Findings'}
                          </div>
                          <ol className="space-y-1.5 text-[11px] text-neutral-200 leading-relaxed">
                            {entry.planSteps.map((step, si) => (
                              <li key={si} className="flex items-start gap-2">
                                <span className="font-mono text-neutral-500 tabular-nums shrink-0">
                                  {si + 1}.
                                </span>
                                <span>{step}</span>
                              </li>
                            ))}
                          </ol>
                        </div>
                      )}

                    {entry.targetFiles && entry.targetFiles.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {entry.targetFiles.map((filePath) => (
                          <button
                            key={filePath}
                            type="button"
                            onClick={() => onOpenFile(filePath)}
                            className="inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-mono bg-neutral-900 border border-neutral-800 hover:border-neutral-600 text-neutral-200 hover:text-white rounded cursor-pointer"
                          >
                            <FileCode2 className="w-3 h-3 text-neutral-500 shrink-0" />
                            {filePath}
                          </button>
                        ))}
                      </div>
                    )}

                    {entry.implementationPrompt && onImplementPlan && (entry.mode === 'plan' || entry.mode === 'ask') && (
                      <div className="pt-0.5">
                        <button
                          type="button"
                          disabled={loading || entry.planExecuted}
                          onClick={() => onImplementPlan(entry)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-md transition-colors cursor-pointer disabled:opacity-60 ${
                            entry.planExecuted
                              ? 'bg-neutral-900 text-neutral-300 border border-neutral-700'
                              : 'bg-white text-black hover:bg-neutral-200'
                          }`}
                        >
                          {entry.planExecuted ? (
                            <>
                              <Check className="w-3 h-3" />
                              Sent to Build
                            </>
                          ) : (
                            <>
                              <Hammer className="w-3 h-3" />
                              {entry.mode === 'plan' ? 'Build This Plan' : 'Apply in Build Mode'}
                            </>
                          )}
                        </button>
                      </div>
                    )}

                    {entry.rewrittenFiles && entry.rewrittenFiles.length > 0 && (
                      <div className="space-y-1.5 pt-0.5">
                        {entry.rewrittenFiles.map((rf) => (
                          <button
                            key={rf.path}
                            type="button"
                            onClick={() => onOpenFile(rf.path)}
                            className="w-full flex items-center gap-2 text-left text-[11px] font-mono text-neutral-300 hover:text-white cursor-pointer group"
                          >
                            <FileCode2 className="w-3.5 h-3.5 text-neutral-500 group-hover:text-white shrink-0" />
                            <span>{rf.deleted ? 'Deleted' : 'Rewrote'}</span>
                            <span className="px-1.5 py-0.5 bg-neutral-900 border border-neutral-800 group-hover:border-neutral-600 rounded text-white">
                              {rf.path}
                            </span>
                            <span className="text-neutral-200 tabular-nums">+{rf.added}</span>
                            <span className="text-neutral-500 tabular-nums">-{rf.removed}</span>
                            <span className="text-neutral-500 tabular-nums">{rf.durationSec}s</span>
                          </button>
                        ))}
                      </div>
                    )}

                    {entry.editedRoutes && entry.editedRoutes.length > 0 && (
                      <div className="space-y-1 text-[11px] font-mono text-neutral-400">
                        {entry.editedRoutes.map((routeLabel) => (
                          <div key={routeLabel}>Updated route: {routeLabel}</div>
                        ))}
                      </div>
                    )}

                    {entry.suggestedCommand && onRunSuggestedCommand && (
                      <button
                        type="button"
                        onClick={() => onRunSuggestedCommand(entry.suggestedCommand!)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono bg-neutral-900 border border-neutral-700 hover:bg-neutral-800 text-white rounded cursor-pointer"
                      >
                        <Play className="w-3 h-3" />
                        Run `{entry.suggestedCommand}`
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}

            {loading && (
              <div className="space-y-2.5 text-xs">
                <div className="flex items-center gap-2 text-neutral-200 font-medium">
                  <Activity className="w-3.5 h-3.5 text-neutral-400 animate-pulse shrink-0" />
                  <span>Working</span>
                  <span className="px-1.5 py-0.5 rounded bg-neutral-900 text-neutral-300 text-[11px] font-mono tabular-nums">
                    {formatActivityTimer(workingSeconds)}
                  </span>
                </div>

                {liveThoughtSec === null ? (
                  <div className="flex items-center gap-2 text-[11px] text-neutral-400">
                    <Brain className="w-3.5 h-3.5 text-neutral-500 animate-pulse shrink-0" />
                    <span>Thinking</span>
                  </div>
                ) : (
                  <div>
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedThoughts((prev) => ({
                          ...prev,
                          __live__: !prev.__live__,
                        }))
                      }
                      className="inline-flex items-center gap-1.5 text-[11px] text-neutral-400 hover:text-white cursor-pointer"
                    >
                      <Brain className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                      <span>Thought for {liveThoughtSec}s</span>
                      {expandedThoughts.__live__ ? (
                        <ChevronDown className="w-3 h-3" />
                      ) : (
                        <ChevronRight className="w-3 h-3" />
                      )}
                    </button>
                    {expandedThoughts.__live__ && liveThoughtSummary && (
                      <div className="mt-1.5 p-2.5 rounded bg-neutral-950 border border-neutral-800 text-[11px] text-neutral-400 leading-relaxed">
                        {liveThoughtSummary}
                      </div>
                    )}
                  </div>
                )}

                {liveReplyPreview && (
                  <div className="text-xs text-neutral-100 leading-relaxed whitespace-pre-wrap">
                    {liveReplyPreview}
                  </div>
                )}

                {liveCompletedFiles.map((cf) => (
                  <button
                    key={cf.path}
                    type="button"
                    onClick={() => onOpenFile(cf.path)}
                    className="w-full flex items-center gap-2 text-left text-[11px] font-mono text-neutral-300 hover:text-white cursor-pointer"
                  >
                    <FileCode2 className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                    <span>{cf.deleted ? 'Deleted' : 'Rewrote'}</span>
                    <span className="px-1.5 py-0.5 bg-neutral-900 border border-neutral-800 rounded text-white">
                      {cf.path}
                    </span>
                    <span className="text-neutral-200 tabular-nums">+{cf.added}</span>
                    <span className="text-neutral-500 tabular-nums">-{cf.removed}</span>
                    <span className="text-neutral-500 tabular-nums">{cf.durationSec}s</span>
                  </button>
                ))}

                {liveWriting && (
                  <div className="flex items-center gap-2 text-[11px] font-mono text-neutral-200">
                    <FileCode2 className="w-3.5 h-3.5 text-white shrink-0" />
                    <span>Writing</span>
                    <span className="px-1.5 py-0.5 bg-neutral-900 border border-neutral-700 rounded text-white">
                      {liveWriting.path}
                    </span>
                    <span className="tabular-nums text-neutral-400">{liveWriting.lines} lines</span>
                    {liveWriting.sec > 0 && (
                      <span className="tabular-nums text-neutral-500">
                        {formatActivityTimer(liveWriting.sec)}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
