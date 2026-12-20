import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Code2,
  Database,
  Download,
  ExternalLink,
  Eye,
  KeyRound,
  Layers,
  ListChecks,
  MessageSquare,
  Monitor,
  Plus,
  RefreshCw,
  Rocket,
  Send,
  Server,
  Smartphone,
  Sparkles,
  Ticket,
  Trash2,
  Wallet,
} from 'lucide-react';
import { authedFetch, authedStreamSse } from '../../lib/api';
import { AI_TIERS, getAiTierOption, getPlanDefinition } from '../../lib/plans';
import { downloadProjectZip } from '../../lib/zip';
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
import { StreamingCodeViewer } from './CodeHighlightView';
import { CodeStreamQueue } from './codeStreamQueue';
import { SplitHandle } from './SplitHandle';

interface PromptBuilderModeProps {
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
  onReplaceRoutes: (
    routes: Array<{
      method: 'GET' | 'POST' | 'PUT' | 'DELETE';
      routePath: string;
      description: string;
      handlerCode: string;
      usesSecrets: boolean;
    }>,
  ) => Promise<void>;
  onSaveRoute: (route: {
    id?: string;
    method: 'GET' | 'POST' | 'PUT' | 'DELETE';
    routePath: string;
    description: string;
    handlerCode: string;
    usesSecrets: boolean;
  }) => Promise<void>;
  onSeedCollection: (collectionName: string, rows: Array<Record<string, unknown>>) => Promise<void>;
  onCreateRecord: (collectionName: string, data: Record<string, unknown>) => Promise<DevProjectRecord>;
  onUpdateRecord: (recordId: string, patch: Record<string, unknown>) => Promise<DevProjectRecord | null>;
  onDeleteRecord: (recordId: string) => Promise<void>;
  onApplyRecordMutations: (
    mutations: Array<{ op: 'create' | 'update' | 'delete'; collectionName: string; id: string; data?: Record<string, unknown> }>,
  ) => Promise<void>;
  onSaveSecret: (keyName: string, plaintextValue: string) => Promise<void>;
  onSyncAndTestSecret: (keyName: string, plaintextValue?: string) => Promise<SecretSyncResult>;
  onDeleteSecret: (secretId: string) => Promise<void>;
  onPublishProject: (title: string, description: string, slug: string) => Promise<string>;
}

interface BuilderAiResponse {
  thoughtSummary?: string;
  reply: string;
  thoughtDurationSec?: number;
  appTitle: string;
  appDescription: string;
  html: string;
  css: string;
  js: string;
  collections: Array<{
    name: string;
    seedRecordsJson: string[];
  }>;
  apiRoutes: Array<{
    method: 'GET' | 'POST' | 'PUT' | 'DELETE';
    routePath: string;
    description: string;
    handlerCode: string;
    usesSecrets: boolean;
  }>;
  requiredSecrets: Array<{
    keyName: string;
    description: string;
  }>;
}

const DEFAULT_LEFT_WIDTH = 420;
const DEFAULT_CODE_SIDEBAR_WIDTH = 208;

