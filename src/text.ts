// Line breaking and fitting for canvas text.
export interface Font { family: string; weight: number; leading: number }
export interface Fitted { font: Font; size: number; lines: string[]; truncated: boolean }

type Ctx = CanvasRenderingContext2D;

const CJK = /[\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/;
const NO_LINE_START = /^[、。，．！？：；」』）】〉》〕ー々!?,.:;)\]]/;
const segmenter = 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

export const graphemes = (s: string): string[] =>
  segmenter ? Array.from(segmenter.segment(s), (p) => p.segment) : Array.from(s);

export const fontString = (font: Font, size: number) =>
  `${font.weight} ${size}px "${font.family}", -apple-system, "Helvetica Neue", "Noto Sans", sans-serif`;

export const isRtl = (s: string) => /^[^\p{L}]*[\u0590-\u08ff\ufb1d-\ufefc]/u.test(s);

/** Words, plus single characters for scripts that can break anywhere. */
function units(paragraph: string): { text: string; space: boolean }[] {
  const out: { text: string; space: boolean }[] = [];
  paragraph.split(/\s+/).filter(Boolean).forEach((word) => {
    let space = true;
    let run = '';
    const push = (text: string) => { out.push({ text, space }); space = false; };
    for (const g of graphemes(word)) {
      if (!CJK.test(g)) { run += g; continue; }
      if (run) { push(run); run = ''; }
      if (NO_LINE_START.test(g) && !space) out[out.length - 1].text += g;
      else push(g);
    }
    if (run) push(run);
  });
  return out;
}

function wrap(ctx: Ctx, text: string, width: number): { lines: string[]; broke: boolean } {
  const lines: string[] = [];
  let broke = false;
  for (const paragraph of text.split('\n')) {
    if (!paragraph.trim()) continue;
    let line = '';
    for (const unit of units(paragraph)) {
      const joined = line ? line + (unit.space ? ' ' : '') + unit.text : unit.text;
      if (ctx.measureText(joined).width <= width) { line = joined; continue; }
      if (line) lines.push(line);
      line = unit.text;
      if (ctx.measureText(line).width <= width) continue;
      // A single word wider than the line. Only a real word is worth shrinking for.
      const parts = graphemes(line);
      if (parts.length <= 20) broke = true;
      line = '';
      for (const g of parts) {
        if (line && ctx.measureText(line + g).width > width) { lines.push(line); line = g; } else line += g;
      }
    }
    if (line) lines.push(line);
  }
  return { lines, broke };
}

export interface FitOptions { font: Font; max: number; min: number; width: number; height: number; maxLines?: number }

/** Scripts outside Latin, Greek and Cyrillic need more room between lines. */
export const isTall = (s: string) => /[\u0590-\u1cff\u3000-\u9fff\uac00-\ud7af]/.test(s);

/** Largest size that fits. At the minimum size, cut at a word and add an ellipsis. */
export function fit(ctx: Ctx, text: string, o: FitOptions): Fitted {
  if (o.font.leading < 1.15 && isTall(text)) o = { ...o, font: { ...o.font, leading: 1.15 } };
  const lineLimit = (size: number) =>
    Math.max(1, Math.min(o.maxLines ?? Infinity, Math.floor(o.height / (size * o.font.leading))));
  let lines: string[] = [];
  let size = o.max;
  for (; ; size = Math.max(o.min, size - Math.max(1, Math.round(size * 0.03)))) {
    ctx.font = fontString(o.font, size);
    const result = wrap(ctx, text, o.width);
    lines = result.lines;
    if (lines.length <= lineLimit(size) && !result.broke) return { font: o.font, size, lines, truncated: false };
    if (size <= o.min) break;
  }
  const limit = lineLimit(size);
  if (lines.length <= limit) return { font: o.font, size, lines, truncated: false };
  lines = lines.slice(0, limit);
  let last = lines[lines.length - 1];
  const tidy = (s: string) => s.replace(/[\s.,;:!?…-]+$/u, '');
  while (last && ctx.measureText(tidy(last) + '…').width > o.width) {
    const cut = last.lastIndexOf(' ');
    last = cut > 0 ? last.slice(0, cut) : graphemes(last).slice(0, -1).join('');
  }
  lines[lines.length - 1] = tidy(last) + '…';
  return { font: o.font, size, lines, truncated: true };
}
