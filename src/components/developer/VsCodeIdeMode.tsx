import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Bug,
  Check,
  Database,
  FileCode2,
  FolderTree,
  ListChecks,
  MessageSquare,
  MessageSquarePlus,
  Play,
  Plus,
  Puzzle,
  Save,
  Search,
  Send,
  Sparkles,
  Terminal as TerminalIcon,
  Trash2,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import { authedFetch, authedStreamSse } from '../../lib/api';
import { IDE_EXTENSIONS } from '../../lib/defaults';
import { AI_TIERS, getAiTierOption, getPlanDefinition } from '../../lib/plans';
import type {
  AgentMode,
  AiTier,
  DevProject,
  DevProjectApiRoute,
  DevProjectFile,
  DevProjectRecord,
  DevProjectSecret,
  PlanTier,
  SecretSyncResult,
} from '../../types/workspace';
import {
  AgentActivityFeed,
  computeFileDiffStats,
  type AgentActivityEntry,
  type LiveWritingState,
  type RewrittenFileStat,
} from './AgentActivityFeed';
import { AGENT_MODE_META, AgentModeBar } from './AgentModeBar';
import { BackendConsoleMode } from './BackendConsoleMode';
import { StreamingCodeViewer } from './CodeHighlightView';
import { CodeStreamQueue } from './codeStreamQueue';
import { SplitHandle } from './SplitHandle';

interface VsCodeIdeModeProps {
  project: DevProject;
  files: DevProjectFile[];
  routes: DevProjectApiRoute[];
  records: DevProjectRecord[];
  secrets: DevProjectSecret[];
  currentPlan: PlanTier;
  credits: number;
  onConsumeCredits: (amount: number, aiTier?: AiTier) => Promise<void>;
  onOpenPlans: () => void;
  onSaveFile: (path: string, language: string, content: string) => Promise<void>;
  onDeleteFile: (fileId: string) => Promise<void>;
  onToggleExtension: (extensionId: string) => Promise<void>;
  onCreateRecord: (collectionName: string, data: Record<string, unknown>) => Promise<DevProjectRecord>;
  onDeleteRecord: (recordId: string) => Promise<void>;
  onSaveRoute: (route: {
    id?: string;
    method: 'GET' | 'POST' | 'PUT' | 'DELETE';
    routePath: string;
    description: string;
    handlerCode: string;
    usesSecrets: boolean;
  }) => Promise<void>;
  onDeleteRoute: (routeId: string) => Promise<void>;
  onSaveSecret: (keyName: string, plaintextValue: string) => Promise<void>;
  onSyncAndTestSecret?: (keyName: string, plaintextValue?: string) => Promise<SecretSyncResult>;
  onDeleteSecret: (secretId: string) => Promise<void>;
  onPublishProject: (title: string, description: string, slug: string) => Promise<string>;
  onApplyRecordMutations: (
    mutations: Array<{ op: 'create' | 'update' | 'delete'; collectionName: string; id: string; data?: Record<string, unknown> }>,
  ) => Promise<void>;
}

interface IdeAiResponse {
  thoughtSummary: string;
  thoughtDurationSec?: number;
  planSteps: string[];
  reply: string;
  suggestedCommand?: string;
  fileEdits: Array<{
    path: string;
    language: string;
    action: 'upsert' | 'delete';
    content: string;
  }>;
  routeEdits: Array<{
    method: 'GET' | 'POST' | 'PUT' | 'DELETE';
    routePath: string;
    description: string;
    handlerCode: string;
    usesSecrets: boolean;
  }>;
}

const DEFAULT_SIDEBAR_WIDTH = 240;
const DEFAULT_TERMINAL_HEIGHT = 208;
const DEFAULT_AGENT_WIDTH = 384;

