import { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Code2,
  FileText,
  FolderOpen,
  Home,
  Layers,
  LayoutGrid,
  LogOut,
  Plus,
  Search,
  Settings,
  Sparkles,
  Table2,
  Video,
} from 'lucide-react';
import { AccountSettingsModal } from './components/AccountSettingsModal';
import { AuthGate } from './components/AuthGate';
import { CommandPalette } from './components/CommandPalette';
import { DeveloperWorkspace } from './components/developer/DeveloperWorkspace';
import { HugliesAiSidebar, type WorkspaceAiAction } from './components/HugliesAiSidebar';
import { SplitHandle } from './components/developer/SplitHandle';
import { PlansModal, type BillingSyncPayload } from './components/PlansModal';
import { ShareModal, type ShareTargetPayload } from './components/ShareModal';
import { SharedView } from './components/SharedView';
import { UploadModal } from './components/UploadModal';
import { authedFetch } from './lib/api';
import { DocsEditor } from './components/apps/DocsEditor';
import { FilesDrive } from './components/apps/FilesDrive';
import { HomeWorkspace } from './components/apps/HomeWorkspace';
import { SheetsEditor } from './components/apps/SheetsEditor';
import { SlidesEditor } from './components/apps/SlidesEditor';
import {
  VideoStudio,
  type InitialVideoStoryboardPayload,
} from './components/apps/VideoStudio';
import {
  convertDocToSlides,
  convertDocToStoryboard,
  convertSheetToSlide,
  convertSlidesToStoryboard,
} from './lib/crossApp';
import {
  DEFAULT_DOC_TEXT,
  DEFAULT_SHEET_CELLS,
  DEFAULT_SLIDES,
  STARTER_API_ROUTES,
  STARTER_PROJECT_FILES,
  STARTER_RECORDS,
} from './lib/defaults';
import {
  TEMPLATE_MONTHLY_BUDGET_CELLS,
  TEMPLATE_PRODUCT_PITCH_SLIDES,
  TEMPLATE_PROJECT_BRIEF_TEXT,
  TEMPLATE_SOCIAL_PROMO_STORYBOARD,
  type StarterTemplateId,
} from './lib/templates';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  signOutUser,
} from './lib/firebase';
import { getPlanDefinition } from './lib/plans';
import type {
  AiTier,
  DevMode,
  PlanTier,
  SlideItem,
  UserProfile,
  VideoProject,
  WorkspaceAppId,
  WorkspaceItem,
  WorkspaceItemType,
  WorkspaceType,
} from './types/workspace';

