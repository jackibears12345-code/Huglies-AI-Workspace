import { useEffect, useRef } from 'react';

interface HighlightCodeLineProps {
  line: string;
  language: string;
}

function HighlightCodeLine({ line, language }: HighlightCodeLineProps) {
  const trimmed = line.trim();
  if (!line) {
    return <span>&nbsp;</span>;
  }

  if (
    trimmed.startsWith('/*') ||
    trimmed.startsWith('*') ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('<!--')
  ) {
    return <span className="text-neutral-500 italic">{line}</span>;
  }

  if (language === 'css') {
    if (trimmed.endsWith('{') || trimmed.startsWith('.') || trimmed.startsWith('#') || trimmed.startsWith('@')) {
      return <span className="text-white font-semibold">{line}</span>;
    }
    if (trimmed === '}' || trimmed.startsWith('}')) {
      return <span className="text-neutral-400">{line}</span>;
    }
    const colonIdx = line.indexOf(':');
    if (colonIdx > 0) {
      const prop = line.slice(0, colonIdx);
      const val = line.slice(colonIdx);
      return (
        <>
          <span className="text-neutral-200">{prop}</span>
          <span className="text-neutral-400">{val}</span>
        </>
      );
    }
  }

  if (language === 'html') {
    const parts = line.split(/(<\/?[a-zA-Z0-9-]+|\s[a-zA-Z0-9-]+=|"(?:[^"\\]|\\.)*"|\/?>)/g);
    return (
      <>
        {parts.map((part, i) => {
          if (!part) return null;
          if (part.startsWith('<') || part === '>' || part === '/>') {
            return (
              <span key={i} className="text-white font-semibold">
                {part}
              </span>
            );
          }
          if (part.startsWith('"') && part.endsWith('"')) {
            return (
              <span key={i} className="text-neutral-400">
                {part}
              </span>
            );
          }
          if (part.endsWith('=')) {
            return (
              <span key={i} className="text-neutral-300">
                {part}
              </span>
            );
          }
          return (
            <span key={i} className="text-neutral-200">
              {part}
            </span>
          );
        })}
      </>
    );
  }

  const tokens = line.split(
    /(\b(?:const|let|var|async|await|function|return|if|else|for|of|in|try|catch|import|export|from|true|false|null|new|class)\b|'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`)/g,
  );
  return (
    <>
      {tokens.map((tok, i) => {
        if (!tok) return null;
        if (
          /^(const|let|var|async|await|function|return|if|else|for|of|in|try|catch|import|export|from|true|false|null|new|class)$/.test(
            tok,
          )
        ) {
          return (
            <span key={i} className="text-white font-semibold">
              {tok}
            </span>
          );
        }
        if (
          (tok.startsWith("'") && tok.endsWith("'")) ||
          (tok.startsWith('"') && tok.endsWith('"')) ||
          (tok.startsWith('`') && tok.endsWith('`'))
        ) {
          return (
            <span key={i} className="text-neutral-400">
              {tok}
            </span>
          );
        }
        return (
          <span key={i} className="text-neutral-200">
            {tok}
          </span>
        );
      })}
    </>
  );
}

interface StreamingCodeViewerProps {
  code: string;
  language: string;
  streaming?: boolean;
  fileName?: string;
}

export function StreamingCodeViewer({
  code,
  language,
  streaming = false,
  fileName,
}: StreamingCodeViewerProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lines = code ? code.split('\n') : [''];

  useEffect(() => {
    if (!streaming || !scrollRef.current) return;
    const raf = requestAnimationFrame(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [code, streaming]);

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-black text-neutral-100">
      <div ref={scrollRef} className="flex-1 overflow-auto p-4 font-mono text-xs leading-6">
        <div className="min-w-max">
          {lines.map((line, idx) => {
            const isLast = streaming && idx === lines.length - 1;
            return (
              <div
                key={idx}
                className={`flex items-start px-1 rounded ${
                  isLast ? 'bg-neutral-900/90' : 'hover:bg-neutral-950'
                }`}
              >
                <span className="w-10 pr-4 text-right select-none text-neutral-600 tabular-nums shrink-0">
                  {idx + 1}
                </span>
                <span className="whitespace-pre">
                  <HighlightCodeLine line={line} language={language} />
                  {isLast && (
                    <span className="inline-block w-1.5 h-3.5 bg-white align-middle ml-0.5 animate-pulse" />
                  )}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="h-7 px-3.5 bg-[#0A0A0A] border-t border-neutral-800 flex items-center justify-between text-[11px] font-mono text-neutral-400 shrink-0">
        <span>{streaming ? `file changes · writing ${fileName || ''}` : 'file changes.'}</span>
        <span className="tabular-nums">{lines.length} lines</span>
      </div>
    </div>
  );
}
