import React from 'react';
import { MathRenderer } from './BankSoal/MathRenderer';

interface FormattedQuestionTextProps {
  text?: string;
  className?: string;
}

const LIST_PREFIX_REGEX = /^(\s*)(\(\w+\)|\d+\)|\w+\)|\d+\.|\w+\.|\([ivxIVX]+\)|[ivxIVX]+\.|[•▪◆⁃✓★])\s+(.*)$/;

/**
 * Normalizes markdown formatting without altering content inside $...$ / $$...$$ math blocks
 * or <span class="aksara-lampung">...</span> spans (which are strictly case/glyph sensitive).
 */
export function normalizeFormattedString(text: string): string {
  if (!text) return '';

  // Protect math blocks and aksara-lampung spans from markdown asterisk/underscore replacement
  const protectedTokens: string[] = [];
  const placeholder = (idx: number) => `\uE000TOKEN_${idx}\uE001`;

  let out = text.replace(
    /(\$\$[\s\S]*?\$\$|\$[^$\n]+?\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|<span[^>]*class=["'][^"']*aksara-lampung[^"']*["'][^>]*>[\s\S]*?<\/span>|<table[\s\S]*?<\/table>)/gi,
    (match) => {
      const idx = protectedTokens.length;
      protectedTokens.push(match);
      return placeholder(idx);
    }
  );

  // 1. Normalize multi-asterisks -> <strong>$1</strong>
  out = out.replace(/\*{2,}\s*([\s\S]*?)\s*\*{2,}/g, '<strong>$1</strong>');
  out = out.replace(/\*{2,}/g, '');

  // 2. Single asterisks for italic
  out = out.replace(/(^|[^*])\*([^*\s][^*]*?)\*([^*]|$)/g, '$1<em>$2</em>$3');

  // 3. Double underscores -> <u>...</u>
  out = out.replace(/_{2,}\s*([\s\S]*?)\s*_{2,}/g, '<u>$1</u>');

  // 4. Single underscore -> <em>...</em> (only outside words)
  out = out.replace(/(^|\s)_([^_]+)_(\s|$)/g, '$1<em>$2</em>$3');

  // 5. Strikethrough ~~...~~
  out = out.replace(/~~(.*?)~~/g, '<del>$1</del>');

  // 6. Highlight ==...==
  out = out.replace(/==(.*?)==/g, '<mark>$1</mark>');

  // Restore protected tokens verbatim
  out = out.replace(/\uE000TOKEN_(\d+)\uE001/g, (_, idxStr) => protectedTokens[Number(idxStr)] || '');
  return out;
}

/**
 * Safely renders a text segment containing inline LaTeX ($...$, \(...\)) or display LaTeX ($$...$$, \[...\])
 * into React nodes using KaTeX.
 */
function renderTextWithMath(plainOrMath: string, keyPrefix: string): React.ReactNode[] {
  if (!plainOrMath) return [];
  const mathRegex = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\$[^$\n]+?\$|\\\([\s\S]+?\\\))/g;
  const parts: React.ReactNode[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = mathRegex.exec(plainOrMath)) !== null) {
    if (match.index > lastIdx) {
      parts.push(
        <React.Fragment key={`${keyPrefix}-pt-${idx++}`}>
          {plainOrMath.slice(lastIdx, match.index)}
        </React.Fragment>
      );
    }

    const token = match[0];
    let isBlock = false;
    let latex = token;
    if (token.startsWith('$$') && token.endsWith('$$')) {
      isBlock = true;
      latex = token.slice(2, -2);
    } else if (token.startsWith('\\[') && token.endsWith('\\]')) {
      isBlock = true;
      latex = token.slice(2, -2);
    } else if (token.startsWith('$') && token.endsWith('$')) {
      latex = token.slice(1, -1);
    } else if (token.startsWith('\\(') && token.endsWith('\\)')) {
      latex = token.slice(2, -2);
    }

    parts.push(
      <MathRenderer key={`${keyPrefix}-math-${idx++}`} latex={latex} displayMode={isBlock} />
    );
    lastIdx = mathRegex.lastIndex;
  }

  if (lastIdx < plainOrMath.length) {
    parts.push(
      <React.Fragment key={`${keyPrefix}-pt-${idx++}`}>
        {plainOrMath.slice(lastIdx)}
      </React.Fragment>
    );
  }

  return parts;
}

/**
 * Parses inline formatting + KaTeX math + Aksara Lampung spans into genuine React DOM elements.
 */
