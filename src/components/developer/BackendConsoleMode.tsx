import { useEffect, useMemo, useState } from 'react';
import {
  Database,
  ExternalLink,
  KeyRound,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  Server,
  Trash2,
} from 'lucide-react';
import { authedFetch } from '../../lib/api';
import { getPlanDefinition } from '../../lib/plans';
import type {
  DevProject,
  DevProjectApiRoute,
  DevProjectRecord,
  DevProjectSecret,
  PlanTier,
  SecretSyncResult,
} from '../../types/workspace';

interface BackendConsoleModeProps {
  project: DevProject;
  records: DevProjectRecord[];
  routes: DevProjectApiRoute[];
  secrets: DevProjectSecret[];
  currentPlan?: PlanTier;
  onOpenPlans?: () => void;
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
  onApplyRecordMutations: (
    mutations: Array<{ op: 'create' | 'update' | 'delete'; collectionName: string; id: string; data?: Record<string, unknown> }>,
  ) => Promise<void>;
  onSaveSecret: (keyName: string, plaintextValue: string) => Promise<void>;
  onSyncAndTestSecret?: (keyName: string, plaintextValue?: string) => Promise<SecretSyncResult>;
  onDeleteSecret: (secretId: string) => Promise<void>;
  onPublishProject: (title: string, description: string, slug: string) => Promise<string>;
}

