import { marked } from 'marked';
import katex from 'katex';
import 'katex/dist/katex.min.css';

export interface InlineRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  strike?: boolean;
}

/**
 * Lightweight inline Markdown parser for SVG <tspan> node cards.
 * Supports **bold**, *italic*, `code`, ~~strike~~, and leading [x]/[ ] checkboxes.
 */
export function parseCardInlineRuns(rawLine: string): InlineRun[] {
  let line = rawLine;
  if (/^\s*-\s*\[[xX]\]\s+/.test(line)) {
    line = line.replace(/^\s*-\s*\[[xX]\]\s+/, '☑ ');
  } else if (/^\s*-\s*\[\s\]\s+/.test(line)) {
    line = line.replace(/^\s*-\s*\[\s\]\s+/, '☐ ');
  }

  const runs: InlineRun[] = [];
  const regex = /(\*\*[^*]+\*\*|~~[^~]+~~|`[^`]+`|\*[^*\s][^*]*\*)/g;
  let lastIdx = 0;
  let m: RegExpExecArray | null;

  while ((m = regex.exec(line)) !== null) {
    if (m.index > lastIdx) {
      runs.push({ text: line.slice(lastIdx, m.index) });
    }
    const token = m[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      runs.push({ text: token.slice(2, -2), bold: true });
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      runs.push({ text: token.slice(2, -2), strike: true });
    } else if (token.startsWith('`') && token.endsWith('`')) {
      runs.push({ text: token.slice(1, -1), code: true });
    } else if (token.startsWith('*') && token.endsWith('*')) {
      runs.push({ text: token.slice(1, -1), italic: true });
    } else {
      runs.push({ text: token });
    }
    lastIdx = regex.lastIndex;
  }

  if (lastIdx < line.length) {
    runs.push({ text: line.slice(lastIdx) });
  }
  return runs.length > 0 ? runs : [{ text: line }];
}

/**
 * Render GitHub-Flavored Markdown + offline KaTeX math ($...$ and $$...$$)
 * with strict DOM sanitization for isolated MCP App iframes.
 */
export function renderMarkdownWithMath(rawMd: string): string {
  if (!rawMd.trim()) return '';

  const placeholders: string[] = [];
  const stash = (html: string): string => {
    const idx = placeholders.length;
    placeholders.push(html);
    return `PGTOKEN${idx}ENDTOKEN`;
  };

  // 1. Protect fenced code blocks and inline code from math scanning
  let text = rawMd.replace(/```[\s\S]*?```/g, (block) => stash(block));
  text = text.replace(/`[^`\n]+`/g, (code) => stash(code));

  // 2. Render display math $$...$$
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_full, expr: string) => {
    try {
      return stash(
        `<div class="pg-math-block">${katex.renderToString(expr.trim(), {
          displayMode: true,
          throwOnError: false,
          strict: false,
        })}</div>`,
      );
    } catch {
      return stash(`<code>${expr}</code>`);
    }
  });

  // 3. Render inline math $...$ (avoid matching prices like $100)
  text = text.replace(
    /(^|[^\\$])\$([^\s$](?:[^$\n]*?[^\s$])?)\$(?!\d)/g,
    (_full, prefix: string, expr: string) => {
      try {
        const rendered = katex.renderToString(expr.trim(), {
          displayMode: false,
          throwOnError: false,
          strict: false,
        });
        return `${prefix}${stash(rendered)}`;
      } catch {
        return `${prefix}<code>${expr}</code>`;
      }
    },
  );

  // Restore code blocks so marked parses them properly, while keeping math tokens stashed
  const mathTokens = new Map<string, string>();
  text = text.replace(/PGTOKEN(\d+)ENDTOKEN/g, (tok, idxStr: string) => {
    const val = placeholders[Number(idxStr)];
    if (val.startsWith('`')) return val;
    mathTokens.set(tok, val);
    return tok;
  });

  let html = marked.parse(text, { gfm: true, breaks: true, async: false }) as string;

  // Restore rendered KaTeX HTML
  for (const [tok, val] of mathTokens.entries()) {
    html = html.replaceAll(tok, val);
  }

  // Strict DOM sanitization & safe link/checkbox wiring
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const root = doc.body.firstElementChild as HTMLElement | null;
  if (!root) return '';

  const forbiddenTags = new Set(['SCRIPT', 'IFRAME', 'OBJECT', 'EMBED', 'FORM', 'STYLE', 'LINK', 'META']);
  let taskIdx = 0;

  const sanitizeNode = (el: Element): void => {
    for (const child of [...el.children]) {
      if (forbiddenTags.has(child.tagName.toUpperCase())) {
        child.remove();
        continue;
      }
      for (const attr of [...child.attributes]) {
        const name = attr.name.toLowerCase();
        const val = attr.value.trim().toLowerCase();
        if (name.startsWith('on') || val.startsWith('javascript:')) {
          child.removeAttribute(attr.name);
        }
      }
      if (child.tagName === 'A') {
        const href = child.getAttribute('href') || '';
        if (/^https?:\/\//i.test(href)) {
          child.setAttribute('data-ext-href', href);
          child.setAttribute('href', '#');
          child.setAttribute('rel', 'noopener noreferrer');
        } else {
          child.removeAttribute('href');
        }
      } else if (child.tagName === 'INPUT' && child.getAttribute('type') === 'checkbox') {
        child.removeAttribute('disabled');
        child.setAttribute('data-task-idx', String(taskIdx++));
        child.classList.add('pg-md-checkbox');
      }
      sanitizeNode(child);
    }
  };

  sanitizeNode(root);
  return root.innerHTML;
}

/**
 * Toggle the N-th Markdown task checkbox (- [ ] <-> - [x]) in raw Markdown text.
 */
export function toggleMarkdownTaskCheckbox(rawMd: string, targetIdx: number): string {
  let seen = 0;
  return rawMd.replace(/^(\s*[-*+]\s+\[)([ xX])(\])/gm, (full, pre: string, mark: string, post: string) => {
    const isTarget = seen === targetIdx;
    seen++;
    if (!isTarget) return full;
    return `${pre}${mark.trim() ? ' ' : 'x'}${post}`;
  });
}
