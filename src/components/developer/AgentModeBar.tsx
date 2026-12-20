import { Hammer, HelpCircle, ListChecks, MessageSquare } from 'lucide-react';
import type { AgentMode } from '../../types/workspace';

interface AgentModeBarProps {
  mode: AgentMode;
  onChange: (mode: AgentMode) => void;
  disabled?: boolean;
}

export const AGENT_MODE_META: Record<
  AgentMode,
  {
    label: string;
    shortHint: string;
    placeholder: string;
  }
> = {
  build: {
    label: 'Build',
    shortHint: 'Writes code, APIs & data live',
    placeholder: 'Describe what to build or change...',
  },
  plan: {
    label: 'Plan',
    shortHint: 'Designs step-by-step plan (no file edits)',
    placeholder: 'Describe a feature to architect and plan first...',
  },
  ask: {
    label: 'Ask',
    shortHint: 'Answers from your project files (no edits)',
    placeholder: 'Ask how code, routes, or data work...',
  },
  chat: {
    label: 'Chat',
    shortHint: 'Open engineering chat (no file edits)',
    placeholder: 'Brainstorm ideas, syntax, or architecture...',
  },
};

const MODE_ORDER: Array<{ id: AgentMode; label: string; Icon: typeof Hammer }> = [
  { id: 'build', label: 'Build', Icon: Hammer },
  { id: 'plan', label: 'Plan', Icon: ListChecks },
  { id: 'ask', label: 'Ask', Icon: HelpCircle },
  { id: 'chat', label: 'Chat', Icon: MessageSquare },
];

export function AgentModeBar({ mode, onChange, disabled = false }: AgentModeBarProps) {
  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-4 gap-1 p-1 bg-neutral-900 border border-neutral-800 rounded-lg">
        {MODE_ORDER.map(({ id, label, Icon }) => {
          const active = mode === id;
          return (
            <button
              key={id}
              type="button"
              disabled={disabled}
              onClick={() => onChange(id)}
              className={`inline-flex items-center justify-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                active
                  ? 'bg-white text-black font-semibold'
                  : 'text-neutral-400 hover:text-white hover:bg-neutral-800/70'
              }`}
            >
              <Icon className="w-3 h-3 shrink-0" />
              {label}
            </button>
          );
        })}
      </div>
      <div className="text-[10px] text-neutral-500 px-0.5 truncate">
        {AGENT_MODE_META[mode].shortHint}
      </div>
    </div>
  );
}