export function VsCodeIdeMode({
  project,
  files,
  routes,
  records,
  secrets,
  currentPlan,
  credits,
  onConsumeCredits,
  onOpenPlans,
  onSaveFile,
  onDeleteFile,
  onToggleExtension,
  onCreateRecord,
  onDeleteRecord,
  onSaveRoute,
  onDeleteRoute,
  onSaveSecret,
  onSyncAndTestSecret,
  onDeleteSecret,
  onPublishProject,
  onApplyRecordMutations,
}: VsCodeIdeModeProps) {
  const [sidebarTab, setSidebarTab] = useState<'explorer' | 'search' | 'extensions' | 'backend'>('explorer');
  const [sidebarWidth, setSidebarWidth] = useState(DEFAULT_SIDEBAR_WIDTH);
  const [terminalHeight, setTerminalHeight] = useState(DEFAULT_TERMINAL_HEIGHT);
  const [agentWidth, setAgentWidth] = useState(DEFAULT_AGENT_WIDTH);

  const [openPaths, setOpenPaths] = useState<string[]>(() =>
    files.slice(0, 3).map((f) => f.path),
  );
  const [activePath, setActivePath] = useState<string>(files[0]?.path || 'index.html');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [savingPath, setSavingPath] = useState<string | null>(null);
  const [newFileName, setNewFileName] = useState('');
  const [creatingFile, setCreatingFile] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Terminal & Diagnostics
  const [showTerminal, setShowTerminal] = useState(true);
  const [bottomTab, setBottomTab] = useState<'terminal' | 'problems'>('terminal');
  const [terminalInput, setTerminalInput] = useState('');
  const [terminalLines, setTerminalLines] = useState<string[]>([
    `Huglies Code IDE Terminal · Project: ${project.name}`,
    'Type "help" for commands (ls, cat, node, curl, lint, clear).',
  ]);

  // AI Agent state matching the dark monochrome streaming workflow
  const [showAgent, setShowAgent] = useState(true);
  const [agentMode, setAgentMode] = useState<AgentMode>('build');
  const [aiTier, setAiTier] = useState<AiTier>('lite');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [workingSeconds, setWorkingSeconds] = useState(0);
  const [liveThoughtSec, setLiveThoughtSec] = useState<number | null>(null);
  const [liveThoughtSummary, setLiveThoughtSummary] = useState('');
  const [liveReplyPreview, setLiveReplyPreview] = useState('');
  const [liveWriting, setLiveWriting] = useState<LiveWritingState | null>(null);
  const [liveCompletedFiles, setLiveCompletedFiles] = useState<RewrittenFileStat[]>([]);
  const [streamingFilePath, setStreamingFilePath] = useState<string | null>(null);
  const [aiMessages, setAiMessages] = useState<AgentActivityEntry[]>([]);
  const [selectedSnippet, setSelectedSnippet] = useState<{
    path: string;
    code: string;
    linesCount: number;
  } | null>(null);

  const editorTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const agentInputRef = useRef<HTMLInputElement | null>(null);
  const streamQueueRef = useRef<CodeStreamQueue | null>(null);

  useEffect(() => {
    return () => {
      streamQueueRef.current?.dispose();
    };
  }, []);

  // Reset per-project drafts, tabs, terminal, and agent stream when switching projects
  useEffect(() => {
    setDrafts({});
    setAiMessages([]);
    setSelectedSnippet(null);
    setTerminalLines([
      `Huglies Code IDE Terminal · Project: ${project.name}`,
      'Type "help" for commands (ls, cat, secrets, node, curl, lint, clear).',
    ]);
    setOpenPaths([]);
    setActivePath('');
  }, [project.id, project.name]);

  // Keep file tabs synchronized with project files (including files created in Prompt Builder)
  useEffect(() => {
    if (files.length === 0) return;
    setOpenPaths((prev) => {
      const valid = prev.filter((p) => files.some((f) => f.path === p));
      if (valid.length > 0) return valid;
      return files.slice(0, 3).map((f) => f.path);
    });
    setActivePath((prev) => (files.some((f) => f.path === prev) ? prev : files[0].path));
  }, [project.id, files]);

  const planDef = getPlanDefinition(currentPlan);

  useEffect(() => {
    if (!aiLoading) {
      setWorkingSeconds(0);
      return;
    }
    const start = Date.now();
    const id = window.setInterval(() => {
      setWorkingSeconds(Math.floor((Date.now() - start) / 1000));
    }, 250);
    return () => window.clearInterval(id);
  }, [aiLoading]);

  const detectLanguage = (filePath: string) => {
    if (filePath.endsWith('.html')) return 'html';
    if (filePath.endsWith('.css')) return 'css';
    if (filePath.endsWith('.json')) return 'json';
    if (filePath.endsWith('.ts') || filePath.endsWith('.tsx')) return 'typescript';
    if (filePath.endsWith('.md')) return 'markdown';
    return 'javascript';
  };

  const foundActiveFile = files.find((f) => f.path === activePath) || null;
  const virtualStreamingFile: DevProjectFile | null =
    !foundActiveFile && streamingFilePath && streamingFilePath === activePath
      ? {
          id: '__streaming__',
          ownerId: project.ownerId,
          projectId: project.id,
          path: streamingFilePath,
          language: detectLanguage(streamingFilePath),
          content: drafts[streamingFilePath] || '',
        }
      : null;
  const activeFile = foundActiveFile || virtualStreamingFile || files[0] || null;
  const activeContent =
    activeFile ? (drafts[activeFile.path] ?? activeFile.content) : '';
  const isDirty = activeFile
    ? drafts[activeFile.path] !== undefined && drafts[activeFile.path] !== activeFile.content
    : false;

  const hasFormatter = project.enabledExtensions.includes('huglies.prettier');
  const hasInspector = project.enabledExtensions.includes('huglies.ts-strict');

  const diagnostics = useMemo(() => {
    if (!hasInspector) return [];
    const issues: Array<{ path: string; message: string }> = [];
    for (const f of files) {
      const text = drafts[f.path] ?? f.content;
      if (f.path.endsWith('.json')) {
        try {
          JSON.parse(text);
        } catch (err) {
          issues.push({
            path: f.path,
            message: err instanceof Error ? err.message : 'Invalid JSON syntax',
          });
        }
      }
      if (f.path.endsWith('.js') || f.path.endsWith('.ts')) {
        const opens = (text.match(/\{/g) || []).length;
        const closes = (text.match(/\}/g) || []).length;
        if (opens !== closes) {
          issues.push({
            path: f.path,
            message: `Unbalanced braces (${opens} opening, ${closes} closing)`,
          });
        }
      }
    }
    return issues;
  }, [files, drafts, hasInspector]);

  const openFile = (filePath: string) => {
    if (sidebarTab === 'backend') {
      setSidebarTab('explorer');
    }
    setActivePath(filePath);
    if (!openPaths.includes(filePath)) {
      setOpenPaths((prev) => [...prev, filePath]);
    }
  };

  const closeTab = (filePath: string) => {
    const next = openPaths.filter((p) => p !== filePath);
    setOpenPaths(next);
    if (activePath === filePath) {
      setActivePath(next[0] || files.find((f) => f.path !== filePath)?.path || '');
    }
  };

  const handleSaveCurrent = async () => {
    if (!activeFile) return;
    setSavingPath(activeFile.path);
    try {
      await onSaveFile(activeFile.path, activeFile.language, activeContent);
      setDrafts((prev) => {
        const copy = { ...prev };
        delete copy[activeFile.path];
        return copy;
      });
    } finally {
      setSavingPath(null);
    }
  };

  const handleFormatCurrent = () => {
    if (!activeFile) return;
    if (activeFile.path.endsWith('.json')) {
      try {
        const formatted = JSON.stringify(JSON.parse(activeContent), null, 2);
        setDrafts((prev) => ({ ...prev, [activeFile.path]: formatted }));
      } catch {
        // Leave unchanged on parse failure
      }
    } else {
      const formatted =
        activeContent
          .split('\n')
          .map((line) => line.replace(/\s+$/, ''))
          .join('\n')
          .trimEnd() + '\n';
      setDrafts((prev) => ({ ...prev, [activeFile.path]: formatted }));
    }
  };

  const handleCreateFile = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newFileName.trim().replace(/^\/+/, '');
    if (!cleaned) return;
    await onSaveFile(cleaned, detectLanguage(cleaned), '');
    setNewFileName('');
    setCreatingFile(false);
    openFile(cleaned);
  };

  const runTerminalCommand = async (rawCmd: string) => {
    const cmd = rawCmd.trim();
    if (!cmd) return;
    const appendLog = (...lines: string[]) =>
      setTerminalLines((prev) => [...prev, ...lines].slice(-120));

    appendLog(`$ ${cmd}`);
    const [bin, ...args] = cmd.split(/\s+/);

    if (bin === 'clear') {
      setTerminalLines([]);
      return;
    }
    if (bin === 'help') {
      appendLog(
        'Commands: ls | cat <file> | secrets | node <file.js> | curl <METHOD> <routePath> | lint | clear',
      );
      return;
    }
    if (bin === 'secrets') {
      if (secrets.length === 0) {
        appendLog('No sealed secrets configured for this project.');
      } else {
        appendLog(
          ...secrets.map((s) => {
            const matchedRoute = routes.find((r) =>
              new RegExp(`secrets\\s*(\\.\\s*${s.keyName}\\b|\\[\\s*['"]${s.keyName}['"]\\s*\\])`).test(r.handlerCode),
            );
            return `${s.keyName} (${s.maskedPreview}) -> ${matchedRoute ? `${matchedRoute.method} ${matchedRoute.routePath}` : 'not wired yet'}`;
          }),
        );
      }
      return;
    }
    if (bin === 'ls') {
      appendLog(files.map((f) => f.path).join('   ') || '(no files)');
      return;
    }
    if (bin === 'cat') {
      const target = files.find((f) => f.path === args[0]);
      if (!target) {
        appendLog(`cat: ${args[0] || ''}: No such file`);
        return;
      }
      appendLog(...(drafts[target.path] ?? target.content).split('\n').slice(0, 30));
      return;
    }
    if (bin === 'lint') {
      if (diagnostics.length === 0) {
        appendLog('0 syntax issues found across project files.');
      } else {
        appendLog(...diagnostics.map((d) => `${d.path}: ${d.message}`));
      }
      return;
    }
    if (bin === 'node') {
      const target = files.find((f) => f.path === args[0]);
      if (!target) {
        appendLog(`node: module "${args[0] || ''}" not found`);
        return;
      }
      const code = drafts[target.path] ?? target.content;
      const out: string[] = [];
      try {
        const fakeConsole = {
          log: (...xs: unknown[]) => out.push(xs.map((x) => String(x)).join(' ')),
          error: (...xs: unknown[]) => out.push('[error] ' + xs.map((x) => String(x)).join(' ')),
        };
        const fn = new Function('console', code);
        fn(fakeConsole);
        appendLog(...(out.length > 0 ? out : ['(executed with no console output)']));
      } catch (err) {
        appendLog(`RuntimeError: ${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }
    if (bin === 'curl') {
      const method = (args[0] || 'GET').toUpperCase();
      const routePath = args[1] || '/';
      const route = routes.find((r) => r.method === method && r.routePath === routePath);
      if (!route) {
        appendLog(`404 No route matching ${method} ${routePath}`);
        return;
      }
      try {
        const res = await authedFetch<{
          status: number;
          data: unknown;
          mutations: Array<{
            op: 'create' | 'update' | 'delete';
            collectionName: string;
            id: string;
            data?: Record<string, unknown>;
          }>;
        }>('/api/runtime/execute', {
          method: 'POST',
          body: JSON.stringify({
            handlerCode: route.handlerCode,
            method,
            routePath,
            sealedSecrets: secrets.map((s) => ({
              keyName: s.keyName,
              sealedEnvelope: s.sealedEnvelope,
            })),
            recordsSnapshot: records.map((r) => ({
              id: r.id,
              collectionName: r.collectionName,
              data: r.data,
            })),
          }),
        });
        if (res.mutations?.length) {
          await onApplyRecordMutations(res.mutations);
        }
        appendLog(`HTTP ${res.status}`, JSON.stringify(res.data, null, 2));
      } catch (err) {
        appendLog(`Error: ${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }

    appendLog(`Unknown command "${bin}". Type "help" for available commands.`);
  };

  const triggerAgentPrompt = async (overridePrompt?: string, overrideMode?: AgentMode) => {
    const q = (overridePrompt ?? aiPrompt).trim();
    if (!q || aiLoading) return;

    const activeMode = overrideMode ?? agentMode;
    const tierOpt = getAiTierOption(aiTier);
    if (tierOpt.proRequired && !planDef.allowsEliteModels) {
      onOpenPlans();
      return;
    }
    if (credits < tierOpt.creditCost) {
      setAiMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          text: `You need ${tierOpt.creditCost} credit(s) for ${tierOpt.label}. Switch or reset your plan to replenish monthly credits.`,
        },
      ]);
      onOpenPlans();
      return;
    }

    if (!overridePrompt) setAiPrompt('');
    const snippetContext = selectedSnippet;
    setSelectedSnippet(null);
    const historySnapshot = aiMessages.slice(-10).map((m) => ({ role: m.role, text: m.text }));

    setAiMessages((prev) => [
      ...prev,
      {
        id: `u-${Date.now()}`,
        role: 'user',
        mode: activeMode,
        text: snippetContext ? `${q}\n\n[Selected lines from ${snippetContext.path}]` : q,
      },
    ]);

    setAiLoading(true);
    setLiveThoughtSec(null);
    setLiveThoughtSummary('');
    setLiveReplyPreview('');
    setLiveWriting(null);
    setLiveCompletedFiles([]);

    if (activeMode !== 'build') {
      let assistRes: {
        thoughtSummary?: string;
        thoughtDurationSec?: number;
        reply?: string;
        planSteps?: string[];
        targetFiles?: string[];
        suggestedCommand?: string;
        implementationPrompt?: string;
      } | null = null;
      let assistError: string | null = null;
      let capturedDur = 0;

      try {
        await authedStreamSse(
          '/api/ai/dev/assist/stream',
          {
            prompt: q,
            mode: activeMode,
            aiTier,
            projectName: project.name,
            activeFilePath: activeFile?.path || '',
            activeFileContent: activeContent,
            selectedCode: snippetContext?.code || '',
            projectFiles: files.map((f) => ({
              path: f.path,
              language: f.language,
              content: drafts[f.path] ?? f.content,
            })),
            currentRoutes: routes.map((r) => ({
              method: r.method,
              routePath: r.routePath,
              description: r.description,
              handlerCode: r.handlerCode,
            })),
            currentCollections: Array.from(new Set(records.map((r) => r.collectionName))),
            secretKeys: secrets.map((s) => s.keyName),
            history: historySnapshot,
          },
          (eventName, payload) => {
            const data = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
            if (eventName === 'thought_delta') {
              const delta = typeof data.delta === 'string' ? data.delta : '';
              if (delta) setLiveThoughtSummary((prev) => prev + delta);
            } else if (eventName === 'thought_done') {
              const dur = Number(data.durationSec) || 1;
              capturedDur = dur;
              setLiveThoughtSec(dur);
            } else if (eventName === 'reply_delta') {
              const delta = typeof data.delta === 'string' ? data.delta : '';
              if (delta) setLiveReplyPreview((prev) => prev + delta);
            } else if (eventName === 'reset') {
              capturedDur = 0;
              setLiveThoughtSec(null);
              setLiveThoughtSummary('');
              setLiveReplyPreview('');
            } else if (eventName === 'done') {
              assistRes = data as typeof assistRes;
            } else if (eventName === 'error') {
              assistError = typeof data.error === 'string' ? data.error : 'AI Agent request failed.';
            }
          },
        );

        if (assistError) throw new Error(assistError);
        if (!assistRes) throw new Error('AI Agent stream ended without a completed response.');

        const done = assistRes as {
          thoughtSummary?: string;
          thoughtDurationSec?: number;
          reply?: string;
          planSteps?: string[];
          targetFiles?: string[];
          suggestedCommand?: string;
          implementationPrompt?: string;
        };
        await onConsumeCredits(tierOpt.creditCost, aiTier);
        setAiMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            mode: activeMode,
            text: done.reply || '',
            thoughtSummary: done.thoughtSummary || '',
            thoughtDurationSec: done.thoughtDurationSec || capturedDur || 1,
            planSteps: Array.isArray(done.planSteps) ? done.planSteps : undefined,
            targetFiles: Array.isArray(done.targetFiles) ? done.targetFiles : undefined,
            implementationPrompt: done.implementationPrompt || undefined,
            suggestedCommand: done.suggestedCommand || undefined,
          },
        ]);
      } catch (err) {
        setAiMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            mode: activeMode,
            text: err instanceof Error ? err.message : 'AI Agent request failed.',
          },
        ]);
      } finally {
        setAiLoading(false);
      }
      return;
    }

    const oldContents = new Map<string, string>();
    for (const f of files) {
      oldContents.set(f.path, drafts[f.path] ?? f.content);
    }
    const rewrittenFiles: RewrittenFileStat[] = [];
    let finalRes: IdeAiResponse | null = null;
    let streamError: string | null = null;
    let capturedThoughtDur = 0;

    streamQueueRef.current?.dispose();
    const streamQueue = new CodeStreamQueue({
      onActivate: (filePath) => {
        setSidebarTab('explorer');
        setActivePath(filePath);
        setOpenPaths((prev) => (prev.includes(filePath) ? prev : [...prev, filePath]));
        setStreamingFilePath(filePath);
        setDrafts((prev) => ({ ...prev, [filePath]: '' }));
        setLiveWriting({ path: filePath, lines: 1, sec: 0 });
      },
      onProgress: (filePath, _lang, text, lines, elapsedSec) => {
        setSidebarTab('explorer');
        setActivePath(filePath);
        setOpenPaths((prev) => (prev.includes(filePath) ? prev : [...prev, filePath]));
        setStreamingFilePath(filePath);
        setDrafts((prev) => ({ ...prev, [filePath]: text }));
        setLiveWriting({
          path: filePath,
          lines,
          sec: elapsedSec,
        });
      },
      onFinishFile: (filePath, _lang, finalContent, durationSec) => {
        const diff = computeFileDiffStats(oldContents.get(filePath) || '', finalContent);
        const stat: RewrittenFileStat = {
          path: filePath,
          added: diff.added,
          removed: diff.removed,
          durationSec,
        };
        if (!rewrittenFiles.some((rf) => rf.path === filePath)) {
          rewrittenFiles.push(stat);
        }
        setDrafts((prev) => ({ ...prev, [filePath]: finalContent }));
        setStreamingFilePath(null);
        setLiveCompletedFiles((prev) =>
          prev.some((p) => p.path === filePath) ? prev : [...prev, stat],
        );
        setLiveWriting(null);
      },
    });
    streamQueueRef.current = streamQueue;

    try {
      await authedStreamSse(
        '/api/ai/ide/stream',
        {
          prompt: q,
          aiTier,
          activeFilePath: activeFile?.path || '',
          activeFileContent: activeContent,
          selectedCode: snippetContext?.code || '',
          projectFiles: files.map((f) => ({
            path: f.path,
            language: f.language,
            content: drafts[f.path] ?? f.content,
          })),
          currentRoutes: routes.map((r) => ({
            method: r.method,
            routePath: r.routePath,
            description: r.description,
            handlerCode: r.handlerCode,
          })),
          currentCollections: Array.from(new Set(records.map((r) => r.collectionName))),
          secretKeys: secrets.map((s) => s.keyName),
          terminalContext: terminalLines.slice(-10).join('\n'),
        },
        (eventName, payload) => {
          const data = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
          if (eventName === 'thought_delta') {
            const delta = typeof data.delta === 'string' ? data.delta : '';
            if (delta) setLiveThoughtSummary((prev) => prev + delta);
          } else if (eventName === 'thought_done') {
            const dur = Number(data.durationSec) || 1;
            capturedThoughtDur = dur;
            setLiveThoughtSec(dur);
          } else if (eventName === 'reply_delta') {
            const delta = typeof data.delta === 'string' ? data.delta : '';
            if (delta) setLiveReplyPreview((prev) => prev + delta);
          } else if (eventName === 'file_start') {
            const filePath = String(data.path || '');
            const lang = String(data.language || detectLanguage(filePath));
            if (!filePath) return;
            streamQueue.pushStart(filePath, lang);
          } else if (eventName === 'file_delta') {
            const filePath = String(data.path || '');
            const lang = String(data.language || detectLanguage(filePath));
            const content = String(data.content || '');
            if (!filePath) return;
            streamQueue.pushDelta(filePath, lang, content);
          } else if (eventName === 'file_done') {
            const filePath = String(data.path || '');
            const lang = String(data.language || detectLanguage(filePath));
            const content = String(data.content || '');
            if (!filePath) return;
            streamQueue.pushDone(filePath, lang, content);
          } else if (eventName === 'reset') {
            streamQueue.reset();
            rewrittenFiles.length = 0;
            capturedThoughtDur = 0;
            setLiveThoughtSec(null);
            setLiveThoughtSummary('');
            setLiveReplyPreview('');
            setLiveWriting(null);
            setLiveCompletedFiles([]);
            setStreamingFilePath(null);
            setDrafts(() => {
              const restored: Record<string, string> = {};
              oldContents.forEach((v, k) => {
                restored[k] = v;
              });
              return restored;
            });
          } else if (eventName === 'done') {
            finalRes = payload as IdeAiResponse;
          } else if (eventName === 'error') {
            streamError = typeof data.error === 'string' ? data.error : 'AI Agent request failed.';
          }
        },
      );

      if (streamError) {
        throw new Error(streamError);
      }
      if (!finalRes) {
        throw new Error('AI Agent stream ended without a completed response.');
      }

      const res: IdeAiResponse = finalRes;
      const thoughtDur = res.thoughtDurationSec || capturedThoughtDur || 2;
      setLiveThoughtSec(thoughtDur);
      setLiveThoughtSummary(res.thoughtSummary || '');
      setLiveReplyPreview(res.reply);

      if (res.fileEdits?.length) {
        for (const edit of res.fileEdits) {
          if (edit.action === 'upsert') {
            streamQueue.pushDone(
              edit.path,
              edit.language || detectLanguage(edit.path),
              edit.content || '',
            );
          }
        }
      }

      await streamQueue.waitForDrain();
      await onConsumeCredits(tierOpt.creditCost, aiTier);

      if (res.fileEdits?.length) {
        for (const edit of res.fileEdits) {
          const existingFile = files.find((f) => f.path === edit.path);
          const oldText = oldContents.get(edit.path) || '';
          if (edit.action === 'upsert') {
            const fullText = edit.content || '';
            openFile(edit.path);
            await onSaveFile(edit.path, edit.language || detectLanguage(edit.path), fullText);
            setDrafts((prev) => {
              const copy = { ...prev };
              delete copy[edit.path];
              return copy;
            });
            if (!rewrittenFiles.some((rf) => rf.path === edit.path)) {
              const diff = computeFileDiffStats(oldText, fullText);
              rewrittenFiles.push({
                path: edit.path,
                added: diff.added,
                removed: diff.removed,
                durationSec: 1,
              });
            }
          } else if (edit.action === 'delete' && existingFile) {
            await onDeleteFile(existingFile.id);
            const stat: RewrittenFileStat = {
              path: edit.path,
              added: 0,
              removed: oldText ? oldText.split('\n').length : 0,
              durationSec: 1,
              deleted: true,
            };
            rewrittenFiles.push(stat);
            setLiveCompletedFiles((prev) => [...prev, stat]);
          }
        }
      }

      const editedRoutes: string[] = [];
      if (res.routeEdits?.length) {
        for (const re of res.routeEdits) {
          const existing = routes.find(
            (r) => r.method === re.method && r.routePath === re.routePath,
          );
          await onSaveRoute({
            id: existing?.id,
            ...re,
          });
          editedRoutes.push(`${re.method} ${re.routePath}`);
        }
      }

      setAiMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          mode: 'build',
          text: res.reply,
          thoughtSummary: res.thoughtSummary,
          thoughtDurationSec: thoughtDur,
          planSteps: res.planSteps,
          rewrittenFiles,
          editedRoutes,
          suggestedCommand: res.suggestedCommand,
        },
      ]);
    } catch (err) {
      streamQueue.reset();
      setAiMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: err instanceof Error ? err.message : 'AI Agent request failed.',
        },
      ]);
    } finally {
      streamQueue.dispose();
      streamQueueRef.current = null;
      setStreamingFilePath(null);
      setAiLoading(false);
      setLiveWriting(null);
    }
  };

  const searchMatches = useMemo(() => {
    if (!searchQuery.trim()) return [];
    const q = searchQuery.toLowerCase();
    return files
      .filter((f) => (drafts[f.path] ?? f.content).toLowerCase().includes(q))
      .map((f) => {
        const lines = (drafts[f.path] ?? f.content).split('\n');
        const lineIdx = lines.findIndex((l) => l.toLowerCase().includes(q));
        return {
          path: f.path,
          line: lineIdx + 1,
          preview: lines[lineIdx]?.trim().slice(0, 80) || '',
        };
      });
  }, [files, drafts, searchQuery]);

  const lineCount = activeContent ? activeContent.split('\n').length : 1;

  const quickAgentActions =
    agentMode === 'plan'
      ? [
          {
            label: 'Plan architecture for a new feature',
            prompt: 'Design an implementation plan across frontend files and backend APIs for a new feature',
            icon: ListChecks,
          },
          {
            label: 'Plan refactor & error handling',
            prompt: 'Create a step-by-step plan to clean up modules and strengthen API error handling',
            icon: Bug,
          },
        ]
      : agentMode === 'ask'
      ? [
          { label: 'Explain this code', icon: BookOpen },
          { label: 'Find bugs without editing', icon: Bug },
          { label: 'Audit backend API routes & secrets usage', icon: Database },
        ]
      : agentMode === 'chat'
      ? [
          {
            label: 'Brainstorm UX or performance improvements',
            prompt: 'Let us brainstorm clean UX and performance improvements for this project',
            icon: MessageSquare,
          },
          {
            label: 'Discuss API design & state patterns',
            prompt: 'What clean backend API patterns would fit this codebase best?',
            icon: Sparkles,
          },
        ]
      : [
          { label: 'Explain this code', icon: BookOpen },
          { label: 'Find and fix bugs', icon: Bug },
          { label: 'Add comments', icon: MessageSquarePlus },
          { label: 'Optimize this code', icon: Zap },
        ];

  return (
    <div className="flex h-full bg-black text-neutral-100 overflow-hidden">
      {/* Activity Bar */}
      <div className="w-12 shrink-0 bg-[#0A0A0A] border-r border-neutral-800 flex flex-col items-center py-3 gap-2">
        <button
          type="button"
          onClick={() => setSidebarTab('explorer')}
          title="Explorer"
          className={`p-2.5 rounded-lg cursor-pointer transition-colors ${
            sidebarTab === 'explorer' ? 'bg-white text-black' : 'text-neutral-500 hover:text-white'
          }`}
        >
          <FolderTree className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => setSidebarTab('search')}
          title="Search"
          className={`p-2.5 rounded-lg cursor-pointer transition-colors ${
            sidebarTab === 'search' ? 'bg-white text-black' : 'text-neutral-500 hover:text-white'
          }`}
        >
          <Search className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => setSidebarTab('extensions')}
          title="Extensions"
          className={`p-2.5 rounded-lg cursor-pointer transition-colors ${
            sidebarTab === 'extensions' ? 'bg-white text-black' : 'text-neutral-500 hover:text-white'
          }`}
        >
          <Puzzle className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => setSidebarTab('backend')}
          title="Backend, Data, APIs & Secrets"
          className={`p-2.5 rounded-lg cursor-pointer transition-colors ${
            sidebarTab === 'backend' ? 'bg-white text-black' : 'text-neutral-500 hover:text-white'
          }`}
        >
          <Database className="w-4 h-4" />
        </button>
        <div className="flex-1" />
        <button
          type="button"
          onClick={() => setShowTerminal((v) => !v)}
          title="Toggle Terminal"
          className={`p-2.5 rounded-lg cursor-pointer transition-colors ${
            showTerminal ? 'bg-neutral-800 text-white' : 'text-neutral-500 hover:text-white'
          }`}
        >
          <TerminalIcon className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => setShowAgent((v) => !v)}
          title="Toggle AI Agent"
          className={`p-2.5 rounded-lg cursor-pointer transition-colors ${
            showAgent ? 'bg-neutral-800 text-white' : 'text-neutral-500 hover:text-white'
          }`}
        >
          <Sparkles className="w-4 h-4" />
        </button>
      </div>

      {/* Resizable Left Sidebar */}
      {sidebarTab !== 'backend' && (
        <>
          <aside
            style={{ width: sidebarWidth }}
            className="shrink-0 bg-[#0A0A0A] flex flex-col overflow-hidden"
          >
            {sidebarTab === 'explorer' && (
              <>
                <div className="px-3.5 py-2.5 border-b border-neutral-800 flex items-center justify-between">
                  <span className="text-xs font-semibold text-neutral-200 truncate">{project.name}</span>
                  <button
                    type="button"
                    onClick={() => setCreatingFile((v) => !v)}
                    title="New File"
                    className="p-1 rounded hover:bg-neutral-800 text-neutral-400 hover:text-white cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
                {creatingFile && (
                  <form onSubmit={handleCreateFile} className="p-2 border-b border-neutral-800 flex gap-1.5">
                    <input
                      type="text"
                      autoFocus
                      value={newFileName}
                      onChange={(e) => setNewFileName(e.target.value)}
                      placeholder="src/utils.js"
                      className="flex-1 px-2 py-1 text-xs bg-black border border-neutral-700 rounded text-white focus:outline-none focus:border-white"
                    />
                    <button
                      type="submit"
                      className="px-2 py-1 text-xs bg-white text-black font-semibold rounded hover:bg-neutral-200 cursor-pointer"
                    >
                      Add
                    </button>
                  </form>
                )}
                <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
                  {files.map((f) => (
                    <div
                      key={f.id}
                      onClick={() => openFile(f.path)}
                      className={`flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs cursor-pointer group ${
                        activeFile?.path === f.path
                          ? 'bg-white text-black font-semibold'
                          : 'text-neutral-300 hover:bg-neutral-900'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <FileCode2
                          className={`w-3.5 h-3.5 shrink-0 ${
                            activeFile?.path === f.path ? 'text-black' : 'text-neutral-500'
                          }`}
                        />
                        <span className="truncate font-mono text-[11px]">{f.path}</span>
                      </div>
                      {files.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteFile(f.id);
                          }}
                          className={`opacity-0 group-hover:opacity-100 p-1 cursor-pointer ${
                            activeFile?.path === f.path
                              ? 'text-neutral-600 hover:text-black'
                              : 'text-neutral-500 hover:text-white'
                          }`}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                <div className="p-3 border-t border-neutral-800">
                  <button
                    type="button"
                    onClick={() => setSidebarTab('backend')}
                    className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-white bg-neutral-900 border border-neutral-800 rounded-lg hover:bg-neutral-800 cursor-pointer"
                  >
                    <Database className="w-3.5 h-3.5 text-white" />
                    Open Backend & Secrets
                  </button>
                </div>
              </>
            )}

            {sidebarTab === 'search' && (
              <div className="flex-1 flex flex-col p-3 space-y-3 overflow-y-auto">
                <span className="text-xs font-semibold text-neutral-300">Search Files</span>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search code across files..."
                  className="w-full px-2.5 py-1.5 text-xs bg-black border border-neutral-700 rounded text-white focus:outline-none focus:border-white"
                />
                <div className="space-y-2">
                  {searchMatches.map((m, idx) => (
                    <button
                      key={`${m.path}-${idx}`}
                      type="button"
                      onClick={() => openFile(m.path)}
                      className="w-full text-left p-2 rounded-md bg-neutral-900 hover:bg-neutral-800 cursor-pointer space-y-0.5"
                    >
                      <div className="text-[11px] font-mono text-white truncate">
                        {m.path} · Line {m.line}
                      </div>
                      <div className="text-[11px] font-mono text-neutral-400 truncate">{m.preview}</div>
                    </button>
                  ))}
                  {searchQuery && searchMatches.length === 0 && (
                    <p className="text-xs text-neutral-500">No matches found.</p>
                  )}
                </div>
              </div>
            )}

            {sidebarTab === 'extensions' && (
              <div className="flex-1 flex flex-col p-3 space-y-3 overflow-y-auto">
                <span className="text-xs font-semibold text-neutral-300">Extensions</span>
                <div className="space-y-2.5">
                  {IDE_EXTENSIONS.map((ext) => {
                    const enabled = project.enabledExtensions.includes(ext.id);
                    return (
                      <div
                        key={ext.id}
                        className="p-2.5 rounded-lg bg-black border border-neutral-800 space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-xs font-semibold text-white">{ext.name}</div>
                            <div className="text-[11px] text-neutral-400">
                              {ext.publisher} · {ext.category}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => onToggleExtension(ext.id)}
                            className={`px-2 py-1 text-[11px] font-medium rounded cursor-pointer whitespace-nowrap shrink-0 ${
                              enabled
                                ? 'bg-neutral-800 text-white border border-neutral-600'
                                : 'bg-white text-black hover:bg-neutral-200'
                            }`}
                          >
                            {enabled ? (
                              <span className="inline-flex items-center gap-1">
                                <Check className="w-3 h-3" /> Enabled
                              </span>
                            ) : (
                              'Install'
                            )}
                          </button>
                        </div>
                        <p className="text-[11px] text-neutral-400 leading-relaxed">{ext.description}</p>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </aside>

          <SplitHandle
            orientation="vertical"
            theme="dark"
            ariaLabel="Resize Explorer sidebar"
            onResizeDelta={(delta) =>
              setSidebarWidth((w) => Math.max(180, Math.min(440, w + delta)))
            }
            onReset={() => setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
          />
        </>
      )}

      {/* Center Area */}
      {sidebarTab === 'backend' ? (
        <div className="flex-1 min-w-0 flex flex-col bg-neutral-50 text-black">
          <div className="bg-[#0A0A0A] text-white px-4 py-2 border-b border-neutral-800 flex items-center justify-between">
            <span className="text-xs font-semibold">
              Backend Workbench · {project.name}
            </span>
            <button
              type="button"
              onClick={() => setSidebarTab('explorer')}
              className="text-xs text-neutral-300 hover:text-white underline cursor-pointer"
            >
              Return to Code Editor
            </button>
          </div>
          <div className="flex-1 min-h-0">
            <BackendConsoleMode
              project={project}
              records={records}
              routes={routes}
              secrets={secrets}
              currentPlan={currentPlan}
              onOpenPlans={onOpenPlans}
              onCreateRecord={onCreateRecord}
              onDeleteRecord={onDeleteRecord}
              onSaveRoute={onSaveRoute}
              onDeleteRoute={onDeleteRoute}
              onApplyRecordMutations={onApplyRecordMutations}
              onSaveSecret={onSaveSecret}
              onSyncAndTestSecret={onSyncAndTestSecret}
              onDeleteSecret={onDeleteSecret}
              onPublishProject={onPublishProject}
            />
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col min-w-0">
          {/* Tabs Bar */}
          <div className="h-10 bg-[#0A0A0A] border-b border-neutral-800 flex items-center justify-between px-2">
            <div className="flex items-center overflow-x-auto gap-1">
              {openPaths.map((p) => {
                const dirtyTab =
                  drafts[p] !== undefined && drafts[p] !== files.find((f) => f.path === p)?.content;
                return (
                  <div
                    key={p}
                    onClick={() => setActivePath(p)}
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-t-md text-xs font-mono cursor-pointer whitespace-nowrap shrink-0 ${
                      activeFile?.path === p
                        ? 'bg-black text-white border-t-2 border-white'
                        : 'text-neutral-400 hover:text-neutral-200'
                    }`}
                  >
                    <span>
                      {p}
                      {dirtyTab ? ' *' : ''}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTab(p);
                      }}
                      className="hover:text-white cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center gap-2 shrink-0 pr-1">
              {hasFormatter && activeFile && (
                <button
                  type="button"
                  onClick={handleFormatCurrent}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-neutral-300 bg-neutral-900 border border-neutral-800 rounded hover:bg-neutral-800 cursor-pointer whitespace-nowrap"
                >
                  <Wand2 className="w-3 h-3" />
                  Format
                </button>
              )}
              {activeFile && activeFile.path.endsWith('.js') && (
                <button
                  type="button"
                  onClick={() => {
                    setShowTerminal(true);
                    setBottomTab('terminal');
                    runTerminalCommand(`node ${activeFile.path}`);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-white bg-neutral-900 border border-neutral-800 rounded hover:bg-neutral-800 cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-3 h-3 text-white" />
                  Run
                </button>
              )}
              <button
                type="button"
                onClick={handleSaveCurrent}
                disabled={!activeFile || savingPath === activeFile?.path}
                className="inline-flex items-center gap-1 px-3 py-1 text-[11px] font-semibold text-black bg-white rounded hover:bg-neutral-200 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <Save className="w-3 h-3" />
                {savingPath ? 'Saving...' : isDirty ? 'Save' : 'Saved'}
              </button>
            </div>
          </div>

          {/* Code Editor */}
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-black relative">
            {activeFile ? (
              streamingFilePath === activeFile.path ? (
                <StreamingCodeViewer
                  code={activeContent}
                  language={activeFile.language}
                  streaming
                  fileName={activeFile.path}
                />
              ) : (
                <>
                  <div className="flex-1 flex overflow-auto relative z-10">
                    <div className="py-3 px-3 text-right select-none font-mono text-xs text-neutral-600 border-r border-neutral-900 tabular-nums leading-6">
                      {Array.from({ length: lineCount }, (_, i) => (
                        <div key={i}>{i + 1}</div>
                      ))}
                    </div>
                    <textarea
                      ref={editorTextareaRef}
                      value={activeContent}
                      onChange={(e) =>
                        setDrafts((prev) => ({ ...prev, [activeFile.path]: e.target.value }))
                      }
                      onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                          const el = editorTextareaRef.current;
                          if (!el) return;
                          const sel = activeContent.slice(el.selectionStart, el.selectionEnd).trim();
                          if (sel) {
                            e.preventDefault();
                            setSelectedSnippet({
                              path: activeFile.path,
                              code: sel,
                              linesCount: sel.split('\n').length,
                            });
                            setShowAgent(true);
                            requestAnimationFrame(() => agentInputRef.current?.focus());
                          }
                        }
                      }}
                      spellCheck={false}
                      className="flex-1 p-3 bg-transparent font-mono text-xs text-neutral-100 leading-6 resize-none focus:outline-none min-h-full"
                    />
                  </div>
                  <div className="h-7 px-3.5 bg-[#0A0A0A] border-t border-neutral-800 flex items-center justify-between text-[11px] font-mono text-neutral-500 shrink-0">
                    <span>file changes.</span>
                    <span className="tabular-nums">{lineCount} lines</span>
                  </div>
                </>
              )
            ) : (
              <div className="flex-1 flex items-center justify-center text-xs text-neutral-500">
                Select a file from the Explorer to start editing.
              </div>
            )}
          </div>

          {/* Resizable Bottom Terminal & Problems */}
          {showTerminal && (
            <>
              <SplitHandle
                orientation="horizontal"
                theme="dark"
                ariaLabel="Resize Terminal height"
                onResizeDelta={(delta) =>
                  setTerminalHeight((h) => Math.max(120, Math.min(440, h - delta)))
                }
                onReset={() => setTerminalHeight(DEFAULT_TERMINAL_HEIGHT)}
              />
              <div
                style={{ height: terminalHeight }}
                className="shrink-0 bg-[#0A0A0A] flex flex-col overflow-hidden"
              >
                <div className="px-3 py-1.5 border-b border-neutral-800 flex items-center justify-between">
                  <div className="flex items-center gap-4 text-xs">
                    <button
                      type="button"
                      onClick={() => setBottomTab('terminal')}
                      className={`font-medium cursor-pointer ${
                        bottomTab === 'terminal' ? 'text-white' : 'text-neutral-500 hover:text-neutral-200'
                      }`}
                    >
                      Terminal
                    </button>
                    <button
                      type="button"
                      onClick={() => setBottomTab('problems')}
                      className={`font-medium cursor-pointer tabular-nums ${
                        bottomTab === 'problems' ? 'text-white' : 'text-neutral-500 hover:text-neutral-200'
                      }`}
                    >
                      Problems ({diagnostics.length})
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowTerminal(false)}
                    className="text-neutral-500 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {bottomTab === 'terminal' ? (
                  <div className="flex-1 flex flex-col min-h-0 p-3 font-mono text-xs">
                    <div className="flex-1 overflow-y-auto space-y-1 text-neutral-300">
                      {terminalLines.map((line, i) => (
                        <div key={i} className="whitespace-pre-wrap break-all">
                          {line}
                        </div>
                      ))}
                    </div>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const cmd = terminalInput;
                        setTerminalInput('');
                        runTerminalCommand(cmd);
                      }}
                      className="flex items-center gap-2 pt-2 border-t border-neutral-800 mt-2"
                    >
                      <span className="text-white">$</span>
                      <input
                        type="text"
                        value={terminalInput}
                        onChange={(e) => setTerminalInput(e.target.value)}
                        placeholder="ls, node app.js, curl GET /tasks/summary, lint"
                        className="flex-1 bg-transparent text-white focus:outline-none"
                      />
                    </form>
                  </div>
                ) : (
                  <div className="flex-1 overflow-y-auto p-3 space-y-2 text-xs">
                    {diagnostics.length === 0 ? (
                      <p className="text-neutral-400">
                        {hasInspector
                          ? 'No problems detected in workspace files.'
                          : 'Install "TypeScript & JS Inspector" in Extensions to enable live diagnostics.'}
                      </p>
                    ) : (
                      diagnostics.map((d, i) => (
                        <div
                          key={i}
                          onClick={() => openFile(d.path)}
                          className="flex items-center gap-2 text-white hover:bg-neutral-900 p-1.5 rounded cursor-pointer"
                        >
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span className="font-mono">{d.path}</span>
                          <span className="text-neutral-400">{d.message}</span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Resizable Right AI Agent Panel */}
      {showAgent && (
        <>
          <SplitHandle
            orientation="vertical"
            theme="dark"
            ariaLabel="Resize AI Agent panel"
            onResizeDelta={(delta) =>
              setAgentWidth((w) => Math.max(280, Math.min(640, w - delta)))
            }
            onReset={() => setAgentWidth(DEFAULT_AGENT_WIDTH)}
          />
          <aside
            style={{ width: agentWidth }}
            className="shrink-0 bg-black flex flex-col relative overflow-hidden"
          >
            <div className="px-3.5 py-2.5 border-b border-neutral-800 flex items-center justify-between gap-2 bg-[#0A0A0A] relative z-10">
              <div className="flex items-center gap-2">
                <Sparkles className="w-3.5 h-3.5 text-white" />
                <span className="text-xs font-semibold text-white">AI Agent</span>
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
                  aria-label="Select AI tier"
                  className="text-[11px] px-2 py-1 bg-neutral-900 border border-neutral-700 rounded text-neutral-200 focus:outline-none"
                >
                  {AI_TIERS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label} ({t.creditCost} cr){t.proRequired && !planDef.allowsEliteModels ? ' · Pro' : ''}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setShowAgent(false)}
                  className="text-neutral-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <AgentActivityFeed
              title="AI Agent"
              subtitle={AGENT_MODE_META[agentMode].shortHint}
              shortcutHint
              quickActions={quickAgentActions}
              onQuickAction={(text) => {
                if (agentMode === 'build' && text === 'Explain this code') {
                  setAgentMode('ask');
                  triggerAgentPrompt(text, 'ask');
                  return;
                }
                triggerAgentPrompt(text);
              }}
              entries={aiMessages}
              loading={aiLoading}
              workingSeconds={workingSeconds}
              liveThoughtSec={liveThoughtSec}
              liveThoughtSummary={liveThoughtSummary}
              liveReplyPreview={liveReplyPreview}
              liveWriting={liveWriting}
              liveCompletedFiles={liveCompletedFiles}
              onOpenFile={openFile}
              onRunSuggestedCommand={(cmd) => {
                setShowTerminal(true);
                setBottomTab('terminal');
                runTerminalCommand(cmd);
              }}
              onImplementPlan={(entry) => {
                if (!entry.implementationPrompt) return;
                setAiMessages((prev) =>
                  prev.map((item) =>
                    item.id === entry.id ? { ...item, planExecuted: true } : item,
                  ),
                );
                setAgentMode('build');
                triggerAgentPrompt(entry.implementationPrompt, 'build');
              }}
            />

            <div className="p-3 border-t border-neutral-800 bg-[#0A0A0A] space-y-2.5 relative z-10">
              <AgentModeBar mode={agentMode} onChange={setAgentMode} disabled={aiLoading} />

              {selectedSnippet && (
                <div className="flex items-center justify-between px-2.5 py-1.5 bg-neutral-900 border border-neutral-700 rounded text-[11px] text-neutral-200">
                  <span className="truncate font-mono">
                    Selected: {selectedSnippet.path} ({selectedSnippet.linesCount} lines)
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedSnippet(null)}
                    className="text-neutral-400 hover:text-white ml-2 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  triggerAgentPrompt();
                }}
                className="flex gap-2"
              >
                <input
                  ref={agentInputRef}
                  type="text"
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  placeholder={AGENT_MODE_META[agentMode].placeholder}
                  className="flex-1 px-2.5 py-2 text-xs bg-black border border-neutral-700 rounded-lg text-white focus:outline-none focus:border-white"
                />
                <button
                  type="submit"
                  disabled={aiLoading || !aiPrompt.trim()}
                  aria-label={`Send ${AGENT_MODE_META[agentMode].label} prompt`}
                  className="p-2 bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-50 cursor-pointer shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>
          </aside>
        </>
      )}
    </div>
  );
}
