import { useEffect, useState } from 'react';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { Check, Copy, Globe, Link2, Loader2, Trash2, X } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type {
  SharedItemType,
  SlideItem,
  VideoAspectRatio,
  VideoStoryboard,
} from '../types/workspace';

export interface ShareTargetPayload {
  sourceId: string;
  itemType: SharedItemType;
  title: string;
  docText?: string;
  slides?: SlideItem[];
  storyboard?: VideoStoryboard;
  posterDataUrl?: string;
  aspectRatio?: VideoAspectRatio;
  durationSec?: number;
}

interface ShareModalProps {
  ownerId: string;
  authorName: string;
  target: ShareTargetPayload;
  onClose: () => void;
}

export function ShareModal({ ownerId, authorName, target, onClose }: ShareModalProps) {
  const safeSource = target.sourceId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);
  const shareId = `share_${target.itemType}_${safeSource}`;
  const shareUrl = `${window.location.origin}/?share=${encodeURIComponent(shareId)}`;

  const [loadingExisting, setLoadingExisting] = useState(true);
  const [existsInDb, setExistsInDb] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let active = true;
    async function checkExisting() {
      setLoadingExisting(true);
      try {
        const snap = await getDoc(doc(db, 'sharedItems', shareId));
        if (!active) return;
        setExistsInDb(snap.exists());
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `sharedItems/${shareId}`);
      } finally {
        if (active) setLoadingExisting(false);
      }
    }
    checkExisting();
    return () => {
      active = false;
    };
  }, [shareId]);

  const buildSanitizedStoryboard = (): VideoStoryboard => {
    const sb = target.storyboard;
    if (!sb) {
      return {
        scenes: [],
        filter: 'clean',
        speed: 1,
        trimStartSec: 0,
        trimEndSec: 0,
        overlayTitle: '',
      };
    }
    return {
      scenes: (sb.scenes || []).slice(0, 12).map((s) => ({
        id: s.id,
        headline: (s.headline || '').slice(0, 100),
        subtitle: (s.subtitle || '').slice(0, 180),
        captionPosition: s.captionPosition || 'center',
        durationSec: s.durationSec || 3,
        motion: s.motion || 'ken_burns',
        transition: s.transition || 'crossfade',
        bgStyle: s.bgStyle || 'gradient',
        bgPrimary: s.bgPrimary || '#0f172a',
        bgSecondary: s.bgSecondary || '#1e293b',
        accentColor: s.accentColor || '#38bdf8',
        textColor: s.textColor || '#ffffff',
      })),
      filter: sb.filter || 'clean',
      speed: sb.speed || 1,
      trimStartSec: sb.trimStartSec || 0,
      trimEndSec: sb.trimEndSec || 0,
      overlayTitle: (sb.overlayTitle || '').slice(0, 80),
    };
  };

  const handlePublishSnapshot = async () => {
    setSaving(true);
    setErrorMsg('');
    setStatusMsg('');

    const payload = {
      shareId,
      ownerId,
      authorName: (authorName.trim() || 'Workspace Author').slice(0, 100),
      itemType: target.itemType,
      title: (target.title.trim() || 'Shared Snapshot').slice(0, 180),
      docText: (target.docText || '').slice(0, 195000),
      slides: (target.slides || []).slice(0, 40),
      storyboard: buildSanitizedStoryboard(),
      posterDataUrl: (target.posterDataUrl || '').slice(0, 118000),
      aspectRatio: target.aspectRatio || '16:9',
      durationSec: Math.max(0, Math.min(300, Math.round(target.durationSec || 0))),
    };

    try {
      const ref = doc(db, 'sharedItems', shareId);
      if (existsInDb) {
        const { shareId: _s, ownerId: _o, itemType: _t, ...updateFields } = payload;
        await updateDoc(ref, {
          ...updateFields,
          updatedAt: serverTimestamp(),
        });
        setStatusMsg('Shared snapshot updated.');
      } else {
        await setDoc(ref, {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setExistsInDb(true);
        setStatusMsg('Read-only share link published.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to publish share link.');
      handleFirestoreError(err, existsInDb ? OperationType.UPDATE : OperationType.CREATE, `sharedItems/${shareId}`);
    } finally {
      setSaving(false);
    }
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setErrorMsg('Could not copy link automatically. Copy the URL from the box above.');
    }
  };

  const handleDisableLink = async () => {
    setSaving(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      await deleteDoc(doc(db, 'sharedItems', shareId));
      setExistsInDb(false);
      setStatusMsg('Share link disabled.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to disable share link.');
      handleFirestoreError(err, OperationType.DELETE, `sharedItems/${shareId}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white border border-neutral-200 rounded-2xl shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Globe className="w-4 h-4 text-black shrink-0" />
            <h2 className="text-sm font-semibold text-black font-display truncate">
              Share Read-Only Snapshot
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-neutral-500 hover:text-black rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="p-3 bg-neutral-50 border border-neutral-200 rounded-xl space-y-1">
            <div className="text-xs font-semibold text-black truncate">{target.title}</div>
            <div className="text-[11px] text-neutral-500">
              Anyone with this link can view a read-only snapshot without signing in.
            </div>
          </div>

          {errorMsg && (
            <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              {errorMsg}
            </div>
          )}

          {statusMsg && (
            <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">
              {statusMsg}
            </div>
          )}

          {loadingExisting ? (
            <div className="py-6 flex items-center justify-center gap-2 text-xs text-neutral-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              Checking share status...
            </div>
          ) : existsInDb ? (
            <div className="space-y-3">
              <label className="block text-xs font-medium text-neutral-700">
                Public View Link
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={shareUrl}
                  onFocus={(e) => e.target.select()}
                  className="flex-1 px-3 py-2 text-xs font-mono bg-neutral-50 border border-neutral-200 rounded-lg text-neutral-800 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-black hover:bg-neutral-800 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-neutral-100 gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleDisableLink}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Disable Link
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handlePublishSnapshot}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-black bg-neutral-100 hover:bg-neutral-200 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
                  Update Snapshot
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-neutral-600 leading-relaxed">
                Publishing creates a snapshot of the current {target.itemType === 'doc' ? 'document' : target.itemType === 'slide' ? 'presentation' : 'video storyboard'} that you can update or revoke at any time.
              </p>
              <button
                type="button"
                disabled={saving}
                onClick={handlePublishSnapshot}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-black hover:bg-neutral-800 rounded-lg cursor-pointer disabled:opacity-50"
              >
                {saving ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Publishing...
                  </>
                ) : (
                  <>
                    <Link2 className="w-3.5 h-3.5" />
                    Create Public Share Link
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