export function PromptBuilderMode({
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
  onReplaceRoutes,
  onSeedCollection,
  onCreateRecord,
  onUpdateRecord,
  onDeleteRecord,
  onApplyRecordMutations,
  onSaveSecret,
  onSyncAndTestSecret,
  onDeleteSecret,
  onPublishProject,
}: PromptBuilderModeProps) {
  const [studioTab, setStudioTab] = useState<'build' | 'data' | 'apis' | 'secrets'>('build');
  const [leftPaneWidth, setLeftPaneWidth] = useState(DEFAULT_LEFT_WIDTH);
  const [codeSidebarWidth, setCodeSidebarWidth] = useState(DEFAULT_CODE_SIDEBAR_WIDTH);
  const [isResizingPane, setIsResizingPane] = useState(false);

  const [agentMode, setAgentMode] = useState<AgentMode>('build');
  const [aiTier, setAiTier] = useState<AiTier>('lite');
  const [prompt, setPrompt] = useState('');
  const [building, setBuilding] = useState(false);
  const [workingSec, setWorkingSec] = useState(0);
  const [liveThoughtSec, setLiveThoughtSec] = useState<number | null>(null);
  const [liveThoughtSummary, setLiveThoughtSummary] = useState('');
  const [liveReplyPreview, setLiveReplyPreview] = useState('');
  const [liveWriting, setLiveWriting] = useState<LiveWritingState | null>(null);
  const [liveCompletedFiles, setLiveCompletedFiles] = useState<RewrittenFileStat[]>([]);
  const [entries, setEntries] = useState<AgentActivityEntry[]>([]);

  const [streamingCodePath, setStreamingCodePath] = useState<string | null>(null);
  const [streamingCodeText, setStreamingCodeText] = useState('');
  const [liveStreamedFiles, setLiveStreamedFiles] = useState<Record<string, string>>({});
  const [viewMode, setViewMode] = useState<'preview' | 'code'>('preview');
  const [deviceSize, setDeviceSize] = useState<'desktop' | 'mobile'>('desktop');
  const [previewNonce, setPreviewNonce] = useState(0);
  const [selectedCodePath, setSelectedCodePath] = useState('index.html');

  // Secrets & Data quick management inside Builder
  const [suggestedSecrets, setSuggestedSecrets] = useState<Array<{ keyName: string; description: string }>>([]);
  const [secretKeyInput, setSecretKeyInput] = useState('');
  const [secretValInput, setSecretValInput] = useState('');
  const [secretError, setSecretError] = useState('');
  const [secretSyncing, setSecretSyncing] = useState(false);
  const [testingSecretKey, setTestingSecretKey] = useState<string | null>(null);
  const [secretSyncResult, setSecretSyncResult] = useState<SecretSyncResult | null>(null);
  const [secretHealthMap, setSecretHealthMap] = useState<
    Record<string, { status: number; durationMs: number; routePath: string }>
  >({});
  const [verifyingVault, setVerifyingVault] = useState(false);
  const [vaultVerifySummary, setVaultVerifySummary] = useState('');
  const [newColInput, setNewColInput] = useState('tasks');
  const [newRowJson, setNewRowJson] = useState('{"title":"Sample Item","status":"Open"}');

  // Publishing
  const [publishing, setPublishing] = useState(false);
  const [publishMessage, setPublishMessage] = useState('');
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const streamQueueRef = useRef<CodeStreamQueue | null>(null);
  const secretValInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      streamQueueRef.current?.dispose();
    };
  }, []);

  // Reset per-project ephemeral state on project switch
  useEffect(() => {
    setEntries([]);
    setSuggestedSecrets([]);
    setPublishMessage('');
    setSecretKeyInput('');
    setSecretValInput('');
    setSecretError('');
    setSecretSyncResult(null);
    setSecretHealthMap({});
    setVaultVerifySummary('');
    setSelectedCodePath('index.html');
    setPreviewNonce((n) => n + 1);
  }, [project.id]);

  const planDef = getPlanDefinition(currentPlan);

  useEffect(() => {
    if (!building) {
      setWorkingSec(0);
      return;
    }
    const start = Date.now();
    const id = window.setInterval(() => {
      setWorkingSec(Math.floor((Date.now() - start) / 1000));
    }, 250);
    return () => window.clearInterval(id);
  }, [building]);

  const htmlFile = files.find((f) => f.path === 'index.html')?.content || '';
  const cssFile = files.find((f) => f.path === 'styles.css')?.content || '';
  const jsFile = files.find((f) => f.path === 'app.js')?.content || '';

  const collectionsList = useMemo(() => {
    return Array.from(new Set(records.map((r) => r.collectionName)));
  }, [records]);

  const runtimeStateRef = useRef({ records, routes, secrets });
  runtimeStateRef.current = { records, routes, secrets };

  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const msg = event.data as {
        channel?: string;
        callId?: string;
        op?: string;
        collection?: string;
        id?: string;
        payload?: Record<string, unknown>;
        method?: string;
        routePath?: string;
      };
      if (msg?.channel !== 'huglies-runtime' || !msg.callId) return;

      const replyToIframe = (result: unknown, error?: string) => {
        iframeRef.current?.contentWindow?.postMessage(
          { channel: 'huglies-runtime-reply', callId: msg.callId, result, error },
          '*',
        );
      };

      try {
        if (msg.op === 'data.list') {
          const items = runtimeStateRef.current.records
            .filter((r) => r.collectionName === msg.collection)
            .map((r) => ({ id: r.id, ...r.data }));
          replyToIframe(items);
          return;
        }
        if (msg.op === 'data.create' && msg.collection) {
          const created = await onCreateRecord(msg.collection, msg.payload || {});
          replyToIframe({ id: created.id, ...created.data });
          return;
        }
        if (msg.op === 'data.update' && msg.id) {
          const updated = await onUpdateRecord(msg.id, msg.payload || {});
          replyToIframe(updated ? { id: updated.id, ...updated.data } : null);
          return;
        }
        if (msg.op === 'data.remove' && msg.id) {
          await onDeleteRecord(msg.id);
          replyToIframe({ ok: true });
          return;
        }
        if (msg.op === 'api.call') {
          const method = (msg.method || 'GET').toUpperCase();
          const cleanPath = '/' + String(msg.routePath || '/').replace(/^\/+/, '');
          const route = runtimeStateRef.current.routes.find(
            (r) =>
              r.method.toUpperCase() === method &&
              ('/' + r.routePath.replace(/^\/+/, '')) === cleanPath,
          );
          if (!route) {
            replyToIframe({ error: `No backend route for ${method} ${cleanPath}` });
            return;
          }
          const execRes = await authedFetch<{
            status: number;
            data: unknown;
            mutations: Array<{ op: 'create' | 'update' | 'delete'; collectionName: string; id: string; data?: Record<string, unknown> }>;
          }>('/api/runtime/execute', {
            method: 'POST',
            body: JSON.stringify({
              handlerCode: route.handlerCode,
              method,
              routePath: cleanPath,
              body: msg.payload ?? {},
              sealedSecrets: runtimeStateRef.current.secrets.map((s) => ({
                keyName: s.keyName,
                sealedEnvelope: s.sealedEnvelope,
              })),
              recordsSnapshot: runtimeStateRef.current.records.map((r) => ({
                id: r.id,
                collectionName: r.collectionName,
                data: r.data,
              })),
            }),
          });
          if (execRes.mutations?.length) {
            await onApplyRecordMutations(execRes.mutations);
          }
          replyToIframe(execRes.data);
          return;
        }
      } catch (err) {
        replyToIframe(null, err instanceof Error ? err.message : 'Runtime call failed');
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onCreateRecord, onUpdateRecord, onDeleteRecord, onApplyRecordMutations]);

  const previewSrcDoc = useMemo(() => {
    const bridgeScript = `
      <script>
        (function() {
          var pending = {};
          var seq = 0;
          window.addEventListener('message', function(ev) {
            var d = ev.data;
            if (!d || d.channel !== 'huglies-runtime-reply') return;
            var p = pending[d.callId];
            if (!p) return;
            delete pending[d.callId];
            if (d.error) p.reject(new Error(d.error));
            else p.resolve(d.result);
          });
          function invoke(msg) {
            return new Promise(function(resolve, reject) {
              var id = 'c_' + (++seq);
              pending[id] = { resolve: resolve, reject: reject };
              msg.channel = 'huglies-runtime';
              msg.callId = id;
              window.parent.postMessage(msg, '*');
            });
          }
          window.HugliesRuntime = {
            data: {
              list: function(collection) { return invoke({ op: 'data.list', collection: collection }); },
              create: function(collection, payload) { return invoke({ op: 'data.create', collection: collection, payload: payload }); },
              update: function(collection, id, patch) { return invoke({ op: 'data.update', collection: collection, id: id, payload: patch }); },
              remove: function(collection, id) { return invoke({ op: 'data.remove', collection: collection, id: id }); }
            },
            api: {
              call: function(method, routePath, payload) { return invoke({ op: 'api.call', method: method, routePath: routePath, payload: payload }); }
            }
          };
        })();
      </script>
    `;
    return `<!doctype html>
<html>
  <head>
    <meta charset="UTF-8" />
    <style>
      *, *::before, *::after { box-sizing: border-box; }
      body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #ffffff; color: #111111; }
      ${cssFile}
    </style>
  </head>
  <body>
    ${htmlFile}
    ${bridgeScript}
    <script>
      try {
        ${jsFile}
      } catch (err) {
        console.error(err);
      }
    </script>
  </body>
</html>`;
  }, [htmlFile, cssFile, jsFile, previewNonce]);

  const handleBuildPrompt = async (customPrompt?: string, overrideMode?: AgentMode) => {
    const q = (customPrompt ?? prompt).trim();
    if (!q || building) return;

    const activeMode = overrideMode ?? agentMode;
    const tierOpt = getAiTierOption(aiTier);
    if (tierOpt.proRequired && !planDef.allowsEliteModels) {
      onOpenPlans();
      return;
    }
    if (credits < tierOpt.creditCost) {
      setEntries((prev) => [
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

    if (!customPrompt) setPrompt('');
    const historySnapshot = entries.slice(-10).map((e) => ({ role: e.role, text: e.text }));
    setEntries((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', mode: activeMode, text: q }]);
    setBuilding(true);
    setLiveThoughtSec(null);
    setLiveThoughtSummary('');
    setLiveReplyPreview('');
    setLiveWriting(null);
    setLiveCompletedFiles([]);
    setLiveStreamedFiles({});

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
            activeFilePath: selectedCodePath,
            activeFileContent: activeCodeContent,
            projectFiles: [
              { path: 'index.html', language: 'html', content: htmlFile },
              { path: 'styles.css', language: 'css', content: cssFile },
              { path: 'app.js', language: 'javascript', content: jsFile },
            ],
            currentRoutes: routes.map((r) => ({
              method: r.method,
              routePath: r.routePath,
              description: r.description,
              handlerCode: r.handlerCode,
            })),
            currentCollections: collectionsList,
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
              assistError = typeof data.error === 'string' ? data.error : 'Assistant request failed.';
            }
          },
        );

        if (assistError) throw new Error(assistError);
        if (!assistRes) throw new Error('Stream ended without a completed response.');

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
        setEntries((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            mode: activeMode,
            thoughtDurationSec: done.thoughtDurationSec || capturedDur || 1,
            thoughtSummary: done.thoughtSummary || '',
            text: done.reply || '',
            planSteps: Array.isArray(done.planSteps) ? done.planSteps : undefined,
            targetFiles: Array.isArray(done.targetFiles) ? done.targetFiles : undefined,
            implementationPrompt: done.implementationPrompt || undefined,
            suggestedCommand: done.suggestedCommand || undefined,
          },
        ]);
      } catch (err) {
        setEntries((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            mode: activeMode,
            text: err instanceof Error ? err.message : 'Assistant request failed.',
          },
        ]);
      } finally {
        setBuilding(false);
      }
      return;
    }

    const previousContents: Record<string, string> = {
      'index.html': htmlFile,
      'styles.css': cssFile,
      'app.js': jsFile,
    };
    const rewrittenFiles: RewrittenFileStat[] = [];
    let built: BuilderAiResponse | null = null;
    let streamError: string | null = null;
    let capturedThoughtDur = 0;

    streamQueueRef.current?.dispose();
    const streamQueue = new CodeStreamQueue({
      onActivate: (filePath) => {
        setViewMode('code');
        setSelectedCodePath(filePath);
        setStreamingCodePath(filePath);
        setStreamingCodeText('');
        setLiveWriting({ path: filePath, lines: 1, sec: 0 });
      },
      onProgress: (filePath, _lang, text, lines, elapsedSec) => {
        setViewMode('code');
        setLiveStreamedFiles((prev) => ({ ...prev, [filePath]: text }));
        setSelectedCodePath(filePath);
        setStreamingCodePath(filePath);
        setStreamingCodeText(text);
        setLiveWriting({
          path: filePath,
          lines,
          sec: elapsedSec,
        });
      },
      onFinishFile: (filePath, _lang, finalContent, durationSec) => {
        const diff = computeFileDiffStats(previousContents[filePath] || '', finalContent);
        const stat: RewrittenFileStat = {
          path: filePath,
          added: diff.added,
          removed: diff.removed,
          durationSec,
        };
        if (!rewrittenFiles.some((rf) => rf.path === filePath)) {
          rewrittenFiles.push(stat);
        }
        setLiveStreamedFiles((prev) => ({ ...prev, [filePath]: finalContent }));
        setLiveCompletedFiles((prev) =>
          prev.some((p) => p.path === filePath) ? prev : [...prev, stat],
        );
        setStreamingCodePath(null);
        setStreamingCodeText('');
        setLiveWriting(null);
      },
    });
    streamQueueRef.current = streamQueue;

    try {
      await authedStreamSse(
        '/api/ai/builder/stream',
        {
          prompt: q,
          aiTier,
          projectName: project.name,
          currentFiles: { html: htmlFile, css: cssFile, js: jsFile },
          currentRoutes: routes.map((r) => ({
            method: r.method,
            routePath: r.routePath,
            description: r.description,
            handlerCode: r.handlerCode,
          })),
          currentCollections: collectionsList,
          secretKeys: secrets.map((s) => s.keyName),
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
            const lang = String(data.language || 'javascript');
            if (!filePath) return;
            setViewMode('code');
            streamQueue.pushStart(filePath, lang);
          } else if (eventName === 'file_delta') {
            const filePath = String(data.path || '');
            const lang = String(data.language || 'javascript');
            const content = String(data.content || '');
            if (!filePath) return;
            streamQueue.pushDelta(filePath, lang, content);
          } else if (eventName === 'file_done') {
            const filePath = String(data.path || '');
            const lang = String(data.language || 'javascript');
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
            setStreamingCodePath(null);
            setStreamingCodeText('');
            setLiveStreamedFiles({});
          } else if (eventName === 'done') {
            built = payload as BuilderAiResponse;
          } else if (eventName === 'error') {
            streamError = typeof data.error === 'string' ? data.error : 'App generation failed.';
          }
        },
      );

      if (streamError) {
        throw new Error(streamError);
      }
      if (!built) {
        throw new Error('Generation stream ended without a completed application bundle.');
      }

      const finalBuilt: BuilderAiResponse = built;
      const thoughtDur = finalBuilt.thoughtDurationSec || capturedThoughtDur || 2;
      const thoughtSum =
        finalBuilt.thoughtSummary ||
        `Structured ${finalBuilt.appTitle} frontend layout, real Firestore collections (${finalBuilt.collections?.length || 0}), and backend API endpoints (${finalBuilt.apiRoutes?.length || 0}).`;

      setLiveThoughtSec(thoughtDur);
      setLiveThoughtSummary(thoughtSum);
      setLiveReplyPreview(finalBuilt.reply);

      const fileSpecs = [
        { path: 'index.html', language: 'html', content: finalBuilt.html || '' },
        { path: 'styles.css', language: 'css', content: finalBuilt.css || '' },
        { path: 'app.js', language: 'javascript', content: finalBuilt.js || '' },
      ];
      for (const spec of fileSpecs) {
        streamQueue.pushDone(spec.path, spec.language, spec.content);
      }

      await Promise.all([
        streamQueue.waitForDrain(),
        (async () => {
          await onConsumeCredits(tierOpt.creditCost, aiTier);
          for (const spec of fileSpecs) {
            await onSaveFile(spec.path, spec.language, spec.content);
          }
          if (finalBuilt.apiRoutes?.length) {
            await onReplaceRoutes(finalBuilt.apiRoutes);
          }
          if (finalBuilt.collections?.length) {
            for (const col of finalBuilt.collections) {
              const parsedRows: Array<Record<string, unknown>> = [];
              for (const jsonStr of col.seedRecordsJson || []) {
                try {
                  const obj = JSON.parse(jsonStr);
                  if (obj && typeof obj === 'object') parsedRows.push(obj);
                } catch {
                  // Skip invalid JSON seed entry
                }
              }
              if (parsedRows.length > 0) {
                await onSeedCollection(col.name, parsedRows);
              }
            }
          }
        })(),
      ]);

      for (const spec of fileSpecs) {
        if (!rewrittenFiles.some((rf) => rf.path === spec.path)) {
          const diff = computeFileDiffStats(previousContents[spec.path] || '', spec.content);
          rewrittenFiles.push({
            path: spec.path,
            added: diff.added,
            removed: diff.removed,
            durationSec: 1,
          });
        }
      }

      const editedRoutes = (finalBuilt.apiRoutes || []).map((r) => `${r.method} ${r.routePath}`);

      setSuggestedSecrets(finalBuilt.requiredSecrets || []);
      setEntries((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          mode: 'build',
          thoughtDurationSec: thoughtDur,
          thoughtSummary: thoughtSum,
          text: `${finalBuilt.reply} (${finalBuilt.collections?.length || 0} collection(s), ${finalBuilt.apiRoutes?.length || 0} route(s) connected).`,
          rewrittenFiles,
          editedRoutes,
        },
      ]);
      setLiveStreamedFiles({});
      setPreviewNonce((n) => n + 1);
      await new Promise((r) => setTimeout(r, 700));
      setViewMode('preview');
    } catch (err) {
      streamQueue.reset();
      setEntries((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: err instanceof Error ? err.message : 'App generation failed.',
        },
      ]);
    } finally {
      streamQueue.dispose();
      streamQueueRef.current = null;
      setStreamingCodePath(null);
      setStreamingCodeText('');
      setLiveStreamedFiles({});
      setLiveWriting(null);
      setBuilding(false);
    }
  };

  const handlePublish = async () => {
    if (!planDef.allowsPublish) {
      onOpenPlans();
      setPublishMessage('Pro plan required to publish live.');
      return;
    }
    setPublishing(true);
    setPublishMessage('');
    try {
      const url = await onPublishProject(
        project.name,
        project.description || 'Built with Huglies Prompt Builder',
        project.slug,
      );
      setPublishMessage(`Published live at ${url}`);
    } catch (err) {
      setPublishMessage(err instanceof Error ? err.message : 'Publish failed');
    } finally {
      setPublishing(false);
    }
  };

  const applySecretSyncOutcome = (syncRes: SecretSyncResult) => {
    setSecretSyncResult(syncRes);
    setSecretHealthMap((prev) => ({
      ...prev,
      [syncRes.keyName]: {
        status: syncRes.testResult.status,
        durationMs: syncRes.testResult.durationMs,
        routePath: `${syncRes.wiredRoute.method} ${syncRes.wiredRoute.routePath}`,
      },
    }));
    setPreviewNonce((n) => n + 1);
    setEntries((prev) => [
      ...prev,
      {
        id: `sec-${Date.now()}`,
        role: 'assistant',
        mode: 'build',
        text: `Synced secret ${syncRes.keyName}: ${syncRes.routeAction} route ${syncRes.wiredRoute.method} ${syncRes.wiredRoute.routePath}, refreshed live preview, and verified HTTP ${syncRes.testResult.status} in ${syncRes.testResult.durationMs}ms.`,
        editedRoutes: [`${syncRes.wiredRoute.method} ${syncRes.wiredRoute.routePath}`],
      },
    ]);
  };

  const handleVerifyAllSecrets = async () => {
    if (!planDef.allowsSecrets) {
      onOpenPlans();
      return;
    }
    setVerifyingVault(true);
    setVaultVerifySummary('');
    try {
      const res = await authedFetch<{
        ok: boolean;
        unsealedKeys: string[];
        failedKeys: string[];
      }>('/api/secrets/verify', {
        method: 'POST',
        body: JSON.stringify({
          sealedSecrets: secrets.map((s) => ({
            keyName: s.keyName,
            sealedEnvelope: s.sealedEnvelope,
          })),
        }),
      });
      if (res.failedKeys.length === 0) {
        setVaultVerifySummary(`All ${res.unsealedKeys.length} secret(s) verified with server sealing key.`);
      } else {
        setVaultVerifySummary(`Re-seal needed for: ${res.failedKeys.join(', ')}`);
      }
    } catch (err) {
      setVaultVerifySummary(err instanceof Error ? err.message : 'Vault check failed.');
    } finally {
      setVerifyingVault(false);
    }
  };

  const handleDownloadZip = () => {
    if (!planDef.allowsZip) {
      onOpenPlans();
      return;
    }
    const exportFiles = files.map((f) => ({ path: f.path, content: f.content }));
    if (routes.length > 0) {
      exportFiles.push({
        path: 'backend-routes.json',
        content: JSON.stringify(
          routes.map((r) => ({
            method: r.method,
            routePath: r.routePath,
            description: r.description,
            handlerCode: r.handlerCode,
          })),
          null,
          2,
        ),
      });
    }
    downloadProjectZip(project.slug || project.name, exportFiles);
  };

  const modeQuickActions =
    agentMode === 'plan'
      ? [
          {
            label: 'Plan user accounts, roles & audit log',
            prompt: 'Plan an architecture for user roles, permissions, and audit history for this app',
            icon: ListChecks,
          },
          {
            label: 'Design REST APIs & Firestore collections',
            prompt: 'Plan clean REST API endpoints and normalized data collections for this project',
            icon: Server,
          },
        ]
      : agentMode === 'ask'
      ? [
          {
            label: 'Explain how the frontend & APIs connect',
            prompt: 'Explain how index.html, styles.css, app.js, and backend routes currently work together',
            icon: BookOpen,
          },
          {
            label: 'Audit data handling & missing edge cases',
            prompt: 'Review the current app files and backend routes for bugs or missing validation',
            icon: Code2,
          },
        ]
      : agentMode === 'chat'
      ? [
          {
            label: 'Brainstorm features to make this app stand out',
            prompt: 'Let us brainstorm high-impact features we could add to this project',
            icon: MessageSquare,
          },
          {
            label: 'Discuss best practices for state & API errors',
            prompt: 'What clean patterns should we use for client loading and error states here?',
            icon: Sparkles,
          },
        ]
      : [
          {
            label: 'Support Ticket Desk with priority API & live tickets',
            prompt: 'Build a Customer Support Ticket Desk with priority stats API and live ticket submission',
            icon: Ticket,
          },
          {
            label: 'Expense Portal with real budget totals API',
            prompt: 'Build an Expense Reimbursement Portal with real budget totals API and receipt notes',
            icon: Wallet,
          },
          {
            label: 'Event RSVP & Check-in App with webhook secret check',
            prompt: 'Build an Event RSVP & Check-in App with attendee count API and webhook secret check',
            icon: Layers,
          },
        ];

  const virtualCodeFiles = [
    { path: 'index.html', content: liveStreamedFiles['index.html'] ?? htmlFile },
    { path: 'styles.css', content: liveStreamedFiles['styles.css'] ?? cssFile },
    { path: 'app.js', content: liveStreamedFiles['app.js'] ?? jsFile },
    {
      path: 'backend-routes.js',
      content: routes
        .map(
          (r) =>
            `/* ${r.method} ${r.routePath} — ${r.description} */\n${r.handlerCode}`,
        )
        .join('\n\n'),
    },
  ];
  const activeCodeContent =
    virtualCodeFiles.find((f) => f.path === selectedCodePath)?.content || '';

  const isBuildDark = studioTab === 'build';

  return (
    <div className="flex h-full bg-neutral-50 text-black overflow-hidden">
      {/* Resizable Left Prompt Builder Pane */}
      <aside
        style={{ width: leftPaneWidth }}
        className={`shrink-0 flex flex-col overflow-hidden ${
          isBuildDark ? 'bg-black text-neutral-100' : 'bg-white text-black'
        }`}
      >
        <div
          className={`px-3.5 py-2.5 border-b flex items-center justify-between gap-2 ${
            isBuildDark ? 'bg-[#0A0A0A] border-neutral-800' : 'bg-white border-neutral-200'
          }`}
        >
          <div
            className={`flex items-center gap-1 p-1 rounded-lg ${
              isBuildDark ? 'bg-neutral-900' : 'bg-neutral-100'
            }`}
          >
            {(
              [
                ['build', 'Build', Sparkles],
                ['data', 'Data', Database],
                ['apis', 'APIs', Server],
                ['secrets', 'Secrets', KeyRound],
              ] as const
            ).map(([id, label, Icon]) => {
              const active = studioTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setStudioTab(id)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? isBuildDark
                        ? 'bg-white text-black'
                        : 'bg-black text-white'
                      : isBuildDark
                      ? 'text-neutral-400 hover:text-white'
                      : 'text-neutral-600 hover:text-black'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  {label}
                </button>
              );
            })}
          </div>
          <span
            className={`text-[11px] tabular-nums whitespace-nowrap shrink-0 ${
              isBuildDark ? 'text-neutral-500' : 'text-neutral-500'
            }`}
          >
            {records.length} · {routes.length} · {secrets.length}
          </span>
        </div>

        {studioTab === 'build' && (
          <>
            <AgentActivityFeed
              title="Prompt Builder"
              subtitle={AGENT_MODE_META[agentMode].shortHint}
              quickActions={modeQuickActions}
              onQuickAction={(p) => handleBuildPrompt(p)}
              entries={entries}
              loading={building}
              workingSeconds={workingSec}
              liveThoughtSec={liveThoughtSec}
              liveThoughtSummary={liveThoughtSummary}
              liveReplyPreview={liveReplyPreview}
              liveWriting={liveWriting}
              liveCompletedFiles={liveCompletedFiles}
              onOpenFile={(filePath) => {
                setSelectedCodePath(filePath);
                setViewMode('code');
              }}
              onImplementPlan={(entry) => {
                if (!entry.implementationPrompt) return;
                setEntries((prev) =>
                  prev.map((item) =>
                    item.id === entry.id ? { ...item, planExecuted: true } : item,
                  ),
                );
                setAgentMode('build');
                handleBuildPrompt(entry.implementationPrompt, 'build');
              }}
            />

            <div className="p-3 border-t border-neutral-800 space-y-2.5 bg-[#0A0A0A]">
              <AgentModeBar mode={agentMode} onChange={setAgentMode} disabled={building} />

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-neutral-400">AI Model</span>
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
                  aria-label="Select Builder AI tier"
                  className="text-[11px] font-medium px-2 py-1 bg-neutral-900 border border-neutral-700 rounded-md text-neutral-200 focus:outline-none"
                >
                  {AI_TIERS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label} ({t.creditCost} cr){t.proRequired && !planDef.allowsEliteModels ? ' · Pro' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleBuildPrompt();
                }}
                className="flex items-end gap-2"
              >
                <textarea
                  rows={3}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleBuildPrompt();
                    }
                  }}
                  placeholder={AGENT_MODE_META[agentMode].placeholder}
                  className="flex-1 text-xs p-2.5 bg-black border border-neutral-700 text-white placeholder-neutral-500 rounded-lg resize-none focus:outline-none focus:border-white"
                />
                <button
                  type="submit"
                  disabled={building || !prompt.trim()}
                  aria-label={`Run ${AGENT_MODE_META[agentMode].label} mode`}
                  className="p-2.5 bg-white text-black rounded-lg hover:bg-neutral-200 disabled:opacity-50 cursor-pointer shrink-0"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </div>
          </>
        )}

        {studioTab === 'data' && (
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <div className="space-y-2">
              <div className="text-xs font-semibold text-black">Quick Insert Record</div>
              <input
                type="text"
                value={newColInput}
                onChange={(e) => setNewColInput(e.target.value)}
                placeholder="Collection name"
                className="w-full px-2.5 py-1.5 text-xs font-mono border border-neutral-300 rounded-lg"
              />
              <textarea
                rows={3}
                value={newRowJson}
                onChange={(e) => setNewRowJson(e.target.value)}
                className="w-full p-2 text-xs font-mono border border-neutral-300 rounded-lg"
              />
              <button
                type="button"
                onClick={async () => {
                  try {
                    const obj = JSON.parse(newRowJson);
                    await onCreateRecord(newColInput.trim() || 'tasks', obj);
                  } catch {
                    // ignore invalid JSON
                  }
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-black rounded-lg hover:bg-neutral-800 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Record
              </button>
            </div>
            <div className="border-t border-neutral-200 pt-3 space-y-2">
              <div className="text-xs font-semibold text-black">
                Firestore Records ({records.length})
              </div>
              {records.map((r) => (
                <div
                  key={r.id}
                  className="p-2.5 bg-neutral-50 border border-neutral-200 rounded-lg flex items-start justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-[11px] font-mono font-semibold text-black">{r.collectionName}</div>
                    <pre className="text-[11px] font-mono text-neutral-700 whitespace-pre-wrap break-all">
                      {JSON.stringify(r.data)}
                    </pre>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteRecord(r.id)}
                    className="text-neutral-400 hover:text-black cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {studioTab === 'apis' && (
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            <div className="text-xs font-semibold text-black">
              Active Backend API Routes ({routes.length})
            </div>
            <p className="text-[11px] text-neutral-500">
              Switch to Code IDE & Backend to edit handler code or test endpoints directly.
            </p>
            {routes.map((r) => (
              <div key={r.id} className="p-3 bg-neutral-50 border border-neutral-200 rounded-lg space-y-1">
                <div className="text-xs font-mono font-semibold text-black">
                  {r.method} {r.routePath}
                </div>
                <div className="text-[11px] text-neutral-600">{r.description}</div>
              </div>
            ))}
          </div>
        )}

        {studioTab === 'secrets' && (
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-black">Sealed Environment Secrets</div>
              {planDef.allowsSecrets && secrets.length > 0 && (
                <button
                  type="button"
                  onClick={handleVerifyAllSecrets}
                  disabled={verifyingVault}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-neutral-100 border border-neutral-300 rounded hover:bg-neutral-200 cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${verifyingVault ? 'animate-spin' : ''}`} />
                  {verifyingVault ? 'Checking...' : 'Verify All'}
                </button>
              )}
            </div>

            {!planDef.allowsSecrets ? (
              <div className="p-3.5 bg-neutral-100 border border-neutral-300 rounded-xl space-y-2.5">
                <div className="text-xs font-semibold text-black">Secrets Vault requires Pro ($20/mo)</div>
                <p className="text-[11px] text-neutral-700 leading-relaxed">
                  Upgrade to Pro to store AES-256-GCM encrypted API keys, auto-wire backend routes, and run live verification tests.
                </p>
                <button
                  type="button"
                  onClick={onOpenPlans}
                  className="w-full py-1.5 text-xs font-semibold text-white bg-black rounded-lg hover:bg-neutral-800 cursor-pointer"
                >
                  Upgrade to Pro ($20/mo)
                </button>
              </div>
            ) : (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setSecretError('');
                  const key = secretKeyInput.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
                  if (!key || !secretValInput.trim()) {
                    setSecretError('Enter both key name and value.');
                    return;
                  }
                  setSecretSyncing(true);
                  try {
                    if (onSyncAndTestSecret) {
                      const synced = await onSyncAndTestSecret(key, secretValInput.trim());
                      applySecretSyncOutcome(synced);
                    } else {
                      await onSaveSecret(key, secretValInput.trim());
                    }
                    setSecretKeyInput('');
                    setSecretValInput('');
                  } catch (err) {
                    setSecretError(err instanceof Error ? err.message : 'Unable to seal and sync secret.');
                  } finally {
                    setSecretSyncing(false);
                  }
                }}
                className="space-y-2"
              >
                <input
                  type="text"
                  value={secretKeyInput}
                  onChange={(e) => setSecretKeyInput(e.target.value)}
                  placeholder="API_SECRET_KEY"
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-neutral-300 rounded-lg uppercase"
                />
                <input
                  ref={secretValInputRef}
                  type="password"
                  value={secretValInput}
                  onChange={(e) => setSecretValInput(e.target.value)}
                  placeholder="Secret value"
                  className="w-full px-2.5 py-1.5 text-xs border border-neutral-300 rounded-lg"
                />
                {secretError && <p className="text-xs text-black font-medium">{secretError}</p>}
                <button
                  type="submit"
                  disabled={secretSyncing}
                  className="w-full py-1.5 text-xs font-semibold text-white bg-black rounded-lg hover:bg-neutral-800 disabled:opacity-60 cursor-pointer"
                >
                  {secretSyncing ? 'Sealing, Wiring & Testing...' : 'Seal, Auto-Wire & Test Secret'}
                </button>
              </form>
            )}

            {vaultVerifySummary && (
              <div className="p-2.5 bg-neutral-100 border border-neutral-300 rounded-lg text-[11px] font-medium text-black">
                {vaultVerifySummary}
              </div>
            )}

            {secretSyncResult && (
              <div className="p-3 bg-black text-neutral-100 rounded-lg border border-neutral-800 space-y-1.5">
                <div className="text-[11px] font-mono font-semibold text-white">
                  {secretSyncResult.keyName} · {secretSyncResult.routeAction} {secretSyncResult.wiredRoute.method} {secretSyncResult.wiredRoute.routePath}
                </div>
                <div className="text-[11px] font-mono text-neutral-400 tabular-nums">
                  Sealed · Route Wired · Preview Refreshed · HTTP {secretSyncResult.testResult.status} ({secretSyncResult.testResult.durationMs}ms)
                </div>
                <pre className="text-[11px] font-mono text-neutral-300 whitespace-pre-wrap break-all">
                  {JSON.stringify(secretSyncResult.testResult.data, null, 2)}
                </pre>
              </div>
            )}

            {suggestedSecrets.length > 0 && (
              <div className="p-2.5 bg-neutral-100 border border-neutral-300 rounded-lg space-y-1">
                <div className="text-[11px] font-semibold text-black">Suggested by last build</div>
                {suggestedSecrets.map((s) => (
                  <button
                    key={s.keyName}
                    type="button"
                    onClick={() => {
                      setSecretKeyInput(s.keyName);
                      requestAnimationFrame(() => secretValInputRef.current?.focus());
                    }}
                    className="block text-[11px] font-mono text-neutral-800 hover:underline cursor-pointer"
                  >
                    + {s.keyName}
                  </button>
                ))}
              </div>
            )}

            <div className="space-y-2">
              {secrets.map((s) => {
                const health = secretHealthMap[s.keyName];
                return (
                  <div
                    key={s.id}
                    className="p-2.5 bg-neutral-50 border border-neutral-200 rounded-lg flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-mono font-semibold text-black truncate">{s.keyName}</div>
                      <div className="text-[11px] font-mono text-neutral-500 truncate">
                        {s.maskedPreview}
                        {health ? ` · HTTP ${health.status} (${health.durationMs}ms)` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {planDef.allowsSecrets && (
                        <button
                          type="button"
                          onClick={async () => {
                            setSecretError('');
                            setTestingSecretKey(s.keyName);
                            try {
                              const synced = await onSyncAndTestSecret(s.keyName);
                              applySecretSyncOutcome(synced);
                            } catch (err) {
                              setSecretError(err instanceof Error ? err.message : 'Test failed');
                            } finally {
                              setTestingSecretKey(null);
                            }
                          }}
                          disabled={testingSecretKey === s.keyName}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-white border border-neutral-300 rounded text-black hover:bg-neutral-100 cursor-pointer"
                        >
                          <RefreshCw className={`w-3 h-3 ${testingSecretKey === s.keyName ? 'animate-spin' : ''}`} />
                          {testingSecretKey === s.keyName ? '...' : 'Test'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDeleteSecret(s.id)}
                        className="text-neutral-400 hover:text-black cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </aside>

      <SplitHandle
        orientation="vertical"
        theme={isBuildDark ? 'dark' : 'light'}
        ariaLabel="Resize Builder and Preview split"
        onDragChange={setIsResizingPane}
        onResizeDelta={(delta) =>
          setLeftPaneWidth((w) => Math.max(300, Math.min(720, w + delta)))
        }
        onReset={() => setLeftPaneWidth(DEFAULT_LEFT_WIDTH)}
      />

      {/* Right Preview / Code Pane */}
      <div className="flex-1 flex flex-col min-w-0">
        <div className="bg-white border-b border-neutral-200 px-5 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg">
              <button
                type="button"
                onClick={() => setViewMode('preview')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  viewMode === 'preview'
                    ? 'bg-black text-white'
                    : 'text-neutral-600 hover:text-black'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                Preview
              </button>
              <button
                type="button"
                onClick={() => setViewMode('code')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  viewMode === 'code'
                    ? 'bg-black text-white'
                    : 'text-neutral-600 hover:text-black'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
                Code
              </button>
            </div>

            {viewMode === 'preview' && (
              <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setDeviceSize('desktop')}
                  title="Desktop preview"
                  className={`p-1.5 rounded-md cursor-pointer ${
                    deviceSize === 'desktop' ? 'bg-black text-white' : 'text-neutral-500'
                  }`}
                >
                  <Monitor className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setDeviceSize('mobile')}
                  title="Mobile preview"
                  className={`p-1.5 rounded-md cursor-pointer ${
                    deviceSize === 'mobile' ? 'bg-black text-white' : 'text-neutral-500'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewNonce((n) => n + 1)}
                  title="Reload preview"
                  className="p-1.5 rounded-md text-neutral-600 hover:text-black cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            {publishMessage && (
              <span className="text-xs text-black font-medium">{publishMessage}</span>
            )}
            <button
              type="button"
              onClick={handleDownloadZip}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-black bg-neutral-100 border border-neutral-300 rounded-lg hover:bg-neutral-200 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              ZIP{!planDef.allowsZip ? ' · Starter' : ''}
            </button>
            {project.published && project.publishedUrl && (
              <a
                href={project.publishedUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-black bg-neutral-100 border border-neutral-300 rounded-lg hover:bg-neutral-200 whitespace-nowrap shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open Live App
              </a>
            )}
            <button
              type="button"
              onClick={handlePublish}
              disabled={publishing}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-black rounded-lg hover:bg-neutral-800 disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Rocket className="w-3.5 h-3.5" />
              {publishing
                ? 'Publishing...'
                : !planDef.allowsPublish
                ? 'Publish · Pro'
                : project.published
                ? 'Republish'
                : 'Publish'}
            </button>
          </div>
        </div>

        {viewMode === 'preview' ? (
          <div className="flex-1 p-5 overflow-hidden flex flex-col items-center justify-center bg-neutral-100">
            <div
              className={`h-full bg-white border border-neutral-200 rounded-xl overflow-hidden flex flex-col transition-all ${
                deviceSize === 'mobile' ? 'w-[390px] max-w-full' : 'w-full'
              }`}
            >
              <div className="px-4 py-2 bg-neutral-50 border-b border-neutral-200 flex items-center justify-between text-[11px] text-neutral-600">
                <span className="font-mono truncate">
                  preview://{project.slug}.huglies.ai
                </span>
                <span>Real Data & Backend Connected</span>
              </div>
              <iframe
                ref={iframeRef}
                title="Built App Preview"
                sandbox="allow-scripts allow-forms"
                srcDoc={previewSrcDoc}
                className={`w-full flex-1 border-0 bg-white ${
                  isResizingPane ? 'pointer-events-none' : ''
                }`}
              />
            </div>
          </div>
        ) : (
          <div className="flex-1 flex min-h-0 bg-black text-neutral-100 overflow-hidden">
            <div
              style={{ width: codeSidebarWidth }}
              className="bg-[#0A0A0A] p-2 space-y-1 shrink-0 overflow-y-auto"
            >
              {virtualCodeFiles.map((vf) => (
                <button
                  key={vf.path}
                  type="button"
                  onClick={() => setSelectedCodePath(vf.path)}
                  className={`w-full text-left px-3 py-2 rounded-md text-xs font-mono cursor-pointer truncate ${
                    selectedCodePath === vf.path
                      ? 'bg-white text-black font-semibold'
                      : 'text-neutral-400 hover:bg-neutral-900 hover:text-white'
                  }`}
                >
                  {vf.path}
                </button>
              ))}
            </div>
            <SplitHandle
              orientation="vertical"
              theme="dark"
              ariaLabel="Resize Code file sidebar"
              onResizeDelta={(delta) =>
                setCodeSidebarWidth((w) => Math.max(140, Math.min(340, w + delta)))
              }
              onReset={() => setCodeSidebarWidth(DEFAULT_CODE_SIDEBAR_WIDTH)}
            />
            <StreamingCodeViewer
              code={
                streamingCodePath && streamingCodePath === selectedCodePath
                  ? streamingCodeText
                  : activeCodeContent
              }
              language={
                selectedCodePath.endsWith('.html')
                  ? 'html'
                  : selectedCodePath.endsWith('.css')
                  ? 'css'
                  : 'javascript'
              }
              streaming={Boolean(streamingCodePath && streamingCodePath === selectedCodePath)}
              fileName={selectedCodePath}
            />
          </div>
        )}
      </div>
    </div>
  );
}