export function BackendConsoleMode({
  project,
  records,
  routes,
  secrets,
  currentPlan = 'free',
  onOpenPlans,
  onCreateRecord,
  onDeleteRecord,
  onSaveRoute,
  onDeleteRoute,
  onApplyRecordMutations,
  onSaveSecret,
  onSyncAndTestSecret,
  onDeleteSecret,
  onPublishProject,
}: BackendConsoleModeProps) {
  const planDef = getPlanDefinition(currentPlan);
  const [tab, setTab] = useState<'data' | 'api' | 'secrets' | 'publish'>('data');

  // Data tab state
  const collections = useMemo(
    () => Array.from(new Set(records.map((r) => r.collectionName))),
    [records],
  );
  const [selectedCollection, setSelectedCollection] = useState(collections[0] || 'tasks');
  const [newCollectionName, setNewCollectionName] = useState('');
  const [newRecordJson, setNewRecordJson] = useState('{\n  "title": "New record",\n  "status": "Open"\n}');
  const [dataError, setDataError] = useState('');

  // API tab state
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(routes[0]?.id || null);
  const activeRoute = routes.find((r) => r.id === selectedRouteId) || routes[0] || null;
  const [routeMethod, setRouteMethod] = useState<'GET' | 'POST' | 'PUT' | 'DELETE'>(
    activeRoute?.method || 'GET',
  );
  const [routePath, setRoutePath] = useState(activeRoute?.routePath || '/hello');
  const [routeDesc, setRouteDesc] = useState(activeRoute?.description || '');
  const [routeCode, setRouteCode] = useState(
    activeRoute?.handlerCode || `return res.status(200).json({ ok: true, items: db.list('tasks') });`,
  );
  const [testBody, setTestBody] = useState('{}');
  const [testResult, setTestResult] = useState<{ status: number; durationMs: number; body: string } | null>(null);
  const [runningApi, setRunningApi] = useState(false);

  // Secrets tab state
  const [secretKeyName, setSecretKeyName] = useState('');
  const [secretValue, setSecretValue] = useState('');
  const [secretError, setSecretError] = useState('');
  const [sealing, setSealing] = useState(false);
  const [secretSyncResult, setSecretSyncResult] = useState<SecretSyncResult | null>(null);
  const [testingKey, setTestingKey] = useState<string | null>(null);

  // Publish tab state
  const [pubTitle, setPubTitle] = useState(project.name);
  const [pubDesc, setPubDesc] = useState(project.description || '');
  const [pubSlug, setPubSlug] = useState(project.slug);
  const [publishing, setPublishing] = useState(false);
  const [pubStatus, setPubStatus] = useState('');

  // Reset and resync cross-project and cross-mode state
  useEffect(() => {
    setPubTitle(project.name);
    setPubDesc(project.description || '');
    setPubSlug(project.slug);
    setPubStatus('');
    setTestResult(null);
    setSecretSyncResult(null);
    setSecretError('');
  }, [project.id, project.name, project.description, project.slug]);

  useEffect(() => {
    if (collections.length > 0 && !collections.includes(selectedCollection)) {
      setSelectedCollection(collections[0]);
    }
  }, [collections, selectedCollection]);

  useEffect(() => {
    if (routes.length === 0) {
      setSelectedRouteId(null);
      return;
    }
    const found = routes.find((r) => r.id === selectedRouteId) || routes[0];
    if (found && found.id !== selectedRouteId) {
      setSelectedRouteId(found.id);
      setRouteMethod(found.method);
      setRoutePath(found.routePath);
      setRouteDesc(found.description);
      setRouteCode(found.handlerCode);
    }
  }, [routes, selectedRouteId]);

  const filteredRecords = records.filter((r) => r.collectionName === selectedCollection);

  const handleAddRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    setDataError('');
    try {
      const parsed = JSON.parse(newRecordJson);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setDataError('Record payload must be a JSON object.');
        return;
      }
      const targetCol = newCollectionName.trim() || selectedCollection;
      await onCreateRecord(targetCol, parsed);
      setSelectedCollection(targetCol);
      setNewCollectionName('');
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Invalid JSON payload.');
    }
  };

  const selectRoute = (r: DevProjectApiRoute) => {
    setSelectedRouteId(r.id);
    setRouteMethod(r.method);
    setRoutePath(r.routePath);
    setRouteDesc(r.description);
    setRouteCode(r.handlerCode);
  };

  const handleSaveCurrentRoute = async () => {
    await onSaveRoute({
      id: activeRoute?.id,
      method: routeMethod,
      routePath: routePath.startsWith('/') ? routePath : '/' + routePath,
      description: routeDesc,
      handlerCode: routeCode,
      usesSecrets: routeCode.includes('secrets.'),
    });
  };

  const handleTestRoute = async () => {
    setRunningApi(true);
    const start = Date.now();
    try {
      let parsedBody: unknown = {};
      if (routeMethod !== 'GET') {
        parsedBody = JSON.parse(testBody || '{}');
      }
      const res = await authedFetch<{
        status: number;
        data: unknown;
        mutations: Array<{ op: 'create' | 'update' | 'delete'; collectionName: string; id: string; data?: Record<string, unknown> }>;
      }>('/api/runtime/execute', {
        method: 'POST',
        body: JSON.stringify({
          handlerCode: routeCode,
          method: routeMethod,
          routePath,
          body: parsedBody,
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
      setTestResult({
        status: res.status,
        durationMs: Date.now() - start,
        body: JSON.stringify(res.data, null, 2),
      });
    } catch (err) {
      setTestResult({
        status: 500,
        durationMs: Date.now() - start,
        body: err instanceof Error ? err.message : 'Execution failed',
      });
    } finally {
      setRunningApi(false);
    }
  };

  const handleAddSecret = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecretError('');
    if (!planDef.allowsSecrets) {
      onOpenPlans?.();
      setSecretError('Project Secrets Vault requires the Pro plan ($20/mo) or higher.');
      return;
    }
    const normalizedKey = secretKeyName.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    if (!normalizedKey || !secretValue.trim()) {
      setSecretError('Provide both a valid key name and secret value.');
      return;
    }
    setSealing(true);
    try {
      if (onSyncAndTestSecret) {
        const synced = await onSyncAndTestSecret(normalizedKey, secretValue.trim());
        setSecretSyncResult(synced);
      } else {
        await onSaveSecret(normalizedKey, secretValue.trim());
      }
      setSecretKeyName('');
      setSecretValue('');
    } catch (err) {
      setSecretError(err instanceof Error ? err.message : 'Unable to seal secret.');
    } finally {
      setSealing(false);
    }
  };

  const handleTestExistingSecret = async (keyName: string) => {
    if (!onSyncAndTestSecret) return;
    setSecretError('');
    setTestingKey(keyName);
    try {
      const synced = await onSyncAndTestSecret(keyName);
      setSecretSyncResult(synced);
    } catch (err) {
      setSecretError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setTestingKey(null);
    }
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planDef.allowsPublish) {
      onOpenPlans?.();
      setPubStatus('Live publishing requires Pro ($20/mo) or higher.');
      return;
    }
    setPublishing(true);
    setPubStatus('');
    try {
      const cleanSlug = pubSlug.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-');
      const url = await onPublishProject(pubTitle.trim() || project.name, pubDesc.trim(), cleanSlug);
      setPubStatus(`Published live at ${url}`);
    } catch (err) {
      setPubStatus(err instanceof Error ? err.message : 'Publish failed');
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-neutral-50 text-black">
      <div className="bg-white border-b border-neutral-200 px-6 py-3 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg overflow-x-auto">
          {(
            [
              ['data', 'Real Data', Database],
              ['api', 'Backend APIs', Server],
              ['secrets', 'Secrets Vault', KeyRound],
              ['publish', 'Publishing', Rocket],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                tab === id
                  ? 'bg-black text-white'
                  : 'text-neutral-600 hover:text-black'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>
        <span className="text-xs text-neutral-500 tabular-nums">
          {records.length} records · {routes.length} endpoints · {secrets.length} sealed secrets
        </span>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        {tab === 'data' && (
          <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-4 bg-white border border-neutral-200 rounded-xl p-4 space-y-4">
              <h3 className="text-sm font-semibold text-black">Collections</h3>
              <div className="space-y-1">
                {collections.map((col) => (
                  <button
                    key={col}
                    type="button"
                    onClick={() => setSelectedCollection(col)}
                    className={`w-full text-left px-3 py-2 rounded-lg text-xs font-mono cursor-pointer flex items-center justify-between ${
                      selectedCollection === col
                        ? 'bg-black text-white font-semibold'
                        : 'text-neutral-700 hover:bg-neutral-100'
                    }`}
                  >
                    <span>{col}</span>
                    <span className="tabular-nums">
                      {records.filter((r) => r.collectionName === col).length}
                    </span>
                  </button>
                ))}
              </div>

              <form onSubmit={handleAddRecord} className="border-t border-neutral-200 pt-4 space-y-3">
                <div className="text-xs font-semibold text-neutral-900">Insert New Record</div>
                <input
                  type="text"
                  value={newCollectionName}
                  onChange={(e) => setNewCollectionName(e.target.value)}
                  placeholder={`Collection (default: ${selectedCollection})`}
                  className="w-full px-3 py-1.5 text-xs font-mono border border-neutral-300 rounded-lg focus:outline-none focus:border-black"
                />
                <textarea
                  rows={5}
                  value={newRecordJson}
                  onChange={(e) => setNewRecordJson(e.target.value)}
                  className="w-full p-2.5 text-xs font-mono border border-neutral-300 rounded-lg focus:outline-none focus:border-black"
                />
                {dataError && <p className="text-xs text-black font-medium">{dataError}</p>}
                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-black rounded-lg hover:bg-neutral-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Record to Firestore
                </button>
              </form>
            </div>

            <div className="lg:col-span-8 bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-black font-mono">
                  {selectedCollection} ({filteredRecords.length})
                </h3>
              </div>
              {filteredRecords.length === 0 ? (
                <p className="text-xs text-neutral-500">No records in this collection yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {filteredRecords.map((rec) => (
                    <div
                      key={rec.id}
                      className="p-3 bg-neutral-50 border border-neutral-200 rounded-lg flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-[11px] font-mono text-neutral-500 mb-1">ID: {rec.id}</div>
                        <pre className="text-xs font-mono text-neutral-900 whitespace-pre-wrap break-all">
                          {JSON.stringify(rec.data, null, 2)}
                        </pre>
                      </div>
                      <button
                        type="button"
                        onClick={() => onDeleteRecord(rec.id)}
                        className="p-1.5 text-neutral-500 hover:text-black cursor-pointer shrink-0"
                        title="Delete record"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'api' && (
          <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-4 bg-white border border-neutral-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-black">Endpoints</h3>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedRouteId(null);
                    setRouteMethod('GET');
                    setRoutePath('/status');
                    setRouteDesc('Custom endpoint');
                    setRouteCode(`return res.status(200).json({ ok: true, count: db.list('tasks').length });`);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-black rounded-md hover:bg-neutral-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Route
                </button>
              </div>
              <div className="space-y-1.5">
                {routes.map((r) => (
                  <div
                    key={r.id}
                    onClick={() => selectRoute(r)}
                    className={`p-2.5 rounded-lg border cursor-pointer flex items-center justify-between gap-2 ${
                      activeRoute?.id === r.id
                        ? 'border-black bg-neutral-100'
                        : 'border-neutral-200 hover:border-neutral-400'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-mono font-semibold text-black truncate">
                        {r.method} {r.routePath}
                      </div>
                      <div className="text-[11px] text-neutral-500 truncate">{r.description}</div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteRoute(r.id);
                      }}
                      className="p-1 text-neutral-400 hover:text-black cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-8 bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <select
                  value={routeMethod}
                  onChange={(e) =>
                    setRouteMethod(e.target.value as 'GET' | 'POST' | 'PUT' | 'DELETE')
                  }
                  className="px-3 py-2 text-xs font-mono font-semibold border border-neutral-300 rounded-lg bg-white"
                >
                  <option value="GET">GET</option>
                  <option value="POST">POST</option>
                  <option value="PUT">PUT</option>
                  <option value="DELETE">DELETE</option>
                </select>
                <input
                  type="text"
                  value={routePath}
                  onChange={(e) => setRoutePath(e.target.value)}
                  placeholder="/tasks/summary"
                  className="sm:col-span-3 px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg"
                />
              </div>
              <input
                type="text"
                value={routeDesc}
                onChange={(e) => setRouteDesc(e.target.value)}
                placeholder="Endpoint description"
                className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg"
              />
              <div>
                <div className="text-xs font-medium text-neutral-700 mb-1">
                  Server Handler <span className="font-mono text-[11px]">(req, res, db, secrets, fetchJson)</span>
                </div>
                <textarea
                  rows={8}
                  value={routeCode}
                  onChange={(e) => setRouteCode(e.target.value)}
                  className="w-full p-3 text-xs font-mono bg-black text-neutral-100 rounded-lg border border-neutral-800"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={handleSaveCurrentRoute}
                  className="px-4 py-2 text-xs font-semibold text-neutral-900 bg-neutral-100 rounded-lg hover:bg-neutral-200 cursor-pointer"
                >
                  Save Endpoint
                </button>
                <button
                  type="button"
                  onClick={handleTestRoute}
                  disabled={runningApi}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-black rounded-lg hover:bg-neutral-800 disabled:opacity-60 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  {runningApi ? 'Executing...' : 'Send Live Request'}
                </button>
              </div>

              {routeMethod !== 'GET' && (
                <div>
                  <div className="text-xs font-medium text-neutral-700 mb-1">Request JSON Body</div>
                  <textarea
                    rows={3}
                    value={testBody}
                    onChange={(e) => setTestBody(e.target.value)}
                    className="w-full p-2.5 text-xs font-mono border border-neutral-300 rounded-lg"
                  />
                </div>
              )}

              {testResult && (
                <div className="p-3.5 bg-black text-neutral-100 rounded-lg space-y-2 border border-neutral-800">
                  <div className="text-[11px] font-mono text-neutral-400 tabular-nums">
                    HTTP {testResult.status} · {testResult.durationMs}ms
                  </div>
                  <pre className="text-xs font-mono whitespace-pre-wrap break-all">
                    {testResult.body}
                  </pre>
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'secrets' && (
          <div className="max-w-3xl mx-auto bg-white border border-neutral-200 rounded-xl p-6 space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-black">Project Secrets Vault</h3>
                <p className="text-xs text-neutral-600 mt-1">
                  Secrets are encrypted on the server (AES-256-GCM), auto-wired into <code className="font-mono">secrets.KEY_NAME</code>, and live-tested on save.
                </p>
              </div>
              {!planDef.allowsSecrets && onOpenPlans && (
                <button
                  type="button"
                  onClick={onOpenPlans}
                  className="px-3 py-1.5 text-xs font-semibold bg-black text-white rounded-lg hover:bg-neutral-800 cursor-pointer whitespace-nowrap"
                >
                  Upgrade to Pro ($20/mo)
                </button>
              )}
            </div>

            <form onSubmit={handleAddSecret} className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <input
                type="text"
                value={secretKeyName}
                onChange={(e) => setSecretKeyName(e.target.value)}
                placeholder="WEBHOOK_SECRET"
                className="sm:col-span-4 px-3 py-2 text-xs font-mono border border-neutral-300 rounded-lg uppercase"
              />
              <input
                type="password"
                value={secretValue}
                onChange={(e) => setSecretValue(e.target.value)}
                placeholder="Secret value (never returned to browser)"
                className="sm:col-span-5 px-3 py-2 text-xs border border-neutral-300 rounded-lg"
              />
              <button
                type="submit"
                disabled={sealing}
                className="sm:col-span-3 px-3 py-2 text-xs font-semibold text-white bg-black rounded-lg hover:bg-neutral-800 disabled:opacity-60 cursor-pointer"
              >
                {sealing ? 'Sealing & Syncing...' : 'Save, Wire & Test'}
              </button>
            </form>
            {secretError && <p className="text-xs text-black font-medium">{secretError}</p>}

            {secretSyncResult && (
              <div className="p-3.5 bg-black text-neutral-100 rounded-lg border border-neutral-800 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                  <span className="font-semibold text-white">
                    {secretSyncResult.keyName} · {secretSyncResult.routeAction} {secretSyncResult.wiredRoute.method} {secretSyncResult.wiredRoute.routePath}
                  </span>
                  <span className="text-neutral-400 tabular-nums">
                    HTTP {secretSyncResult.testResult.status} · {secretSyncResult.testResult.durationMs}ms
                  </span>
                </div>
                <pre className="text-[11px] font-mono text-neutral-300 whitespace-pre-wrap break-all">
                  {JSON.stringify(secretSyncResult.testResult.data, null, 2)}
                </pre>
              </div>
            )}

            <div className="divide-y divide-neutral-200 border border-neutral-200 rounded-lg">
              {secrets.length === 0 ? (
                <p className="p-4 text-xs text-neutral-500">No project secrets added yet.</p>
              ) : (
                secrets.map((s) => (
                  <div key={s.id} className="px-4 py-3 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-mono font-semibold text-black">{s.keyName}</div>
                      <div className="text-[11px] font-mono text-neutral-500">
                        Sealed · Preview: {s.maskedPreview}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {onSyncAndTestSecret && (
                        <button
                          type="button"
                          onClick={() => handleTestExistingSecret(s.keyName)}
                          disabled={testingKey === s.keyName}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-neutral-100 border border-neutral-300 text-black rounded-md hover:bg-neutral-200 cursor-pointer"
                        >
                          <RefreshCw className={`w-3 h-3 ${testingKey === s.keyName ? 'animate-spin' : ''}`} />
                          {testingKey === s.keyName ? 'Testing...' : 'Test & Sync'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDeleteSecret(s.id)}
                        className="p-1.5 text-neutral-400 hover:text-black cursor-pointer"
                        title="Delete secret"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === 'publish' && (
          <div className="max-w-2xl mx-auto bg-white border border-neutral-200 rounded-xl p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-black">Publish Live Application</h3>
                <p className="text-xs text-neutral-600 mt-1">
                  Deploy your project UI, backend endpoints, persisted data records, and sealed secrets to a live shareable endpoint.
                </p>
              </div>
              {!planDef.allowsPublish && onOpenPlans && (
                <button
                  type="button"
                  onClick={onOpenPlans}
                  className="px-3 py-1.5 text-xs font-semibold bg-black text-white rounded-lg hover:bg-neutral-800 cursor-pointer whitespace-nowrap"
                >
                  Upgrade to Pro ($20/mo)
                </button>
              )}
            </div>

            <form onSubmit={handlePublish} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">App Title</label>
                <input
                  type="text"
                  required
                  value={pubTitle}
                  onChange={(e) => setPubTitle(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">URL Slug</label>
                <div className="flex items-center border border-neutral-300 rounded-lg overflow-hidden">
                  <span className="px-3 py-2 text-xs font-mono bg-neutral-100 text-neutral-600 border-r border-neutral-300">
                    /published/
                  </span>
                  <input
                    type="text"
                    required
                    value={pubSlug}
                    onChange={(e) => setPubSlug(e.target.value)}
                    className="flex-1 px-3 py-2 text-xs font-mono focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 mb-1">Description</label>
                <textarea
                  rows={2}
                  value={pubDesc}
                  onChange={(e) => setPubDesc(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-neutral-300 rounded-lg"
                />
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="submit"
                  disabled={publishing}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-black rounded-lg hover:bg-neutral-800 disabled:opacity-60 cursor-pointer"
                >
                  <Rocket className="w-3.5 h-3.5" />
                  {publishing ? 'Publishing...' : 'Publish Live Snapshot'}
                </button>
                {project.published && project.publishedUrl && (
                  <a
                    href={project.publishedUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-black bg-neutral-100 border border-neutral-300 rounded-lg hover:bg-neutral-200"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Visit {project.publishedUrl}
                  </a>
                )}
              </div>
              {pubStatus && (
                <p className="text-xs font-medium text-black">{pubStatus}</p>
              )}
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