export const renderInlineFormattedText = (rawText: string, keyPrefix: string = 'inline'): React.ReactNode[] => {
  if (!rawText) return [];

  const preProcessed = normalizeFormattedString(rawText);

  const tokenRegex =
    /(?:<(b|strong)(?:\s+[^>]*)?>([\s\S]*?)<\/\1>|<(i|em)(?:\s+[^>]*)?>([\s\S]*?)<\/\3>|<u(?:\s+[^>]*)?>([\s\S]*?)<\/u>|<(s|del)(?:\s+[^>]*)?>([\s\S]*?)<\/\6>|<sub(?:\s+[^>]*)?>([\s\S]*?)<\/sub>|<sup(?:\s+[^>]*)?>([\s\S]*?)<\/sup>|<mark(?:\s+[^>]*)?>([\s\S]*?)<\/mark>|<span\s+[^>]*class=["'][^"']*aksara-lampung[^"']*["'][^>]*>([\s\S]*?)<\/span>|<span\s+[^>]*font-weight:\s*(?:bold|[7-9]00)[^>]*>([\s\S]*?)<\/span>|<span\s+[^>]*font-style:\s*italic[^>]*>([\s\S]*?)<\/span>|<span\s+[^>]*text-decoration:\s*underline[^>]*>([\s\S]*?)<\/span>|<br\s*\/?>)/gi;

  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let counter = 0;

  while ((match = tokenRegex.exec(preProcessed)) !== null) {
    const matchStart = match.index;
    const matchEnd = tokenRegex.lastIndex;

    if (matchStart > lastIndex) {
      nodes.push(
        ...renderTextWithMath(preProcessed.slice(lastIndex, matchStart), `${keyPrefix}-m-${counter++}`)
      );
    }

    const matchedStr = match[0];

    if (/^<br\s*\/?>$/i.test(matchedStr)) {
      nodes.push(<br key={`${keyPrefix}-br-${counter++}`} />);
    } else if (match[2] !== undefined) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${counter++}`} className="font-bold text-inherit">
          {renderInlineFormattedText(match[2], `${keyPrefix}-b-sub-${counter}`)}
        </strong>
      );
    } else if (match[4] !== undefined) {
      nodes.push(
        <em key={`${keyPrefix}-i-${counter++}`} className="italic text-inherit">
          {renderInlineFormattedText(match[4], `${keyPrefix}-i-sub-${counter}`)}
        </em>
      );
    } else if (match[5] !== undefined) {
      nodes.push(
        <span key={`${keyPrefix}-u-${counter++}`} className="underline underline-offset-3 decoration-1">
          {renderInlineFormattedText(match[5], `${keyPrefix}-u-sub-${counter}`)}
        </span>
      );
    } else if (match[7] !== undefined) {
      nodes.push(
        <del key={`${keyPrefix}-del-${counter++}`} className="line-through opacity-75">
          {renderInlineFormattedText(match[7], `${keyPrefix}-del-sub-${counter}`)}
        </del>
      );
    } else if (match[8] !== undefined) {
      nodes.push(
        <sub key={`${keyPrefix}-sub-${counter++}`} className="text-[0.78em] font-mono leading-none align-baseline relative -bottom-0.5">
          {match[8]}
        </sub>
      );
    } else if (match[9] !== undefined) {
      nodes.push(
        <sup key={`${keyPrefix}-sup-${counter++}`} className="text-[0.78em] font-mono leading-none align-baseline relative -top-1">
          {match[9]}
        </sup>
      );
    } else if (match[10] !== undefined) {
      nodes.push(
        <mark key={`${keyPrefix}-mark-${counter++}`} className="bg-amber-200/80 text-amber-950 px-1 rounded-sm font-semibold">
          {renderInlineFormattedText(match[10], `${keyPrefix}-mark-sub-${counter}`)}
        </mark>
      );
    } else if (match[11] !== undefined) {
      // <span class="aksara-lampung"> -> strict preservation of glyph & font hint
      const fontMatch = matchedStr.match(/data-font=["']([^"']+)["']/i);
      const customFont = fontMatch?.[1];
      nodes.push(
        <span
          key={`${keyPrefix}-lampung-${counter++}`}
          className="aksara-lampung px-0.5"
          style={
            customFont
              ? { fontFamily: `'${customFont}', 'Aksara Lampung', 'Kaganga', 'Noto Sans Rejang', serif` }
              : undefined
          }
          title="Aksara Lampung"
        >
          {match[11]}
        </span>
      );
    } else if (match[12] !== undefined) {
      nodes.push(
        <strong key={`${keyPrefix}-sp-b-${counter++}`} className="font-bold text-inherit">
          {renderInlineFormattedText(match[12], `${keyPrefix}-sp-b-sub-${counter}`)}
        </strong>
      );
    } else if (match[13] !== undefined) {
      nodes.push(
        <em key={`${keyPrefix}-sp-i-${counter++}`} className="italic text-inherit">
          {renderInlineFormattedText(match[13], `${keyPrefix}-sp-i-sub-${counter}`)}
        </em>
      );
    } else if (match[14] !== undefined) {
      nodes.push(
        <span key={`${keyPrefix}-sp-u-${counter++}`} className="underline underline-offset-3 decoration-1">
          {renderInlineFormattedText(match[14], `${keyPrefix}-sp-u-sub-${counter}`)}
        </span>
      );
    }

    lastIndex = matchEnd;
  }

  if (lastIndex < preProcessed.length) {
    nodes.push(
      ...renderTextWithMath(preProcessed.slice(lastIndex), `${keyPrefix}-m-end-${counter++}`)
    );
  }

  return nodes;
};

/**
 * Safely parses an HTML <table>...</table> string using DOMParser into clean React table elements.
 */
function renderSafeHtmlTable(tableHtml: string, keyPrefix: string): React.ReactNode {
  if (typeof DOMParser === 'undefined') {
    return <pre key={keyPrefix} className="text-xs whitespace-pre-wrap">{tableHtml}</pre>;
  }
  try {
    const doc = new DOMParser().parseFromString(tableHtml, 'text/html');
    const tableEl = doc.querySelector('table');
    if (!tableEl) return null;
    const rows = Array.from(tableEl.querySelectorAll('tr'));
    return (
      <div key={keyPrefix} className="my-2 max-w-full overflow-x-auto">
        <table className="w-full border-collapse border border-slate-400 text-[11px] bg-white">
          <tbody>
            {rows.map((tr, rIdx) => {
              const cells = Array.from(tr.children).filter(
                (c) => c.tagName === 'TD' || c.tagName === 'TH'
              );
              return (
                <tr key={`${keyPrefix}-r-${rIdx}`} className={rIdx === 0 ? 'bg-slate-100 font-bold' : ''}>
                  {cells.map((cell, cIdx) => {
                    const Tag = cell.tagName === 'TH' || rIdx === 0 ? 'th' : 'td';
                    const colSpan = Number(cell.getAttribute('colspan')) || undefined;
                    const rowSpan = Number(cell.getAttribute('rowspan')) || undefined;
                    const cellHtml = cell.innerHTML || cell.textContent || '';
                    return (
                      <Tag
                        key={`${keyPrefix}-c-${rIdx}-${cIdx}`}
                        colSpan={colSpan}
                        rowSpan={rowSpan}
                        className="border border-slate-400 px-2 py-1.5 text-left align-top break-words [overflow-wrap:anywhere]"
                      >
                        {renderInlineFormattedText(cellHtml, `${keyPrefix}-cell-${rIdx}-${cIdx}`)}
                      </Tag>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  } catch {
    return null;
  }
}

/**
 * Universal Formatted Question Renderer
 * Renders bold, italic, underline, superscript, subscript, KaTeX math, Aksara Lampung,
 * HTML tables, and sequential numbered lists cleanly.
 */
export const FormattedQuestionText: React.FC<FormattedQuestionTextProps> = ({
  text = '',
  className = '',
}) => {
  if (!text) return null;

  // Split out inline <table>...</table> blocks so they render as real structured React tables
  const blockSegments = text.split(/(<table[\s\S]*?<\/table>)/gi).filter((s) => s !== '');

  return (
    <div className={`space-y-1.5 leading-relaxed min-w-0 max-w-full break-words [overflow-wrap:anywhere] ${className}`}>
      {blockSegments.map((seg, segIdx) => {
        if (/^<table[\s\S]*<\/table>$/i.test(seg.trim())) {
          return renderSafeHtmlTable(seg, `tbl-${segIdx}`);
        }

        const normalized = seg
          .replace(/<p(?:\s+[^>]*)?>([\s\S]*?)<\/p>/gi, '$1\n')
          .replace(/<div(?:\s+[^>]*)?><br\s*\/?><\/div>/gi, '\n')
          .replace(/<div(?:\s+[^>]*)?>([\s\S]*?)<\/div>/gi, '$1\n');

        const lines = normalized.split('\n');
        return (
          <React.Fragment key={`seg-${segIdx}`}>
            {lines.map((line, lineIdx) => {
              const trimmed = line.trim();
              if (!trimmed) {
                return <div key={`empty-${segIdx}-${lineIdx}`} className="h-1.5" />;
              }

              const listMatch = line.match(LIST_PREFIX_REGEX);
              if (listMatch) {
                const [, indent, prefix, content] = listMatch;
                const indentLevel = Math.min(4, Math.floor(indent.length / 2));
                const paddingClass = indentLevel === 1 ? 'pl-4' : indentLevel >= 2 ? 'pl-8' : '';

                return (
                  <div
                    key={`line-${segIdx}-${lineIdx}`}
                    className={`flex items-start gap-2 text-inherit min-w-0 ${paddingClass}`}
                  >
                    <span className="font-bold text-indigo-700 select-none shrink-0 min-w-[20px] text-right font-mono">
                      {prefix}
                    </span>
                    <span className="flex-1 min-w-0 text-inherit break-words [overflow-wrap:anywhere]">
                      {renderInlineFormattedText(content, `l-${segIdx}-${lineIdx}`)}
                    </span>
                  </div>
                );
              }

              return (
                <p key={`line-${segIdx}-${lineIdx}`} className="text-inherit break-words [overflow-wrap:anywhere]">
                  {renderInlineFormattedText(line, `l-${segIdx}-${lineIdx}`)}
                </p>
              );
            })}
          </React.Fragment>
        );
      })}
    </div>
  );
};
