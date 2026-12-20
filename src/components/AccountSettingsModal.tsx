import { useState } from 'react';
import { Code2, FileText, X } from 'lucide-react';
import type { UserProfile, WorkspaceType } from '../types/workspace';

interface AccountSettingsModalProps {
  profile: UserProfile;
  onClose: () => void;
  onSave: (updates: { displayName: string; workspaceType: WorkspaceType }) => Promise<void>;
}

export function AccountSettingsModal({ profile, onClose, onSave }: AccountSettingsModalProps) {
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [workspaceType, setWorkspaceType] = useState<WorkspaceType>(profile.workspaceType);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) return;
    setError('');
    setSaving(true);
    try {
      await onSave({ displayName: displayName.trim().slice(0, 100), workspaceType });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="bg-white border border-neutral-300 rounded-2xl max-w-lg w-full p-6 space-y-5 text-black">
        <div className="flex items-center justify-between border-b border-neutral-200 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-black">Account & Workspace Settings</h2>
            <p className="text-xs text-neutral-500 mt-0.5">{profile.email}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="p-2 text-neutral-500 hover:text-black rounded-lg hover:bg-neutral-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label htmlFor="settingsDisplayName" className="block text-sm font-medium text-neutral-900 mb-1.5">
              Display Name
            </label>
            <input
              id="settingsDisplayName"
              type="text"
              required
              maxLength={100}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-black/15 focus:border-black"
            />
          </div>

          <div className="space-y-2.5">
            <span className="block text-sm font-medium text-neutral-900">Workspace for Developer</span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setWorkspaceType('standard')}
                className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                  workspaceType === 'standard'
                    ? 'border-black bg-neutral-100'
                    : 'border-neutral-200 hover:border-neutral-400'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-sm font-semibold text-black">Standard</span>
                  <FileText className="w-4 h-4 text-neutral-600" />
                </div>
                <p className="text-xs text-neutral-600">Docs, Sheets, Slides, Files</p>
              </button>

              <button
                type="button"
                onClick={() => setWorkspaceType('developer')}
                className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                  workspaceType === 'developer'
                    ? 'border-black bg-neutral-100'
                    : 'border-neutral-200 hover:border-neutral-400'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-sm font-semibold text-black">Developer</span>
                  <Code2 className="w-4 h-4 text-black" />
                </div>
                <p className="text-xs text-neutral-600">Code IDE & Prompt Builder</p>
              </button>
            </div>
          </div>

          {error && (
            <p className="text-xs text-black bg-neutral-100 border border-neutral-900 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-neutral-700 bg-neutral-100 rounded-lg hover:bg-neutral-200 cursor-pointer whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-white bg-black rounded-lg hover:bg-neutral-800 disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
            >
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
