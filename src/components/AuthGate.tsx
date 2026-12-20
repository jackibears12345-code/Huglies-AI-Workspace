import { useState } from 'react';
import type { User } from 'firebase/auth';
import { Code2, FileText, Layers, Play, ShieldCheck, Table2 } from 'lucide-react';
import { signInWithGoogle, signOutUser } from '../lib/firebase';
import type { WorkspaceType } from '../types/workspace';

interface AuthGateProps {
  firebaseUser: User | null;
  needsOnboarding: boolean;
  onCompleteOnboarding: (opts: {
    displayName: string;
    workspaceType: WorkspaceType;
    seedStarterContent: boolean;
  }) => Promise<void>;
}

export function AuthGate({
  firebaseUser,
  needsOnboarding,
  onCompleteOnboarding,
}: AuthGateProps) {
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState('');
  const [imgFailed, setImgFailed] = useState(false);

  const [displayName, setDisplayName] = useState(
    firebaseUser?.displayName || firebaseUser?.email?.split('@')[0] || 'Creator',
  );
  const [workspaceType, setWorkspaceType] = useState<WorkspaceType>('developer');
  const [seedStarterContent, setSeedStarterContent] = useState(true);
  const [savingSetup, setSavingSetup] = useState(false);

  const handleGoogleSignIn = async () => {
    setAuthError('');
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to sign in right now.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) return;
    setAuthError('');
    setSavingSetup(true);
    try {
      await onCompleteOnboarding({
        displayName: displayName.trim().slice(0, 100),
        workspaceType,
        seedStarterContent,
      });
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Failed to save workspace profile.');
    } finally {
      setSavingSetup(false);
    }
  };

  if (firebaseUser && needsOnboarding) {
    return (
      <div className="min-h-screen bg-neutral-50 text-black flex items-center justify-center p-6">
        <div className="max-w-2xl w-full bg-white border border-neutral-200 rounded-2xl p-8 space-y-6">
          <div className="flex items-start justify-between gap-4 border-b border-neutral-200 pb-5">
            <div>
              <p className="text-xs font-medium text-neutral-500 mb-1">Account Creation</p>
              <h1 className="text-2xl font-semibold text-black text-balance">
                Configure your Huglies AI Workspace
              </h1>
              <p className="text-sm text-neutral-600 mt-1">
                Signed in as {firebaseUser.email}
              </p>
            </div>
            <button
              type="button"
              onClick={() => signOutUser()}
              className="text-xs font-medium text-neutral-600 hover:text-black whitespace-nowrap shrink-0 cursor-pointer"
            >
              Switch account
            </button>
          </div>

          <form onSubmit={handleCreateAccount} className="space-y-6">
            <div>
              <label htmlFor="displayNameInput" className="block text-sm font-medium text-neutral-900 mb-1.5">
                Workspace Display Name
              </label>
              <input
                id="displayNameInput"
                type="text"
                required
                maxLength={100}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your name or team handle"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-black/15 focus:border-black"
              />
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-neutral-900">
                  Workspace Mode Setting
                </span>
                <span className="text-xs text-neutral-500">
                  Adjustable anytime in Account Settings
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => setWorkspaceType('standard')}
                  className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                    workspaceType === 'standard'
                      ? 'border-black bg-neutral-100'
                      : 'border-neutral-200 bg-white hover:border-neutral-400'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm font-semibold text-black">Standard Workspace</span>
                    <FileText className="w-4 h-4 text-neutral-700" />
                  </div>
                  <p className="text-xs text-neutral-600 leading-relaxed">
                    Docs, Sheets, Slides, and Files powered by the embedded Huglies AI assistant.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setWorkspaceType('developer')}
                  className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                    workspaceType === 'developer'
                      ? 'border-black bg-neutral-100'
                      : 'border-neutral-200 bg-white hover:border-neutral-400'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-sm font-semibold text-black">Workspace for Developer</span>
                    <Code2 className="w-4 h-4 text-black" />
                  </div>
                  <p className="text-xs text-neutral-600 leading-relaxed">
                    Includes all workspace apps plus Code IDE & Backend and Prompt Builder.
                  </p>
                </button>
              </div>
            </div>

            <label className="flex items-start gap-3 p-3.5 rounded-xl border border-neutral-200 bg-neutral-50 cursor-pointer">
              <input
                type="checkbox"
                checked={seedStarterContent}
                onChange={(e) => setSeedStarterContent(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-neutral-400 text-black focus:ring-black"
              />
              <div>
                <span className="block text-sm font-medium text-black">
                  Start with sample workspace files & starter project
                </span>
                <span className="block text-xs text-neutral-600 mt-0.5">
                  Adds a Launch Brief Doc, Q1 Budget Sheet, Overview Slides, and a TaskPulse developer project.
                </span>
              </div>
            </label>

            {authError && (
              <p className="text-sm text-black bg-neutral-100 border border-neutral-900 rounded-lg px-3.5 py-2.5">
                {authError}
              </p>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="submit"
                disabled={savingSetup}
                className="px-5 py-2.5 text-sm font-semibold text-white bg-black rounded-lg hover:bg-neutral-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {savingSetup ? 'Creating Workspace...' : 'Create Workspace Account'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white text-black flex flex-col">
      <header className="flex items-center justify-between gap-8 px-6 lg:px-10 py-4 bg-white border-b border-neutral-200">
        <span className="text-lg font-bold tracking-tight text-black whitespace-nowrap shrink-0 font-display">
          Huglies AI Workspace
        </span>
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-neutral-600">
          <a href="#suite" className="hover:text-black transition-colors whitespace-nowrap shrink-0">Docs & Sheets</a>
          <a href="#suite" className="hover:text-black transition-colors whitespace-nowrap shrink-0">Slides & Files</a>
          <a href="#developer-modes" className="hover:text-black transition-colors whitespace-nowrap shrink-0">Code IDE & Backend</a>
          <a href="#developer-modes" className="hover:text-black transition-colors whitespace-nowrap shrink-0">Prompt Builder</a>
        </nav>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={signingIn}
            className="px-4 py-2 text-xs font-semibold text-white bg-black rounded-lg hover:bg-neutral-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            {signingIn ? 'Signing in...' : 'Sign in'}
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-6 lg:px-10 py-12 space-y-12">
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
            <div className="space-y-3">
              <p className="text-xs font-medium text-neutral-500">
                Unified Productivity · Embedded AI · Developer Studio
              </p>
              <h1 className="text-3xl lg:text-5xl font-bold tracking-tight text-black text-balance leading-[1.1]">
                One monochrome workspace for documents, data, and shipping software.
              </h1>
              <p className="text-base text-neutral-600 leading-relaxed max-w-xl">
                Author Docs, model Sheets, design Slides, and organize Files alongside Huglies AI—then switch seamlessly into Code IDE & Backend or Prompt Builder.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={signingIn}
                className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-black rounded-lg hover:bg-neutral-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Play className="w-4 h-4" />
                {signingIn ? 'Connecting...' : 'Get Started'}
              </button>
              <span className="text-xs text-neutral-500">
                Choose Standard or Developer Workspace on sign-in
              </span>
            </div>

            {authError && (
              <p className="text-sm text-black bg-neutral-100 border border-neutral-900 rounded-lg px-4 py-2.5">
                {authError}
              </p>
            )}
          </div>

          <div className="lg:col-span-6">
            <div className="h-full min-h-[300px] rounded-2xl overflow-hidden border border-neutral-200 bg-neutral-100">
              {!imgFailed ? (
                <img
                  src="/src/assets/images/workspace_studio_hero_1797602468004.jpg"
                  alt="Huglies AI Workspace studio environment"
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="w-full h-full object-cover grayscale contrast-125"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center p-8 bg-neutral-950 text-white">
                  <Layers className="w-10 h-10 text-white mb-3" />
                  <p className="text-sm font-medium">Huglies AI Workspace Studio</p>
                </div>
              )}
            </div>
          </div>
        </section>

        <section id="suite" className="grid grid-cols-1 md:grid-cols-4 gap-4 border-t border-neutral-200 pt-8">
          <div className="p-5 bg-white border border-neutral-200 rounded-xl space-y-2">
            <FileText className="w-5 h-5 text-black" />
            <h2 className="text-sm font-semibold text-black">Docs</h2>
            <p className="text-xs text-neutral-600 leading-relaxed">
              Structured writing with formatting tools and AI drafting inside the canvas.
            </p>
          </div>
          <div className="p-5 bg-white border border-neutral-200 rounded-xl space-y-2">
            <Table2 className="w-5 h-5 text-black" />
            <h2 className="text-sm font-semibold text-black">Sheets</h2>
            <p className="text-xs text-neutral-600 leading-relaxed">
              Formula-driven spreadsheets with SUM, AVERAGE, MIN, MAX, and AI table generation.
            </p>
          </div>
          <div className="p-5 bg-white border border-neutral-200 rounded-xl space-y-2">
            <Layers className="w-5 h-5 text-black" />
            <h2 className="text-sm font-semibold text-black">Slides</h2>
            <p className="text-xs text-neutral-600 leading-relaxed">
              Multi-layout decks with speaker notes, fullscreen present mode, and AI deck creation.
            </p>
          </div>
          <div className="p-5 bg-white border border-neutral-200 rounded-xl space-y-2">
            <ShieldCheck className="w-5 h-5 text-black" />
            <h2 className="text-sm font-semibold text-black">Files</h2>
            <p className="text-xs text-neutral-600 leading-relaxed">
              Unified file manager to upload, organize, star, and query workspace assets.
            </p>
          </div>
        </section>

        <section id="developer-modes" className="bg-black text-white rounded-2xl p-6 lg:p-8 space-y-5">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-neutral-400 mb-1">Workspace for Developer</p>
              <h2 className="text-xl font-semibold text-white">
                Two integrated developer modes
              </h2>
            </div>
            <span className="text-xs text-neutral-400">
              Code IDE & Backend · Prompt Builder
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-white">01. Code IDE & Backend</h3>
              <p className="text-xs text-neutral-400 leading-relaxed">
                Full dark workbench with file explorer, extensions, interactive terminal, Firestore Data, API Routes, and Secrets Vault—paired with a Matrix-powered autonomous AI Agent.
              </p>
            </div>
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-white">02. Prompt Builder</h3>
              <p className="text-xs text-neutral-400 leading-relaxed">
                Prompt-driven full-stack app builder where you describe what you want and AI builds the live app with real data, backend APIs, secrets, Preview/Code toggle, ZIP download, and one-click publishing.
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