export default function App() {
  const [publicShareId, setPublicShareId] = useState<string | null>(() => {
    const raw = new URLSearchParams(window.location.search).get('share');
    return raw && raw.trim() ? raw.trim() : null;
  });

  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);

  const [activeApp, setActiveApp] = useState<WorkspaceAppId>('home');
  const [items, setItems] = useState<WorkspaceItem[]>([]);
  const [activeIds, setActiveIds] = useState<Record<WorkspaceItemType, string | null>>({
    doc: null,
    sheet: null,
    slide: null,
    file: null,
  });

  const [showAiSidebar, setShowAiSidebar] = useState(true);
  const [aiSidebarWidth, setAiSidebarWidth] = useState(360);
  const [showSettings, setShowSettings] = useState(false);
  const [showPlans, setShowPlans] = useState(false);
  const [showAppLauncher, setShowAppLauncher] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [shareTarget, setShareTarget] = useState<ShareTargetPayload | null>(null);
  const [queuedAiPrompt, setQueuedAiPrompt] = useState<{ id: number; text: string } | null>(null);
  const [initialVideoPrompt, setInitialVideoPrompt] = useState<string | null>(null);
  const [initialVideoProject, setInitialVideoProject] = useState<VideoProject | null>(null);
  const [initialVideoStoryboard, setInitialVideoStoryboard] = useState<InitialVideoStoryboardPayload | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        setProfile(null);
        setItems([]);
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCommandPalette((v) => !v);
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, []);

  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    let active = true;

    async function loadUserAndWorkspace() {
      setLoadingProfile(true);
      const uid = firebaseUser!.uid;
      try {
        const userSnap = await getDoc(doc(db, 'users', uid));
        if (!active) return;

        if (!userSnap.exists()) {
          setProfile(null);
          return;
        }
        const rawProfile = userSnap.data() as UserProfile;
        const normalizedProfile: UserProfile = {
          ...rawProfile,
          plan: rawProfile.plan || 'free',
          credits: typeof rawProfile.credits === 'number' ? rawProfile.credits : 20,
        };
        setProfile(normalizedProfile);

        const q = query(
          collection(db, 'workspaceItems'),
          where('ownerId', '==', uid),
          limit(100),
        );
        const itemsSnap = await getDocs(q);
        if (!active) return;
        const loadedItems = itemsSnap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<WorkspaceItem, 'id'>),
        }));
        setItems(loadedItems);

        setActiveIds({
          doc: loadedItems.find((i) => i.type === 'doc')?.id || null,
          sheet: loadedItems.find((i) => i.type === 'sheet')?.id || null,
          slide: loadedItems.find((i) => i.type === 'slide')?.id || null,
          file: loadedItems.find((i) => i.type === 'file')?.id || null,
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `users/${uid}`);
      } finally {
        if (active) setLoadingProfile(false);
      }
    }

    loadUserAndWorkspace();
    return () => {
      active = false;
    };
  }, [authReady, firebaseUser?.uid]);

  // Verify returning Stripe Checkout sessions automatically
  useEffect(() => {
    if (!authReady || !firebaseUser || !profile?.onboardingCompleted) return;
    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get('stripe_session_id');
    const canceled = params.get('stripe_canceled');

    if (canceled) {
      params.delete('stripe_canceled');
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
      window.history.replaceState({}, '', nextUrl);
      return;
    }

    if (!sessionId) return;

    let active = true;
    authedFetch<BillingSyncPayload & { ok: boolean }>('/api/billing/verify-session', {
      method: 'POST',
      body: JSON.stringify({ sessionId }),
    })
      .then((res) => {
        if (!active) return;
        setProfile((prev) =>
          prev
            ? {
                ...prev,
                plan: res.plan,
                credits: res.credits,
                stripeCustomerId: res.stripeCustomerId,
                stripeSubscriptionId: res.stripeSubscriptionId,
                lastStripeSessionId: res.lastStripeSessionId,
              }
            : prev,
        );
      })
      .catch(() => {
        // Ignore invalid or expired return session IDs
      })
      .finally(() => {
        params.delete('stripe_session_id');
        const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
        window.history.replaceState({}, '', nextUrl);
      });

    return () => {
      active = false;
    };
  }, [authReady, firebaseUser?.uid, profile?.onboardingCompleted]);

  const handleCompleteOnboarding = async (opts: {
    displayName: string;
    workspaceType: WorkspaceType;
    seedStarterContent: boolean;
  }) => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    const newProfile: UserProfile = {
      uid,
      displayName: opts.displayName,
      email: firebaseUser.email || 'user@huglies.app',
      photoUrl: firebaseUser.photoURL || '',
      workspaceType: opts.workspaceType,
      onboardingCompleted: true,
      preferredDevMode: 'vscode',
      plan: 'free',
      credits: 20,
    };

    try {
      await setDoc(doc(db, 'users', uid), {
        ...newProfile,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const seededItems: WorkspaceItem[] = [];
      if (opts.seedStarterContent) {
        const docId = `doc_${Date.now()}`;
        const sheetId = `sheet_${Date.now() + 1}`;
        const slideId = `slide_${Date.now() + 2}`;

        const starters: Array<Omit<WorkspaceItem, 'createdAt' | 'updatedAt'>> = [
          {
            id: docId,
            ownerId: uid,
            type: 'doc',
            title: 'Q1 Product Launch Brief',
            folder: 'Workspace',
            starred: true,
            docText: DEFAULT_DOC_TEXT,
            sheetCells: {},
            slides: [],
            fileMeta: {},
          },
          {
            id: sheetId,
            ownerId: uid,
            type: 'sheet',
            title: 'Q1 Budget & Compute Model',
            folder: 'Finance',
            starred: false,
            docText: '',
            sheetCells: DEFAULT_SHEET_CELLS,
            slides: [],
            fileMeta: {},
          },
          {
            id: slideId,
            ownerId: uid,
            type: 'slide',
            title: 'Huglies Workspace Overview',
            folder: 'Presentations',
            starred: true,
            docText: '',
            sheetCells: {},
            slides: DEFAULT_SLIDES,
            fileMeta: {},
          },
        ];

        for (const item of starters) {
          const { id, ...rest } = item;
          await setDoc(doc(db, 'workspaceItems', id), {
            ...rest,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          seededItems.push(item);
        }

        if (opts.workspaceType === 'developer') {
          const pid = `proj_${Date.now()}`;
          await setDoc(doc(db, 'devProjects', pid), {
            ownerId: uid,
            name: 'TaskPulse Tracker',
            description: 'Full-stack task tracker with real Firestore data and backend APIs',
            slug: `taskpulse-${String(Date.now()).slice(-4)}`,
            published: false,
            publishedUrl: '',
            enabledExtensions: ['huglies.copilot', 'huglies.ts-strict'],
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          for (const f of STARTER_PROJECT_FILES) {
            const fid = `file_${f.path.replace(/[^a-zA-Z0-9]+/g, '_')}`;
            await setDoc(doc(db, 'devProjects', pid, 'files', fid), {
              ownerId: uid,
              projectId: pid,
              path: f.path,
              language: f.language,
              content: f.content,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }

          for (let i = 0; i < STARTER_API_ROUTES.length; i++) {
            const r = STARTER_API_ROUTES[i];
            await setDoc(doc(db, 'devProjects', pid, 'apiRoutes', `route_${Date.now()}_${i}`), {
              ownerId: uid,
              projectId: pid,
              ...r,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }

          for (let i = 0; i < STARTER_RECORDS.length; i++) {
            const rec = STARTER_RECORDS[i];
            await setDoc(doc(db, 'devProjects', pid, 'records', `rec_${Date.now()}_${i}`), {
              ownerId: uid,
              projectId: pid,
              collectionName: rec.collectionName,
              data: rec.data,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }
      }

      setProfile(newProfile);
      setItems(seededItems);
      setActiveIds({
        doc: seededItems.find((i) => i.type === 'doc')?.id || null,
        sheet: seededItems.find((i) => i.type === 'sheet')?.id || null,
        slide: seededItems.find((i) => i.type === 'slide')?.id || null,
        file: null,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
    }
  };

  const handleCreateItem = async (
    type: WorkspaceItemType,
    title?: string,
    content?: string,
    fileMeta?: WorkspaceItem['fileMeta'],
    customCells?: Record<string, string>,
    customSlides?: SlideItem[],
    opts?: { folder?: string; stayInCurrentApp?: boolean },
  ): Promise<WorkspaceItem | null> => {
    if (!profile) return null;
    const id = `${type}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const defaultTitle =
      title ||
      (type === 'doc'
        ? 'Untitled Document'
        : type === 'sheet'
        ? 'Untitled Spreadsheet'
        : type === 'slide'
        ? 'Untitled Presentation'
        : 'Untitled File');

    const newItem: WorkspaceItem = {
      id,
      ownerId: profile.uid,
      type,
      title: defaultTitle.slice(0, 180),
      folder: (opts?.folder || 'Workspace').slice(0, 120),
      starred: false,
      docText: content ?? '',
      sheetCells: customCells ?? {},
      slides:
        customSlides ??
        (type === 'slide'
          ? [
              {
                id: `slide-${Date.now()}`,
                title: defaultTitle,
                subtitle: 'Created in Huglies Slides',
                body: 'Key point one\nKey point two\nKey point three',
                layout: 'cover',
                notes: '',
                accentColor: '#111111',
              },
            ]
          : []),
      fileMeta: fileMeta ?? {},
    };

    try {
      const { id: _id, ...payload } = newItem;
      await setDoc(doc(db, 'workspaceItems', id), {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setItems((prev) => [newItem, ...prev]);
      setActiveIds((prev) => ({ ...prev, [type]: id }));
      if (type !== 'file' && !opts?.stayInCurrentApp) {
        setActiveApp(type === 'doc' ? 'docs' : type === 'sheet' ? 'sheets' : 'slides');
      }
      return newItem;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `workspaceItems/${id}`);
      return null;
    }
  };

  const handleSaveItem = async (id: string, patch: Partial<WorkspaceItem>) => {
    try {
      const cleanPatch: Record<string, unknown> = {
        ...patch,
        updatedAt: serverTimestamp(),
      };
      delete cleanPatch.id;
      delete cleanPatch.ownerId;
      delete cleanPatch.type;
      delete cleanPatch.createdAt;

      await updateDoc(doc(db, 'workspaceItems', id), cleanPatch);
      setItems((prev) =>
        prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `workspaceItems/${id}`);
    }
  };

  const handleDeleteItem = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'workspaceItems', id));
      setItems((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `workspaceItems/${id}`);
    }
  };

  const activeItemType: WorkspaceItemType | null =
    activeApp === 'docs'
      ? 'doc'
      : activeApp === 'sheets'
      ? 'sheet'
      : activeApp === 'slides'
      ? 'slide'
      : null;

  const activeItem = activeItemType
    ? items.find((i) => i.id === activeIds[activeItemType]) ||
      items.find((i) => i.type === activeItemType) ||
      null
    : null;

  const handleApplyAiAction = async (action: WorkspaceAiAction) => {
    if (action.actionType === 'update_doc') {
      const target =
        activeItem?.type === 'doc'
          ? activeItem
          : items.find((i) => i.type === 'doc') || null;
      if (target) {
        const nextText =
          action.docMode === 'append'
            ? `${target.docText}\n\n${action.docContent || ''}`.trim()
            : action.docContent || target.docText;
        await handleSaveItem(target.id, {
          title: action.title || target.title,
          docText: nextText,
        });
        setActiveApp('docs');
        setActiveIds((prev) => ({ ...prev, doc: target.id }));
      } else {
        await handleCreateItem('doc', action.title || 'AI Draft', action.docContent || '');
      }
    } else if (action.actionType === 'update_sheet') {
      const target =
        activeItem?.type === 'sheet'
          ? activeItem
          : items.find((i) => i.type === 'sheet') || null;
      const mergedCells = { ...(target?.sheetCells || {}) };
      for (const pair of action.sheetCells || []) {
        if (pair.cell) {
          mergedCells[pair.cell.toUpperCase()] = pair.value;
        }
      }
      if (target) {
        await handleSaveItem(target.id, {
          title: action.title || target.title,
          sheetCells: mergedCells,
        });
        setActiveApp('sheets');
        setActiveIds((prev) => ({ ...prev, sheet: target.id }));
      } else {
        await handleCreateItem('sheet', action.title || 'AI Sheet', '', {}, mergedCells);
      }
    } else if (action.actionType === 'update_slides') {
      const target =
        activeItem?.type === 'slide'
          ? activeItem
          : items.find((i) => i.type === 'slide') || null;
      const incomingSlides: SlideItem[] = (action.slides || []).map((s, idx) => ({
        id: `slide-${Date.now()}-${idx}`,
        title: s.title,
        subtitle: s.subtitle,
        body: s.body,
        layout: s.layout || 'bullets',
        notes: s.notes || '',
        accentColor: s.accentColor || '#111111',
      }));
      if (target) {
        const nextSlides =
          action.slidesMode === 'append'
            ? [...(target.slides || []), ...incomingSlides]
            : incomingSlides;
        await handleSaveItem(target.id, {
          title: action.title || target.title,
          slides: nextSlides,
        });
        setActiveApp('slides');
        setActiveIds((prev) => ({ ...prev, slide: target.id }));
      } else {
        await handleCreateItem('slide', action.title || 'AI Deck', '', {}, {}, incomingSlides);
      }
    } else if (action.actionType === 'create_item' && action.newItemType) {
      const cellsMap: Record<string, string> = {};
      for (const pair of action.sheetCells || []) {
        if (pair.cell) cellsMap[pair.cell.toUpperCase()] = pair.value;
      }
      const slideList: SlideItem[] = (action.slides || []).map((s, idx) => ({
        id: `slide-${Date.now()}-${idx}`,
        title: s.title,
        subtitle: s.subtitle,
        body: s.body,
        layout: s.layout || 'bullets',
        notes: s.notes || '',
        accentColor: s.accentColor || '#111111',
      }));
      await handleCreateItem(
        action.newItemType,
        action.title || 'AI Created Item',
        action.docContent || '',
        {},
        cellsMap,
        slideList.length ? slideList : undefined,
      );
    }
  };

  const handleUpdateSettings = async (updates: {
    displayName: string;
    workspaceType: WorkspaceType;
  }) => {
    if (!profile) return;
    try {
      await updateDoc(doc(db, 'users', profile.uid), {
        displayName: updates.displayName,
        workspaceType: updates.workspaceType,
        updatedAt: serverTimestamp(),
      });
      setProfile({ ...profile, ...updates });
      if (updates.workspaceType === 'standard' && activeApp === 'developer') {
        setActiveApp('docs');
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${profile.uid}`);
    }
  };

  const handleChangePreferredDevMode = async (mode: DevMode) => {
    if (!profile) return;
    try {
      await updateDoc(doc(db, 'users', profile.uid), {
        preferredDevMode: mode,
        updatedAt: serverTimestamp(),
      });
      setProfile((prev) => (prev ? { ...prev, preferredDevMode: mode } : prev));
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${profile.uid}`);
    }
  };

  const handleBillingSynced = (update: BillingSyncPayload) => {
    setProfile((prev) => (prev ? { ...prev, ...update } : prev));
  };

  const handleConsumeCredits = async (amount: number, aiTier?: AiTier) => {
    if (!profile) return;
    const res = await authedFetch<{ ok: boolean; plan: PlanTier; credits: number }>(
      '/api/credits/consume',
      {
        method: 'POST',
        body: JSON.stringify({ amount, aiTier: aiTier || 'lite' }),
      },
    );
    setProfile((prev) =>
      prev
        ? {
            ...prev,
            plan: res.plan,
            credits: res.credits,
          }
        : prev,
    );
  };

  if (publicShareId) {
    return (
      <SharedView
        shareId={publicShareId}
        onOpenWorkspace={() => {
          const url = new URL(window.location.href);
          url.searchParams.delete('share');
          window.history.replaceState({}, '', `${url.pathname}${url.search}`);
          setPublicShareId(null);
        }}
      />
    );
  }

  if (!authReady || (firebaseUser && loadingProfile)) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center text-sm text-neutral-600">
        Loading Huglies AI Workspace...
      </div>
    );
  }

  if (!firebaseUser || !profile || !profile.onboardingCompleted) {
    return (
      <AuthGate
        firebaseUser={firebaseUser}
        needsOnboarding={Boolean(firebaseUser)}
        onCompleteOnboarding={handleCompleteOnboarding}
      />
    );
  }

  const currentPlan: PlanTier = profile.plan || 'free';
  const currentCredits: number =
    typeof profile.credits === 'number' ? profile.credits : 20;
  const planDef = getPlanDefinition(currentPlan);

  const handleOpenWorkspaceItem = (item: WorkspaceItem) => {
    if (item.type === 'doc') {
      setActiveIds((p) => ({ ...p, doc: item.id }));
      setActiveApp('docs');
    } else if (item.type === 'sheet') {
      setActiveIds((p) => ({ ...p, sheet: item.id }));
      setActiveApp('sheets');
    } else if (item.type === 'slide') {
      setActiveIds((p) => ({ ...p, slide: item.id }));
      setActiveApp('slides');
    } else {
      setActiveIds((p) => ({ ...p, file: item.id }));
      setActiveApp('files');
    }
  };

  const handleQuickPromptFromHome = (
    targetApp: 'docs' | 'sheets' | 'slides' | 'video' | 'developer',
    promptText: string,
  ) => {
    if (targetApp === 'video') {
      setInitialVideoProject(null);
      setInitialVideoStoryboard(null);
      setInitialVideoPrompt(promptText);
      setActiveApp('video');
      return;
    }
    if (targetApp === 'developer') {
      setActiveApp('developer');
      return;
    }
    setActiveApp(targetApp);
    setShowAiSidebar(true);
    setQueuedAiPrompt({ id: Date.now(), text: promptText });
  };

  const handleUseTemplate = async (templateId: StarterTemplateId) => {
    if (templateId === 'project_brief_doc') {
      await handleCreateItem('doc', 'Project Launch Brief', TEMPLATE_PROJECT_BRIEF_TEXT);
      return;
    }
    if (templateId === 'monthly_budget_sheet') {
      await handleCreateItem('sheet', 'Monthly Budget Model', '', {}, TEMPLATE_MONTHLY_BUDGET_CELLS);
      return;
    }
    if (templateId === 'product_pitch_slides') {
      await handleCreateItem('slide', 'Product Pitch Deck', '', {}, {}, TEMPLATE_PRODUCT_PITCH_SLIDES);
      return;
    }
    if (templateId === 'social_promo_video') {
      setInitialVideoProject(null);
      setInitialVideoPrompt(null);
      setInitialVideoStoryboard({
        title: 'Social Promo Reel',
        prompt: 'Launch promo highlight reel',
        aspectRatio: '16:9',
        storyboard: TEMPLATE_SOCIAL_PROMO_STORYBOARD,
      });
      setActiveApp('video');
    }
  };

  const handleDocToSlides = async (docTitle: string, docContent: string) => {
    const generated = convertDocToSlides(docTitle, docContent);
    await handleCreateItem('slide', `${docTitle || 'Document'} Deck`, '', {}, {}, generated);
  };

  const handleDocToVideo = (docTitle: string, docContent: string) => {
    const storyboard = convertDocToStoryboard(docTitle, docContent);
    setInitialVideoProject(null);
    setInitialVideoPrompt(null);
    setInitialVideoStoryboard({
      title: `${docTitle || 'Document'} Video`,
      prompt: docContent.slice(0, 300),
      aspectRatio: '16:9',
      storyboard,
    });
    setActiveApp('video');
  };

  const handleSlidesToVideo = (deckTitle: string, slides: SlideItem[]) => {
    const storyboard = convertSlidesToStoryboard(slides);
    setInitialVideoProject(null);
    setInitialVideoPrompt(null);
    setInitialVideoStoryboard({
      title: `${deckTitle || 'Presentation'} Video`,
      prompt: slides.map((s) => s.title).join(' · ').slice(0, 300),
      aspectRatio: '16:9',
      storyboard,
    });
    setActiveApp('video');
  };

  const handleSheetToSlide = async (sheetTitle: string, cells: Record<string, string>) => {
    const summarySlide = convertSheetToSlide(sheetTitle, cells);
    const targetDeck =
      items.find((i) => i.id === activeIds.slide) ||
      items.find((i) => i.type === 'slide') ||
      null;
    if (targetDeck) {
      const nextSlides = [...(targetDeck.slides || []), summarySlide].slice(0, 40);
      await handleSaveItem(targetDeck.id, { slides: nextSlides });
      setActiveIds((prev) => ({ ...prev, slide: targetDeck.id }));
      setActiveApp('slides');
    } else {
      await handleCreateItem('slide', `${sheetTitle || 'Sheet'} Summary`, '', {}, {}, [summarySlide]);
    }
  };

  const navApps: Array<{ id: WorkspaceAppId; label: string; icon: typeof FileText }> = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'files', label: 'Files', icon: FolderOpen },
    { id: 'docs', label: 'Docs', icon: FileText },
    { id: 'sheets', label: 'Sheets', icon: Table2 },
    { id: 'slides', label: 'Slides', icon: Layers },
    { id: 'video', label: 'Video', icon: Video },
    ...(profile.workspaceType === 'developer'
      ? [{ id: 'developer' as const, label: 'Developer', icon: Code2 }]
      : []),
  ];

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-neutral-50 text-black">
      {/* Monochrome Top Bar */}
      <header className="print:hidden h-14 shrink-0 bg-white border-b border-neutral-200 px-5 flex items-center justify-between gap-6">
        <button
          type="button"
          onClick={() => setActiveApp('home')}
          className="text-base font-bold tracking-tight text-black whitespace-nowrap shrink-0 font-display hover:opacity-80 cursor-pointer"
        >
          Huglies AI Workspace
        </button>

        <nav className="flex items-center gap-1 overflow-x-auto">
          {navApps.map((nav) => {
            const Icon = nav.icon;
            const isActive = activeApp === nav.id;
            return (
              <button
                key={nav.id}
                type="button"
                onClick={() => setActiveApp(nav.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-black text-white'
                    : 'text-neutral-600 hover:text-black hover:bg-neutral-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {nav.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 shrink-0 relative">
          <button
            type="button"
            onClick={() => setShowUploadModal(true)}
            title="Upload files or create new (+)"
            aria-label="Upload files or create"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-black bg-neutral-100 border border-neutral-200 rounded-lg hover:bg-neutral-200 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Upload</span>
          </button>

          <button
            type="button"
            onClick={() => setShowCommandPalette(true)}
            title="Quick Command Bar (Ctrl/Cmd + K)"
            className="hidden sm:inline-flex items-center gap-2 px-2.5 py-1.5 text-xs text-neutral-600 bg-neutral-100 border border-neutral-200 rounded-lg hover:text-black hover:bg-neutral-200 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Search className="w-3.5 h-3.5" />
            <span>Search</span>
            <kbd className="text-[10px] font-mono text-neutral-400">⌘K</kbd>
          </button>

          <button
            type="button"
            onClick={() => setShowPlans(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-black bg-neutral-100 border border-neutral-200 rounded-lg hover:bg-neutral-200 cursor-pointer whitespace-nowrap shrink-0 tabular-nums"
          >
            {planDef.name} · {currentCredits} cr
          </button>

          {activeApp !== 'developer' && activeApp !== 'video' && activeApp !== 'home' && (
            <button
              type="button"
              onClick={() => setShowAiSidebar((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                showAiSidebar
                  ? 'bg-black text-white hover:bg-neutral-800'
                  : 'bg-neutral-100 text-neutral-800 hover:bg-neutral-200'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Huglies AI
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowAppLauncher((v) => !v)}
            title="Huglies Workspace Apps"
            className="p-2 text-neutral-600 hover:text-black hover:bg-neutral-100 rounded-lg cursor-pointer"
          >
            <LayoutGrid className="w-4 h-4" />
          </button>
          {showAppLauncher && (
            <div className="absolute right-0 top-12 z-50 w-64 bg-white border border-neutral-200 rounded-2xl shadow-lg p-3 grid grid-cols-3 gap-2">
              {navApps.map((appItem) => {
                const Icon = appItem.icon;
                return (
                  <button
                    key={appItem.id}
                    type="button"
                    onClick={() => {
                      setActiveApp(appItem.id);
                      setShowAppLauncher(false);
                    }}
                    className={`flex flex-col items-center justify-center gap-1.5 p-2.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                      activeApp === appItem.id
                        ? 'bg-black text-white'
                        : 'text-neutral-700 hover:bg-neutral-100'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                    <span className="text-[11px]">{appItem.label}</span>
                  </button>
                );
              })}
            </div>
          )}
          <button
            type="button"
            onClick={() => setShowSettings(true)}
            title="Account & Workspace Settings"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-800 bg-neutral-100 rounded-lg hover:bg-neutral-200 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Settings className="w-3.5 h-3.5" />
            <span className="max-w-[120px] truncate">{profile.displayName}</span>
          </button>
          <button
            type="button"
            onClick={() => signOutUser()}
            title="Sign out"
            className="p-2 text-neutral-500 hover:text-black hover:bg-neutral-100 rounded-lg cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <main className="flex-1 min-w-0 h-full overflow-hidden">
          {activeApp === 'home' && (
            <HomeWorkspace
              profile={profile}
              items={items}
              onNavigateApp={(app) => setActiveApp(app)}
              onOpenWorkspaceItem={handleOpenWorkspaceItem}
              onCreateWorkspaceItem={(type, title) => handleCreateItem(type, title)}
              onOpenVideoProject={(proj) => {
                setInitialVideoPrompt(null);
                setInitialVideoStoryboard(null);
                setInitialVideoProject(proj);
                setActiveApp('video');
              }}
              onQuickPrompt={handleQuickPromptFromHome}
              onUseTemplate={handleUseTemplate}
              onOpenSettings={() => setShowSettings(true)}
              onOpenUploadModal={() => setShowUploadModal(true)}
              onSaveUploadedItem={async (type, title, content, meta, cells) =>
                handleCreateItem(type, title, content, meta, cells, undefined, {
                  stayInCurrentApp: true,
                })
              }
            />
          )}

          {activeApp === 'files' && (
            <FilesDrive
              items={items}
              onOpenItem={handleOpenWorkspaceItem}
              onCreateItem={async (type, title, content, meta, cells) => {
                await handleCreateItem(type, title, content, meta, cells, undefined, {
                  stayInCurrentApp: type === 'file',
                });
              }}
              onToggleStar={(item) => handleSaveItem(item.id, { starred: !item.starred })}
              onRenameItem={(item, newTitle) =>
                handleSaveItem(item.id, { title: newTitle.slice(0, 180) })
              }
              onMoveFolder={(item, folder) =>
                handleSaveItem(item.id, { folder: folder.slice(0, 120) })
              }
              onDuplicateItem={async (item) => {
                await handleCreateItem(
                  item.type,
                  `${item.title} (Copy)`.slice(0, 180),
                  item.docText,
                  item.fileMeta,
                  item.sheetCells,
                  item.slides,
                  { folder: item.folder || 'Workspace', stayInCurrentApp: true },
                );
              }}
              onDeleteItem={handleDeleteItem}
            />
          )}

          {activeApp === 'docs' && (
            <DocsEditor
              items={items}
              activeId={activeIds.doc}
              onSelect={(id) => setActiveIds((p) => ({ ...p, doc: id }))}
              onCreate={async (title) => {
                await handleCreateItem('doc', title);
              }}
              onSave={handleSaveItem}
              onConvertToSlides={handleDocToSlides}
              onConvertToVideo={handleDocToVideo}
              onShare={(docItem, curTitle, curText) =>
                setShareTarget({
                  sourceId: docItem.id,
                  itemType: 'doc',
                  title: curTitle || docItem.title,
                  docText: curText,
                })
              }
            />
          )}

          {activeApp === 'sheets' && (
            <SheetsEditor
              items={items}
              activeId={activeIds.sheet}
              onSelect={(id) => setActiveIds((p) => ({ ...p, sheet: id }))}
              onCreate={async (title) => {
                await handleCreateItem('sheet', title);
              }}
              onSave={handleSaveItem}
              onExportToSlide={handleSheetToSlide}
            />
          )}

          {activeApp === 'slides' && (
            <SlidesEditor
              items={items}
              activeId={activeIds.slide}
              onSelect={(id) => setActiveIds((p) => ({ ...p, slide: id }))}
              onCreate={async (title) => {
                await handleCreateItem('slide', title);
              }}
              onSave={handleSaveItem}
              onConvertToVideo={handleSlidesToVideo}
              onShare={(deckItem, curTitle, curSlides) =>
                setShareTarget({
                  sourceId: deckItem.id,
                  itemType: 'slide',
                  title: curTitle || deckItem.title,
                  slides: curSlides,
                })
              }
            />
          )}

          {activeApp === 'video' && (
            <VideoStudio
              ownerId={profile.uid}
              onConsumeCredits={handleConsumeCredits}
              initialPrompt={initialVideoPrompt}
              initialProject={initialVideoProject}
              initialStoryboard={initialVideoStoryboard}
              onShareProject={(payload) =>
                setShareTarget({
                  sourceId: payload.sourceId,
                  itemType: 'video',
                  title: payload.title,
                  storyboard: payload.storyboard,
                  aspectRatio: payload.aspectRatio,
                  durationSec: payload.durationSec,
                  posterDataUrl: payload.posterDataUrl,
                })
              }
              onClearInitial={() => {
                setInitialVideoPrompt(null);
                setInitialVideoProject(null);
                setInitialVideoStoryboard(null);
              }}
            />
          )}

          {activeApp === 'developer' && profile.workspaceType === 'developer' && (
            <DeveloperWorkspace
              profile={profile}
              currentPlan={currentPlan}
              credits={currentCredits}
              onConsumeCredits={handleConsumeCredits}
              onOpenPlans={() => setShowPlans(true)}
              onChangePreferredDevMode={handleChangePreferredDevMode}
            />
          )}
        </main>

        {activeApp !== 'developer' && activeApp !== 'video' && activeApp !== 'home' && showAiSidebar && (
          <div className="print:hidden flex shrink-0 h-full">
            <SplitHandle
              orientation="vertical"
              theme="light"
              ariaLabel="Resize Huglies AI sidebar"
              onResizeDelta={(delta) =>
                setAiSidebarWidth((w) => Math.max(280, Math.min(560, w - delta)))
              }
              onReset={() => setAiSidebarWidth(360)}
            />
            <HugliesAiSidebar
              widthPx={aiSidebarWidth}
              activeApp={activeApp}
              activeItem={activeItem}
              allItems={items}
              currentPlan={currentPlan}
              credits={currentCredits}
              onConsumeCredits={handleConsumeCredits}
              onOpenPlans={() => setShowPlans(true)}
              onApplyAction={handleApplyAiAction}
              onNavigateApp={(app) => setActiveApp(app)}
              onClose={() => setShowAiSidebar(false)}
              queuedPrompt={queuedAiPrompt}
              onQueuedPromptHandled={() => setQueuedAiPrompt(null)}
              onUploadLocalFile={async (type, title, content, meta, cells) =>
                handleCreateItem(type, title, content, meta, cells, undefined, {
                  stayInCurrentApp: true,
                })
              }
            />
          </div>
        )}
      </div>

      {showUploadModal && (
        <UploadModal
          existingItems={items}
          onClose={() => setShowUploadModal(false)}
          onUploadItem={async (type, title, content, meta, cells, slides, opts) => {
            await handleCreateItem(type, title, content, meta, cells, slides, opts);
          }}
          onQuickCreate={(type, title) => {
            if (type === 'video') {
              setActiveApp('video');
            } else {
              handleCreateItem(type, title);
            }
          }}
          onNavigateApp={(app) => setActiveApp(app)}
        />
      )}

      {showSettings && (
        <AccountSettingsModal
          profile={profile}
          onClose={() => setShowSettings(false)}
          onSave={handleUpdateSettings}
        />
      )}

      {showPlans && (
        <PlansModal
          currentPlan={currentPlan}
          currentCredits={currentCredits}
          stripeCustomerId={profile.stripeCustomerId}
          stripeSubscriptionId={profile.stripeSubscriptionId}
          onBillingSynced={handleBillingSynced}
          onClose={() => setShowPlans(false)}
        />
      )}

      {showCommandPalette && (
        <CommandPalette
          ownerId={profile.uid}
          workspaceType={profile.workspaceType}
          items={items}
          onClose={() => setShowCommandPalette(false)}
          onNavigateApp={(app) => setActiveApp(app)}
          onOpenWorkspaceItem={handleOpenWorkspaceItem}
          onOpenVideoProject={(proj) => {
            setInitialVideoPrompt(null);
            setInitialVideoStoryboard(null);
            setInitialVideoProject(proj);
            setActiveApp('video');
          }}
          onCreateItem={(type, title) => handleCreateItem(type, title)}
          onOpenPlans={() => setShowPlans(true)}
          onOpenSettings={() => setShowSettings(true)}
        />
      )}

      {shareTarget && (
        <ShareModal
          ownerId={profile.uid}
          authorName={profile.displayName}
          target={shareTarget}
          onClose={() => setShareTarget(null)}
        />
      )}
    </div>
  );
}
