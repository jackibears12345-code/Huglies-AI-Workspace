import React from 'react';

interface MarkdownPreviewProps {
  content: string;
  title?: string;
}

function renderInline(text: string): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*|_[^_]+_)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIdx) {
      tokens.push(text.slice(lastIdx, match.index));
    }
    const raw = match[0];
    if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push(
        <code
          key={`c-${keyIdx++}`}
          className="px-1.5 py-0.5 text-[13px] font-mono bg-neutral-100 border border-neutral-200 rounded text-black"
        >
          {raw.slice(1, -1)}
        </code>,
      );
    } else if (
      (raw.startsWith('**') && raw.endsWith('**')) ||
      (raw.startsWith('__') && raw.endsWith('__'))
    ) {
      tokens.push(
        <strong key={`b-${keyIdx++}`} className="font-semibold text-black">
          {raw.slice(2, -2)}
        </strong>,
      );
    } else {
      tokens.push(
        <em key={`i-${keyIdx++}`} className="italic text-neutral-800">
          {raw.slice(1, -1)}
        </em>,
      );
    }
    lastIdx = match.index + raw.length;
  }

  if (lastIdx < text.length) {
    tokens.push(text.slice(lastIdx));
  }
  return tokens;
}

export function MarkdownPreview({ content, title }: MarkdownPreviewProps) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      blocks.push(
        <pre
          key={`pre-${blockKey++}`}
          className="p-4 bg-neutral-950 text-neutral-100 rounded-xl text-xs font-mono overflow-x-auto leading-relaxed"
        >
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    if (/^---+$/.test(trimmed) || /^\*\*\*+$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${blockKey++}`} className="border-neutral-200 my-4" />);
      i++;
      continue;
    }

    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const body = headingMatch[2];
      if (level === 1) {
        blocks.push(
          <h1 key={`h-${blockKey++}`} className="text-2xl font-bold tracking-tight text-black font-display pt-2">
            {renderInline(body)}
          </h1>,
        );
      } else if (level === 2) {
        blocks.push(
          <h2 key={`h-${blockKey++}`} className="text-lg font-semibold tracking-tight text-black font-display pt-3">
            {renderInline(body)}
          </h2>,
        );
      } else {
        blocks.push(
          <h3 key={`h-${blockKey++}`} className="text-base font-semibold text-neutral-900 pt-2">
            {renderInline(body)}
          </h3>,
        );
      }
      i++;
      continue;
    }

    if (trimmed.startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        quoteLines.push(lines[i].trim().slice(2));
        i++;
      }
      blocks.push(
        <blockquote
          key={`q-${blockKey++}`}
          className="border-l-2 border-black pl-4 py-1 text-neutral-700 italic space-y-1"
        >
          {quoteLines.map((ql, idx) => (
            <p key={idx}>{renderInline(ql)}</p>
          ))}
        </blockquote>,
      );
      continue;
    }

    if (/^[-*•]\s+/.test(trimmed)) {
      const listItems: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        listItems.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul key={`ul-${blockKey++}`} className="list-disc pl-6 space-y-1.5 text-[15px] text-neutral-800">
          {listItems.map((li, idx) => (
            <li key={idx}>{renderInline(li)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const listItems: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        listItems.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i++;
      }
      blocks.push(
        <ol key={`ol-${blockKey++}`} className="list-decimal pl-6 space-y-1.5 text-[15px] text-neutral-800">
          {listItems.map((li, idx) => (
            <li key={idx}>{renderInline(li)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,4}\s+|[-*•]\s+|\d+\.\s+|>\s|```|---+$)/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push(
      <p key={`p-${blockKey++}`} className="text-[15px] leading-relaxed text-neutral-800">
        {renderInline(paraLines.join(' '))}
      </p>,
    );
  }

  return (
    <div className="space-y-4">
      {title && (
        <div className="pb-4 border-b border-neutral-200">
          <h1 className="text-3xl font-bold tracking-tight text-black font-display">{title}</h1>
        </div>
      )}
      {blocks.length === 0 ? (
        <p className="text-sm text-neutral-400 italic">Nothing written yet.</p>
      ) : (
        blocks
      )}
    </div>
  );
}
