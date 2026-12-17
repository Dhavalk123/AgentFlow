import { Fragment } from 'react';
import type { ReactNode } from 'react';

export interface SafeFormattedTextProps {
  text: string;
  validReferences?: Set<string>;
  onCitationClick?: (reference: string) => void;
  className?: string;
}

const INLINE_TOKEN_RE = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[Source\s+\d+\])/g;

function renderInlineTokens(
  line: string,
  validReferences?: Set<string>,
  onCitationClick?: (reference: string) => void,
  keyPrefix = '',
): ReactNode[] {
  const parts = line.split(INLINE_TOKEN_RE);
  return parts
    .filter((part) => part.length > 0)
    .map((part, idx) => {
      const key = `${keyPrefix}-${idx}`;
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        return (
          <strong key={key} className="font-semibold text-[#1E293B]">
            {part.slice(2, -2)}
          </strong>
        );
      }
      if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
        return (
          <code
            key={key}
            className="rounded bg-[#F0F2F8] border border-[#E2E8F0] px-1 py-0.5 font-mono text-[12px] text-[#334155]"
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      if (part.startsWith('[Source') && part.endsWith(']')) {
        const normalized = part.replace(/\s+/, ' ');
        if (validReferences?.has(normalized)) {
          return (
            <button
              key={key}
              type="button"
              onClick={() => onCitationClick?.(normalized)}
              className="mx-0.5 inline-flex items-center rounded border border-[#C7D2FE] bg-[#EDE9FE] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#5145CD] hover:bg-[#DDD6FE] cursor-pointer align-baseline"
            >
              {normalized}
            </button>
          );
        }
      }
      return <Fragment key={key}>{part}</Fragment>;
    });
}

export function SafeFormattedText({
  text,
  validReferences,
  onCitationClick,
  className,
}: SafeFormattedTextProps) {
  if (!text.trim()) {
    return null;
  }

  const lines = text.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let listItems: Array<{ ordered: boolean; content: string; lineIdx: number }> = [];
  let listOrdered = false;

  const flushList = (keySuffix: string | number) => {
    if (listItems.length === 0) {
      return;
    }
    const items = listItems;
    const isOrdered = listOrdered;
    listItems = [];

    if (isOrdered) {
      blocks.push(
        <ol
          key={`ol-${keySuffix}`}
          className="list-decimal pl-5 space-y-1.5 text-sm text-[#1E293B]"
        >
          {items.map((item) => (
            <li key={`li-${item.lineIdx}`} className="leading-relaxed">
              {renderInlineTokens(item.content, validReferences, onCitationClick, `ol-${item.lineIdx}`)}
            </li>
          ))}
        </ol>,
      );
    } else {
      blocks.push(
        <ul
          key={`ul-${keySuffix}`}
          className="list-disc pl-5 space-y-1.5 text-sm text-[#1E293B]"
        >
          {items.map((item) => (
            <li key={`li-${item.lineIdx}`} className="leading-relaxed">
              {renderInlineTokens(item.content, validReferences, onCitationClick, `ul-${item.lineIdx}`)}
            </li>
          ))}
        </ul>,
      );
    }
  };

  lines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushList(idx);
      return;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      flushList(idx);
      const level = headingMatch[1].length;
      const headingText = headingMatch[2];
      blocks.push(
        <p
          key={`h-${idx}`}
          className={
            level <= 2
              ? 'text-sm font-semibold text-[#1E293B] pt-1'
              : 'text-xs font-semibold uppercase tracking-wider text-[#475569] pt-1'
          }
        >
          {renderInlineTokens(headingText, validReferences, onCitationClick, `h-${idx}`)}
        </p>,
      );
      return;
    }

    const bulletMatch = trimmed.match(/^[-*]\s+(.+)$/);
    if (bulletMatch) {
      if (listItems.length > 0 && listOrdered) {
        flushList(idx);
      }
      listOrdered = false;
      listItems.push({ ordered: false, content: bulletMatch[1], lineIdx: idx });
      return;
    }

    const orderedMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (orderedMatch) {
      if (listItems.length > 0 && !listOrdered) {
        flushList(idx);
      }
      listOrdered = true;
      listItems.push({ ordered: true, content: orderedMatch[1], lineIdx: idx });
      return;
    }

    flushList(idx);
    blocks.push(
      <p key={`p-${idx}`} className="text-sm text-[#1E293B] leading-relaxed break-words">
        {renderInlineTokens(trimmed, validReferences, onCitationClick, `p-${idx}`)}
      </p>,
    );
  });

  flushList('end');

  return <div className={className ? `space-y-2.5 ${className}` : 'space-y-2.5'}>{blocks}</div>;
}
