import { useEffect, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { Code2, Download, Plus, Sparkles } from 'lucide-react';
import { authedFetch } from '../../lib/api';
import {
  STARTER_API_ROUTES,
  STARTER_PROJECT_FILES,
  STARTER_RECORDS,
} from '../../lib/defaults';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getPlanDefinition } from '../../lib/plans';
import { downloadProjectZip } from '../../lib/zip';
import type {
  AiTier,
  DevMode,
  DevProject,
  DevProjectApiRoute,
  DevProjectFile,
  DevProjectRecord,
  DevProjectSecret,
  PlanTier,
  SecretSyncResult,
  UserProfile,
} from '../../types/workspace';
import { PromptBuilderMode } from './PromptBuilderMode';
import { VsCodeIdeMode } from './VsCodeIdeMode';

interface DeveloperWorkspaceProps {
  profile: UserProfile;
  currentPlan: PlanTier;
  credits: number;
  onConsumeCredits: (amount: number, aiTier?: AiTier) => Promise<void>;
  onOpenPlans: () => void;
  onChangePreferredDevMode: (mode: DevMode) => Promise<void>;
}

export function DeveloperWorkspace({
  profile,
  currentPlan,
  credits,
  onConsumeCredits,
  onOpenPlans,
  onChangePreferredDevMode,
}: DeveloperWorkspaceProps) {
  const initialMode: DevMode =
    profile.preferredDevMode === 'builder' ? 'builder' : 'vscode';
  const [devMode, setDevMode] = useState<DevMode>(initialMode);
  const [projects, setProjects] = useState<DevProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [files, setFiles] = useState<DevProjectFile[]>([]);
  const [routes, setRoutes] = useState<DevProjectApiRoute[]>([]);
  const [records, setRecords] = useState<DevProjectRecord[]>([]);
  const [secrets, setSecrets] = useState<DevProjectSecret[]>([]);
  const [loading, setLoading] = useState(true);
  const [creatingProject, setCreatingProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');

  const activeProject = projects.find((p) => p.id === activeProjectId) || projects[0] || null;
  const planDef = getPlanDefinition(currentPlan);

  useEffect(() => {
    let active = true;
    async function loadProjects() {
      setLoading(true);
      try {
        const q = query(
          collection(db, 'devProjects'),
          where('ownerId', '==', profile.uid),
          limit(20),
        );
        const snap = await getDocs(q);
        if (!active) return;
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DevProject, 'id'>) }));
        setProjects(list);
        if (list.length > 0 && !activeProjectId) {
          setActiveProjectId(list[0].id);
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'devProjects');
      } finally {
        if (active) setLoading(false);
      }
    }
    loadProjects();
    return () => {
      active = false;
    };
  }, [profile.uid]);

  useEffect(() => {
    if (!activeProject?.id) return;
    let active = true;
    const pid = activeProject.id;

    async function loadProjectSubcollections() {
      try {
        const [filesSnap, routesSnap, recordsSnap, secretsSnap] = await Promise.all([
          getDocs(
            query(
              collection(db, 'devProjects', pid, 'files'),
              where('ownerId', '==', profile.uid),
              where('projectId', '==', pid),
              limit(60),
            ),
          ),
          getDocs(
            query(
              collection(db, 'devProjects', pid, 'apiRoutes'),
              where('ownerId', '==', profile.uid),
              where('projectId', '==', pid),
              limit(40),
            ),
          ),
          getDocs(
            query(
              collection(db, 'devProjects', pid, 'records'),
              where('ownerId', '==', profile.uid),
              where('projectId', '==', pid),
              limit(150),
            ),
          ),
          getDocs(
            query(
              collection(db, 'devProjects', pid, 'secrets'),
              where('ownerId', '==', profile.uid),
              where('projectId', '==', pid),
              limit(40),
            ),
          ),
        ]);
        if (!active) return;
        setFiles(filesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DevProjectFile, 'id'>) })));
        setRoutes(routesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DevProjectApiRoute, 'id'>) })));
        setRecords(recordsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DevProjectRecord, 'id'>) })));
        setSecrets(secretsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DevProjectSecret, 'id'>) })));
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, `devProjects/${pid}`);
      }
    }

    loadProjectSubcollections();
    return () => {
      active = false;
    };
  }, [activeProject?.id, profile.uid]);

  const handleModeSwitch = async (next: DevMode) => {
    setDevMode(next);
    await onChangePreferredDevMode(next);
  };

  const handleDownloadZip = () => {
    if (!activeProject) return;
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
    downloadProjectZip(activeProject.slug || activeProject.name, exportFiles);
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newProjectName.trim();
    if (!name) return;
    const pid = `proj_${Date.now()}`;
    const slug = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'app'}-${String(Date.now()).slice(-4)}`;

    try {
      await setDoc(doc(db, 'devProjects', pid), {
        ownerId: profile.uid,
        name: name.slice(0, 120),
        description: 'Developer Workspace application',
        slug,
        published: false,
        publishedUrl: '',
        enabledExtensions: ['huglies.copilot', 'huglies.ts-strict'],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const createdFiles: DevProjectFile[] = [];
      for (const starter of STARTER_PROJECT_FILES) {
        const fid = `file_${starter.path.replace(/[^a-zA-Z0-9]+/g, '_')}`;
        await setDoc(doc(db, 'devProjects', pid, 'files', fid), {
          ownerId: profile.uid,
          projectId: pid,
          path: starter.path,
          language: starter.language,
          content: starter.content,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        createdFiles.push({
          id: fid,
          ownerId: profile.uid,
          projectId: pid,
          path: starter.path,
          language: starter.language,
          content: starter.content,
        });
      }

      const createdRoutes: DevProjectApiRoute[] = [];
      for (let i = 0; i < STARTER_API_ROUTES.length; i++) {
        const r = STARTER_API_ROUTES[i];
        const rid = `route_${Date.now()}_${i}`;
        await setDoc(doc(db, 'devProjects', pid, 'apiRoutes', rid), {
          ownerId: profile.uid,
          projectId: pid,
          ...r,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        createdRoutes.push({ id: rid, ownerId: profile.uid, projectId: pid, ...r });
      }

      const createdRecords: DevProjectRecord[] = [];
      for (let i = 0; i < STARTER_RECORDS.length; i++) {
        const rec = STARTER_RECORDS[i];
        const recId = `rec_${Date.now()}_${i}`;
        await setDoc(doc(db, 'devProjects', pid, 'records', recId), {
          ownerId: profile.uid,
          projectId: pid,
          collectionName: rec.collectionName,
          data: rec.data,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        createdRecords.push({
          id: recId,
          ownerId: profile.uid,
          projectId: pid,
          collectionName: rec.collectionName,
          data: rec.data,
        });
      }

      const newProj: DevProject = {
        id: pid,
        ownerId: profile.uid,
        name: name.slice(0, 120),
        description: 'Developer Workspace application',
        slug,
        published: false,
        publishedUrl: '',
        enabledExtensions: ['huglies.copilot', 'huglies.ts-strict'],
      };
      setProjects((prev) => [newProj, ...prev]);
      setActiveProjectId(pid);
      setFiles(createdFiles);
      setRoutes(createdRoutes);
      setRecords(createdRecords);
      setSecrets([]);
      setCreatingProject(false);
      setNewProjectName('');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `devProjects/${pid}`);
    }
  };

  const handleSaveFile = async (filePath: string, language: string, content: string) => {
    if (!activeProject) return;
    const existing = files.find((f) => f.path === filePath);
    const fid = existing?.id || `file_${filePath.replace(/[^a-zA-Z0-9]+/g, '_')}_${Date.now()}`;
    const targetPath = `devProjects/${activeProject.id}/files/${fid}`;
    try {
      if (existing) {
        await updateDoc(doc(db, 'devProjects', activeProject.id, 'files', fid), {
          path: filePath,
          language,
          content,
          updatedAt: serverTimestamp(),
        });
        setFiles((prev) =>
          prev.map((f) => (f.id === fid ? { ...f, path: filePath, language, content } : f)),
        );
      } else {
        await setDoc(doc(db, 'devProjects', activeProject.id, 'files', fid), {
          ownerId: profile.uid,
          projectId: activeProject.id,
          path: filePath,
          language,
          content,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setFiles((prev) => [
          ...prev,
          { id: fid, ownerId: profile.uid, projectId: activeProject.id, path: filePath, language, content },
        ]);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, targetPath);
    }
  };

  const handleDeleteFile = async (fileId: string) => {
    if (!activeProject) return;
    try {
      await deleteDoc(doc(db, 'devProjects', activeProject.id, 'files', fileId));
      setFiles((prev) => prev.filter((f) => f.id !== fileId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `devProjects/${activeProject.id}/files/${fileId}`);
    }
  };

  const handleToggleExtension = async (extensionId: string) => {
    if (!activeProject) return;
    const current = activeProject.enabledExtensions || [];
    const next = current.includes(extensionId)
      ? current.filter((x) => x !== extensionId)
      : [...current, extensionId];
    try {
      await updateDoc(doc(db, 'devProjects', activeProject.id), {
        enabledExtensions: next,
        updatedAt: serverTimestamp(),
      });
      setProjects((prev) =>
        prev.map((p) => (p.id === activeProject.id ? { ...p, enabledExtensions: next } : p)),
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `devProjects/${activeProject.id}`);
    }
  };

  const handleCreateRecord = async (
    collectionName: string,
    data: Record<string, unknown>,
  ): Promise<DevProjectRecord> => {
    if (!activeProject) throw new Error('No active project');
    const recId = `rec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    try {
      await setDoc(doc(db, 'devProjects', activeProject.id, 'records', recId), {
        ownerId: profile.uid,
        projectId: activeProject.id,
        collectionName,
        data,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const rec: DevProjectRecord = {
        id: recId,
        ownerId: profile.uid,
        projectId: activeProject.id,
        collectionName,
        data,
      };
      setRecords((prev) => [...prev, rec]);
      return rec;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `devProjects/${activeProject.id}/records/${recId}`);
    }
  };

  const handleUpdateRecord = async (
    recordId: string,
    patch: Record<string, unknown>,
  ): Promise<DevProjectRecord | null> => {
    if (!activeProject) return null;
    const existing = records.find((r) => r.id === recordId);
    if (!existing) return null;
    const nextData = { ...existing.data, ...(patch || {}) };
    try {
      await updateDoc(doc(db, 'devProjects', activeProject.id, 'records', recordId), {
        data: nextData,
        updatedAt: serverTimestamp(),
      });
      const updated = { ...existing, data: nextData };
      setRecords((prev) => prev.map((r) => (r.id === recordId ? updated : r)));
      return updated;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `devProjects/${activeProject.id}/records/${recordId}`);
      return null;
    }
  };

  const handleDeleteRecord = async (recordId: string) => {
    if (!activeProject) return;
    try {
      await deleteDoc(doc(db, 'devProjects', activeProject.id, 'records', recordId));
      setRecords((prev) => prev.filter((r) => r.id !== recordId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `devProjects/${activeProject.id}/records/${recordId}`);
    }
  };

  const handleApplyRecordMutations = async (
    mutations: Array<{
      op: 'create' | 'update' | 'delete';
      collectionName: string;
      id: string;
      data?: Record<string, unknown>;
    }>,
  ) => {
    if (!activeProject) return;
    for (const m of mutations) {
      if (m.op === 'create' && m.data) {
        await setDoc(doc(db, 'devProjects', activeProject.id, 'records', m.id), {
          ownerId: profile.uid,
          projectId: activeProject.id,
          collectionName: m.collectionName,
          data: m.data,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setRecords((prev) => [
          ...prev,
          { id: m.id, ownerId: profile.uid, projectId: activeProject.id, collectionName: m.collectionName, data: m.data! },
        ]);
      } else if (m.op === 'update' && m.data) {
        await updateDoc(doc(db, 'devProjects', activeProject.id, 'records', m.id), {
          collectionName: m.collectionName,
          data: m.data,
          updatedAt: serverTimestamp(),
        });
        setRecords((prev) =>
          prev.map((r) => (r.id === m.id ? { ...r, data: m.data! } : r)),
        );
      } else if (m.op === 'delete') {
        await deleteDoc(doc(db, 'devProjects', activeProject.id, 'records', m.id));
        setRecords((prev) => prev.filter((r) => r.id !== m.id));
      }
    }
  };

  const handleSeedCollection = async (
    collectionName: string,
    rows: Array<Record<string, unknown>>,
  ) => {
    if (!activeProject) return;
    const existingInCol = records.filter((r) => r.collectionName === collectionName);
    for (const old of existingInCol) {
      await handleDeleteRecord(old.id);
    }
    for (const row of rows.slice(0, 12)) {
      await handleCreateRecord(collectionName, row);
    }
  };

  const handleSaveRoute = async (route: {
    id?: string;
    method: 'GET' | 'POST' | 'PUT' | 'DELETE';
    routePath: string;
    description: string;
    handlerCode: string;
    usesSecrets: boolean;
  }) => {
    if (!activeProject) return;
    const rid = route.id || `route_${Date.now()}`;
    try {
      if (route.id && routes.some((r) => r.id === route.id)) {
        await updateDoc(doc(db, 'devProjects', activeProject.id, 'apiRoutes', rid), {
          method: route.method,
          routePath: route.routePath,
          description: route.description,
          handlerCode: route.handlerCode,
          usesSecrets: route.usesSecrets,
          updatedAt: serverTimestamp(),
        });
        setRoutes((prev) =>
          prev.map((r) => (r.id === rid ? { ...r, ...route, id: rid } : r)),
        );
      } else {
        await setDoc(doc(db, 'devProjects', activeProject.id, 'apiRoutes', rid), {
          ownerId: profile.uid,
          projectId: activeProject.id,
          method: route.method,
          routePath: route.routePath,
          description: route.description,
          handlerCode: route.handlerCode,
          usesSecrets: route.usesSecrets,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setRoutes((prev) => [
          ...prev,
          { id: rid, ownerId: profile.uid, projectId: activeProject.id, ...route },
        ]);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `devProjects/${activeProject.id}/apiRoutes/${rid}`);
    }
  };

  const handleReplaceRoutes = async (
    nextRoutes: Array<{
      method: 'GET' | 'POST' | 'PUT' | 'DELETE';
      routePath: string;
      description: string;
      handlerCode: string;
      usesSecrets: boolean;
    }>,
  ) => {
    if (!activeProject) return;
    for (const old of routes) {
      await deleteDoc(doc(db, 'devProjects', activeProject.id, 'apiRoutes', old.id));
    }
    const created: DevProjectApiRoute[] = [];
    for (let i = 0; i < nextRoutes.length; i++) {
      const r = nextRoutes[i];
      const rid = `route_${Date.now()}_${i}`;
      await setDoc(doc(db, 'devProjects', activeProject.id, 'apiRoutes', rid), {
        ownerId: profile.uid,
        projectId: activeProject.id,
        ...r,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      created.push({ id: rid, ownerId: profile.uid, projectId: activeProject.id, ...r });
    }
    setRoutes(created);
  };

  const handleDeleteRoute = async (routeId: string) => {
    if (!activeProject) return;
    try {
      await deleteDoc(doc(db, 'devProjects', activeProject.id, 'apiRoutes', routeId));
      setRoutes((prev) => prev.filter((r) => r.id !== routeId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `devProjects/${activeProject.id}/apiRoutes/${routeId}`);
    }
  };

  const handleSaveSecret = async (keyName: string, plaintextValue: string) => {
    if (!activeProject) return;
    if (!planDef.allowsSecrets) {
      onOpenPlans();
      throw new Error('Project Secrets Vault requires Pro ($20/mo) or higher.');
    }
    const sealed = await authedFetch<{
      keyName: string;
      maskedPreview: string;
      sealedEnvelope: string;
    }>('/api/secrets/seal', {
      method: 'POST',
      body: JSON.stringify({ keyName, value: plaintextValue }),
    });

    const sid = `sec_${keyName}`;
    try {
      const existing = secrets.find((s) => s.keyName === keyName);
      if (existing) {
        await updateDoc(doc(db, 'devProjects', activeProject.id, 'secrets', existing.id), {
          keyName: sealed.keyName,
          maskedPreview: sealed.maskedPreview,
          sealedEnvelope: sealed.sealedEnvelope,
          updatedAt: serverTimestamp(),
        });
        setSecrets((prev) =>
          prev.map((s) =>
            s.id === existing.id
              ? { ...s, maskedPreview: sealed.maskedPreview, sealedEnvelope: sealed.sealedEnvelope }
              : s,
          ),
        );
      } else {
        await setDoc(doc(db, 'devProjects', activeProject.id, 'secrets', sid), {
          ownerId: profile.uid,
          projectId: activeProject.id,
          keyName: sealed.keyName,
          maskedPreview: sealed.maskedPreview,
          sealedEnvelope: sealed.sealedEnvelope,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setSecrets((prev) => [
          ...prev,
          {
            id: sid,
            ownerId: profile.uid,
            projectId: activeProject.id,
            keyName: sealed.keyName,
            maskedPreview: sealed.maskedPreview,
            sealedEnvelope: sealed.sealedEnvelope,
          },
        ]);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `devProjects/${activeProject.id}/secrets/${sid}`);
    }
  };

  const handleSyncAndTestSecret = async (
    keyName: string,
    plaintextValue?: string,
  ): Promise<SecretSyncResult> => {
    if (!activeProject) throw new Error('No active project');
    if (!planDef.allowsSecrets) {
      onOpenPlans();
      throw new Error('Secret auto-wiring and live verification requires Pro ($20/mo) or higher.');
    }

    const normalizedKey = keyName.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    let targetEnvelope = '';
    let targetMask = '';

    if (plaintextValue && plaintextValue.trim().length > 0) {
      const sealed = await authedFetch<{
        keyName: string;
        maskedPreview: string;
        sealedEnvelope: string;
      }>('/api/secrets/seal', {
        method: 'POST',
        body: JSON.stringify({ keyName: normalizedKey, value: plaintextValue.trim() }),
      });
      targetEnvelope = sealed.sealedEnvelope;
      targetMask = sealed.maskedPreview;

      const sid = `sec_${normalizedKey}`;
      const existing = secrets.find((s) => s.keyName === normalizedKey);
      if (existing) {
        await updateDoc(doc(db, 'devProjects', activeProject.id, 'secrets', existing.id), {
          keyName: sealed.keyName,
          maskedPreview: sealed.maskedPreview,
          sealedEnvelope: sealed.sealedEnvelope,
          updatedAt: serverTimestamp(),
        });
        setSecrets((prev) =>
          prev.map((s) =>
            s.id === existing.id
              ? { ...s, maskedPreview: sealed.maskedPreview, sealedEnvelope: sealed.sealedEnvelope }
              : s,
          ),
        );
      } else {
        await setDoc(doc(db, 'devProjects', activeProject.id, 'secrets', sid), {
          ownerId: profile.uid,
          projectId: activeProject.id,
          keyName: sealed.keyName,
          maskedPreview: sealed.maskedPreview,
          sealedEnvelope: sealed.sealedEnvelope,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setSecrets((prev) => [
          ...prev,
          {
            id: sid,
            ownerId: profile.uid,
            projectId: activeProject.id,
            keyName: sealed.keyName,
            maskedPreview: sealed.maskedPreview,
            sealedEnvelope: sealed.sealedEnvelope,
          },
        ]);
      }
    } else {
      const existing = secrets.find((s) => s.keyName === normalizedKey);
      if (!existing) {
        throw new Error(`Secret ${normalizedKey} was not found in the vault.`);
      }
      targetEnvelope = existing.sealedEnvelope;
      targetMask = existing.maskedPreview;
    }

    const allSealed = [
      ...secrets.filter((s) => s.keyName !== normalizedKey).map((s) => ({
        keyName: s.keyName,
        sealedEnvelope: s.sealedEnvelope,
      })),
      { keyName: normalizedKey, sealedEnvelope: targetEnvelope },
    ];

    const syncRes = await authedFetch<SecretSyncResult>('/api/secrets/sync-and-test', {
      method: 'POST',
      body: JSON.stringify({
        keyName: normalizedKey,
        sealedEnvelope: targetEnvelope,
        maskedPreview: targetMask,
        currentRoutes: routes.map((r) => ({
          id: r.id,
          method: r.method,
          routePath: r.routePath,
          description: r.description,
          handlerCode: r.handlerCode,
          usesSecrets: r.usesSecrets,
        })),
        recordsSnapshot: records.map((r) => ({
          id: r.id,
          collectionName: r.collectionName,
          data: r.data,
        })),
        allSealedSecrets: allSealed,
        publishedSlug: activeProject.published ? activeProject.slug : undefined,
      }),
    });

    if (syncRes.wiredRoute) {
      const matchedExisting = routes.find(
        (r) =>
          (syncRes.wiredRoute.id && r.id === syncRes.wiredRoute.id) ||
          (r.method === syncRes.wiredRoute.method && r.routePath === syncRes.wiredRoute.routePath),
      );
      await handleSaveRoute({
        id: matchedExisting?.id,
        method: syncRes.wiredRoute.method,
        routePath: syncRes.wiredRoute.routePath,
        description: syncRes.wiredRoute.description,
        handlerCode: syncRes.wiredRoute.handlerCode,
        usesSecrets: true,
      });

      if (activeProject.published && activeProject.slug) {
        try {
          const nextApiRoutes = routes.some(
            (r) => r.method === syncRes.wiredRoute.method && r.routePath === syncRes.wiredRoute.routePath,
          )
            ? routes.map((r) =>
                r.method === syncRes.wiredRoute.method && r.routePath === syncRes.wiredRoute.routePath
                  ? {
                      method: syncRes.wiredRoute.method,
                      routePath: syncRes.wiredRoute.routePath,
                      description: syncRes.wiredRoute.description,
                      handlerCode: syncRes.wiredRoute.handlerCode,
                      usesSecrets: true,
                    }
                  : {
                      method: r.method,
                      routePath: r.routePath,
                      description: r.description,
                      handlerCode: r.handlerCode,
                      usesSecrets: r.usesSecrets,
                    },
              )
            : [
                ...routes.map((r) => ({
                  method: r.method,
                  routePath: r.routePath,
                  description: r.description,
                  handlerCode: r.handlerCode,
                  usesSecrets: r.usesSecrets,
                })),
                {
                  method: syncRes.wiredRoute.method,
                  routePath: syncRes.wiredRoute.routePath,
                  description: syncRes.wiredRoute.description,
                  handlerCode: syncRes.wiredRoute.handlerCode,
                  usesSecrets: true,
                },
              ];
          await updateDoc(doc(db, 'publishedApps', activeProject.slug), {
            apiRoutes: nextApiRoutes,
            updatedAt: serverTimestamp(),
          });
        } catch {
          // Ignore if published doc has not been committed in Firestore yet
        }
      }
    }

    return syncRes;
  };

  const handleDeleteSecret = async (secretId: string) => {
    if (!activeProject) return;
    try {
      await deleteDoc(doc(db, 'devProjects', activeProject.id, 'secrets', secretId));
      setSecrets((prev) => prev.filter((s) => s.id !== secretId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `devProjects/${activeProject.id}/secrets/${secretId}`);
    }
  };

  const handlePublishProject = async (title: string, description: string, slug: string) => {
    if (!activeProject) throw new Error('No active project');
    if (!planDef.allowsPublish) {
      onOpenPlans();
      throw new Error('Live app publishing requires the Pro plan ($20/mo) or higher.');
    }
    const html = files.find((f) => f.path === 'index.html')?.content || '';
    const css = files.find((f) => f.path === 'styles.css')?.content || '';
    const js = files.find((f) => f.path === 'app.js')?.content || '';
    const apiRouteDefs = routes.map((r) => ({
      method: r.method,
      routePath: r.routePath,
      description: r.description,
      handlerCode: r.handlerCode,
      usesSecrets: r.usesSecrets,
    }));

    const serverRes = await authedFetch<{ url: string }>('/api/publish', {
      method: 'POST',
      body: JSON.stringify({
        slug,
        projectId: activeProject.id,
        title,
        description,
        html,
        css,
        js,
        apiRoutes: apiRouteDefs,
        sealedSecrets: secrets.map((s) => ({
          keyName: s.keyName,
          sealedEnvelope: s.sealedEnvelope,
        })),
        records: records.map((r) => ({
          id: r.id,
          collectionName: r.collectionName,
          data: r.data,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })),
      }),
    });

    try {
      await setDoc(doc(db, 'publishedApps', slug), {
        slug,
        projectId: activeProject.id,
        ownerId: profile.uid,
        title,
        description,
        html,
        css,
        js,
        apiRoutes: apiRouteDefs,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // Mirror seed/runtime records to publishedApps/{slug}/runtimeRecords for public reload durability
      const cappedRecords = records.slice(0, Math.min(200, planDef.maxRecords));
      for (const rec of cappedRecords) {
        await setDoc(doc(db, 'publishedApps', slug, 'runtimeRecords', rec.id), {
          ownerId: profile.uid,
          projectId: activeProject.id,
          collectionName: rec.collectionName,
          data: rec.data,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      await updateDoc(doc(db, 'devProjects', activeProject.id), {
        name: title,
        description,
        slug,
        published: true,
        publishedUrl: serverRes.url,
        updatedAt: serverTimestamp(),
      });

      setProjects((prev) =>
        prev.map((p) =>
          p.id === activeProject.id
            ? { ...p, name: title, description, slug, published: true, publishedUrl: serverRes.url }
            : p,
        ),
      );
      return serverRes.url;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `publishedApps/${slug}`);
    }
  };

  if (loading) {
    return (
      <div className="h-full flex items-center justify-center bg-black text-sm text-neutral-400">
        Loading Developer Workspace...
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-black text-white">
      {/* Two-Mode Developer Header */}
      <div className="bg-[#0A0A0A] text-white border-b border-neutral-800 px-5 py-2 flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2.5">
          <select
            value={activeProject?.id || ''}
            onChange={(e) => setActiveProjectId(e.target.value)}
            aria-label="Select developer project"
            className="px-3 py-1.5 text-xs font-medium bg-neutral-900 border border-neutral-700 rounded-lg text-white focus:outline-none"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          {creatingProject ? (
            <form onSubmit={handleCreateProject} className="flex items-center gap-1.5">
              <input
                type="text"
                autoFocus
                value={newProjectName}
                onChange={(e) => setNewProjectName(e.target.value)}
                placeholder="Project name..."
                className="px-2.5 py-1 text-xs bg-neutral-900 border border-neutral-700 rounded text-white focus:outline-none"
              />
              <button
                type="submit"
                className="px-2.5 py-1 text-xs font-semibold bg-white text-black rounded hover:bg-neutral-200 cursor-pointer"
              >
                Create
              </button>
              <button
                type="button"
                onClick={() => setCreatingProject(false)}
                className="px-2 py-1 text-xs text-neutral-400 hover:text-white cursor-pointer"
              >
                Cancel
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setCreatingProject(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-neutral-200 bg-neutral-900 border border-neutral-800 rounded-lg hover:bg-neutral-800 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              New Project
            </button>
          )}

          {activeProject && (
            <button
              type="button"
              onClick={handleDownloadZip}
              title={planDef.allowsZip ? 'Download synced project as ZIP' : 'Upgrade to Starter+ to Download ZIP'}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-neutral-200 bg-neutral-900 border border-neutral-800 rounded-lg hover:bg-neutral-800 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Download ZIP{!planDef.allowsZip ? ' · Starter' : ''}
            </button>
          )}
        </div>

        {/* The Two Developer Modes */}
        <div className="flex items-center gap-1 p-1 bg-neutral-900 border border-neutral-800 rounded-lg overflow-x-auto">
          <button
            type="button"
            onClick={() => handleModeSwitch('vscode')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              devMode === 'vscode'
                ? 'bg-white text-black'
                : 'text-neutral-300 hover:text-white'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            Code IDE & Backend
          </button>
          <button
            type="button"
            onClick={() => handleModeSwitch('builder')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              devMode === 'builder'
                ? 'bg-white text-black'
                : 'text-neutral-300 hover:text-white'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            Prompt Builder
          </button>
        </div>
      </div>

      {!activeProject ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8 bg-neutral-50 text-black text-center space-y-4">
          <Code2 className="w-10 h-10 text-black" />
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-black">Create Your First Developer Project</h2>
            <p className="text-xs text-neutral-600 max-w-md">
              Launch a full-stack workspace synced between Code IDE & Backend and Prompt Builder.
            </p>
          </div>
          <form onSubmit={handleCreateProject} className="flex items-center gap-2">
            <input
              type="text"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              placeholder="e.g. TaskPulse Portal"
              className="px-3.5 py-2 text-sm bg-white border border-neutral-300 rounded-lg"
            />
            <button
              type="submit"
              className="px-4 py-2 text-sm font-semibold text-white bg-black rounded-lg hover:bg-neutral-800 cursor-pointer"
            >
              Create Project
            </button>
          </form>
        </div>
      ) : (
        <div className="flex-1 min-h-0">
          {devMode === 'vscode' ? (
            <VsCodeIdeMode
              project={activeProject}
              files={files}
              routes={routes}
              records={records}
              secrets={secrets}
              currentPlan={currentPlan}
              credits={credits}
              onConsumeCredits={onConsumeCredits}
              onOpenPlans={onOpenPlans}
              onSaveFile={handleSaveFile}
              onDeleteFile={handleDeleteFile}
              onToggleExtension={handleToggleExtension}
              onCreateRecord={handleCreateRecord}
              onDeleteRecord={handleDeleteRecord}
              onSaveRoute={handleSaveRoute}
              onDeleteRoute={handleDeleteRoute}
              onSaveSecret={handleSaveSecret}
              onSyncAndTestSecret={handleSyncAndTestSecret}
              onDeleteSecret={handleDeleteSecret}
              onPublishProject={handlePublishProject}
              onApplyRecordMutations={handleApplyRecordMutations}
            />
          ) : (
            <PromptBuilderMode
              project={activeProject}
              files={files}
              routes={routes}
              records={records}
              secrets={secrets}
              currentPlan={currentPlan}
              credits={credits}
              onConsumeCredits={onConsumeCredits}
              onOpenPlans={onOpenPlans}
              onSaveFile={handleSaveFile}
              onReplaceRoutes={handleReplaceRoutes}
              onSaveRoute={handleSaveRoute}
              onSeedCollection={handleSeedCollection}
              onCreateRecord={handleCreateRecord}
              onUpdateRecord={handleUpdateRecord}
              onDeleteRecord={handleDeleteRecord}
              onApplyRecordMutations={handleApplyRecordMutations}
              onSaveSecret={handleSaveSecret}
              onSyncAndTestSecret={handleSyncAndTestSecret}
              onDeleteSecret={handleDeleteSecret}
              onPublishProject={handlePublishProject}
            />
          )}
        </div>
      )}
    </div>
  );
}
