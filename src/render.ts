// The one place a story is drawn. The preview canvas is the export canvas.
import { fit, fontString, isRtl, isTall, type Fitted, type Font } from './text';
import type { Adjust, Draft, Entry, StyleId, Transform } from './types';

export const W = 1080;
export const H = 1920;
/** Instagram's own controls cover roughly this much at the top and bottom. */
export const SAFE = 260;

const LIGHT = '#f6f5f2';
const DARK = '#141312';
const FLAT = '#232322';

type Ctx = CanvasRenderingContext2D;
export interface Rect { x: number; y: number; w: number; h: number }
/** Letterboxd's official logos, unaltered: one for dark backgrounds, one for light. */
export interface Logos { onDark: HTMLImageElement; onLight: HTMLImageElement }
export interface Assets { background: HTMLImageElement | null; poster: HTMLImageElement | null; logos: Logos | null }
export interface Story { entry: Entry; user: string; director: string; draft: Draft }
export interface Drawn { mini: Rect | null; truncated: boolean }

export const FAMILY: Record<StyleId, string> = {
  index: 'Hanken Grotesk',
  marquee: 'Sofia Sans Extra Condensed',
};
export const DEFAULT_ACCENT: Record<StyleId, string | null> = { index: null, marquee: '#e6ee5a' };

function makeCanvas(w: number, h: number): Ctx {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas.getContext('2d', { willReadFrequently: true })!;
}

// ---------- Artwork ----------

/** Smallest scale at which a rotated image still fills the frame. */
export function coverScale(iw: number, ih: number, angle: number): number {
  const c = Math.abs(Math.cos(angle));
  const s = Math.abs(Math.sin(angle));
  return Math.max((W * c + H * s) / iw, (W * s + H * c) / ih);
}

/** Keep the frame inside the image, so no empty edge can show. */
export function clampTransform(t: Transform, iw: number, ih: number): Transform {
  const zoom = Math.min(6, Math.max(1, t.zoom));
  const scale = coverScale(iw, ih, t.angle) * zoom;
  const cos = Math.cos(t.angle);
  const sin = Math.sin(t.angle);
  const roomU = Math.max(0, (iw * scale - (W * Math.abs(cos) + H * Math.abs(sin))) / 2);
  const roomV = Math.max(0, (ih * scale - (W * Math.abs(sin) + H * Math.abs(cos))) / 2);
  const u = Math.min(roomU, Math.max(-roomU, t.x * cos + t.y * sin));
  const v = Math.min(roomV, Math.max(-roomV, -t.x * sin + t.y * cos));
  return { x: u * cos - v * sin, y: u * sin + v * cos, zoom, angle: t.angle };
}

function drawArtwork(ctx: Ctx, img: HTMLImageElement, t: Transform) {
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  const c = clampTransform(t, iw, ih);
  // A hair over, so rotation never leaves a soft edge pixel.
  const scale = coverScale(iw, ih, c.angle) * c.zoom * 1.002;
  ctx.save();
  ctx.translate(W / 2 + c.x, H / 2 + c.y);
  ctx.rotate(c.angle);
  ctx.scale(scale, scale);
  ctx.drawImage(img, -iw / 2, -ih / 2);
  ctx.restore();
}

function boxPass(src: Uint8ClampedArray, dst: Uint8ClampedArray, w: number, h: number, r: number) {
  // Blurs rows and writes them as columns, so two passes cover both axes.
  const span = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    for (let ch = 0; ch < 3; ch++) {
      const at = (x: number) => src[(y * w + Math.min(w - 1, Math.max(0, x))) * 4 + ch];
      let sum = 0;
      for (let x = -r; x <= r; x++) sum += at(x);
      for (let x = 0; x < w; x++) {
        dst[(x * h + y) * 4 + ch] = sum / span;
        sum += at(x + r + 1) - at(x - r);
      }
    }
  }
}

/** Safari has no canvas blur filter, so do it by hand at reduced size. */
function blurFrame(ctx: Ctx, amount: number) {
  const radius = 4 + amount * 70;
  const factor = Math.max(2, Math.min(8, radius / 5));
  const w = Math.round(W / factor);
  const h = Math.round(H / factor);
  const small = makeCanvas(w, h);
  small.imageSmoothingQuality = 'high';
  small.drawImage(ctx.canvas, 0, 0, w, h);
  const image = small.getImageData(0, 0, w, h);
  const r = Math.max(1, Math.round(radius / factor / 1.7));
  const swap = new Uint8ClampedArray(image.data.length);
  for (let i = 0; i < 3; i++) {
    boxPass(image.data, swap, w, h, r);
    boxPass(swap, image.data, h, w, r);
  }
  small.putImageData(image, 0, 0);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(small.canvas, 0, 0, W, H);
}

let grainTile: HTMLCanvasElement | null = null;
function grain(): HTMLCanvasElement {
  if (grainTile) return grainTile;
  const tile = makeCanvas(256, 256);
  const image = tile.createImageData(256, 256);
  let seed = 7;
  for (let i = 0; i < image.data.length; i += 4) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = seed >>> 24;
    image.data[i + 3] = 255;
  }
  tile.putImageData(image, 0, 0);
  return (grainTile = tile.canvas);
}

function wash(ctx: Ctx, color: string | CanvasPattern, alpha: number, mode: GlobalCompositeOperation = 'source-over') {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalCompositeOperation = mode;
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

function adjustFrame(ctx: Ctx, a: Adjust, tint: string) {
  if (a.blur > 0) blurFrame(ctx, a.blur);
  wash(ctx, '#808080', a.mono, 'saturation');
  wash(ctx, tint, a.tint, 'color');
  wash(ctx, '#000000', a.dim * 0.85);
  if (a.grain > 0) wash(ctx, ctx.createPattern(grain(), 'repeat')!, a.grain * 0.4, 'overlay');
}

// ---------- Legibility ----------

function luminance(r: number, g: number, b: number): number {
  const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
export function hexLuminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return luminance(n >> 16, (n >> 8) & 255, n & 255);
}
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

const probe = makeCanvas(64, 64);
function sample(ctx: Ctx, r: Rect): { low: number; high: number; mean: number } {
  probe.imageSmoothingQuality = 'high';
  probe.drawImage(ctx.canvas, r.x, r.y, r.w, r.h, 0, 0, 64, 64);
  const { data } = probe.getImageData(0, 0, 64, 64);
  const values: number[] = [];
  for (let i = 0; i < data.length; i += 4) values.push(luminance(data[i], data[i + 1], data[i + 2]));
  values.sort((a, b) => a - b);
  return {
    low: values[Math.floor(values.length * 0.08)],
    high: values[Math.floor(values.length * 0.92)],
    mean: values.reduce((a, b) => a + b, 0) / values.length,
  };
}

/** Pick a text colour for what is behind it, dimming the whole frame evenly if neither works. */
function chooseInk(ctx: Ctx, area: Rect, mode: Draft['textColor']): { ink: string; behind: number } {
  const s = sample(ctx, area);
  if (mode !== 'auto') return { ink: mode === 'light' ? LIGHT : DARK, behind: s.mean };
  if (contrast(s.low, hexLuminance(DARK)) >= 4.5) return { ink: DARK, behind: s.mean };
  const target = (hexLuminance(LIGHT) + 0.05) / 4.5 - 0.05;
  if (s.high <= target) return { ink: LIGHT, behind: s.mean };
  const dim = Math.min(0.75, 1 - (target / s.high) ** (1 / 2.2));
  wash(ctx, '#000000', dim);
  return { ink: LIGHT, behind: s.mean * (1 - dim) ** 2.2 };
}

// ---------- Marks ----------

const STAR = Array.from({ length: 10 }, (_, i) => {
  const r = i % 2 ? 0.46 : 1;
  const a = -Math.PI / 2 + (i * Math.PI) / 5;
  return [r * Math.cos(a), r * Math.sin(a)];
});
const STAR_STEP = 1.14;

function drawStars(ctx: Ctx, rating: number, x: number, y: number, size: number) {
  // Star points span 1.809 of the radius vertically; scale so `size` is the true height.
  const r = size / 1.809;
  for (let i = 0; i < Math.ceil(rating); i++) {
    const cx = x + r * 0.951 + i * size * STAR_STEP;
    ctx.save();
    if (rating - i < 1) {
      ctx.beginPath();
      ctx.rect(cx - r, y, r, size + 2);
      ctx.clip();
    }
    ctx.beginPath();
    STAR.forEach(([px, py], n) => ctx[n ? 'lineTo' : 'moveTo'](cx + px * r, y + r + py * r));
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}
const starsWidth = (rating: number, size: number) =>
  rating ? (Math.ceil(rating) - 1) * size * STAR_STEP + size * (rating % 1 ? 0.53 : 1.05) : 0;

function drawHeart(ctx: Ctx, x: number, y: number, size: number) {
  const s = size / 20;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.beginPath();
  ctx.moveTo(11, 19);
  ctx.bezierCurveTo(4, 14, 0.5, 10.5, 0.5, 6.4);
  ctx.bezierCurveTo(0.5, 3, 3, 1, 5.8, 1);
  ctx.bezierCurveTo(8, 1, 10, 2.200, 11, 4.2);
  ctx.bezierCurveTo(12, 2.200, 14, 1, 16.200, 1);
  ctx.bezierCurveTo(19, 1, 21.5, 3, 21.5, 6.4);
  ctx.bezierCurveTo(21.5, 10.5, 18, 14, 11, 19);
  ctx.fill();
  ctx.restore();
}

// The visible part of the logo file, without its built-in margin.
const LOGO = { x: 93, y: 91, w: 1317, h: 140 };
const LOGO_SLATE = '#556677';

function drawLogo(ctx: Ctx, logos: Logos, x: number, y: number, h: number) {
  const w = (h * LOGO.w) / LOGO.h;
  const { mean } = sample(ctx, { x, y, w, h });
  const dark = contrast(mean, 1) >= contrast(mean, hexLuminance(LOGO_SLATE));
  ctx.drawImage(dark ? logos.onDark : logos.onLight, LOGO.x, LOGO.y, LOGO.w, LOGO.h, x, y, w, h);
}

// ---------- Layout ----------

const CAP = 0.7;
const DESCENT = 0.2;
interface Block { h: number; gap: number; draw: (y: number, ink: string, accent: string) => void }

function textBlock(ctx: Ctx, f: Fitted, x: number, width: number, gap: number): Block {
  const lead = f.size * f.font.leading;
  ctx.font = fontString(f.font, f.size);
  const last = ctx.measureText(f.lines[f.lines.length - 1] ?? '');
  const rise = isTall(f.lines[0] ?? '') ? Math.max(f.size * CAP, ctx.measureText(f.lines[0]).actualBoundingBoxAscent) : f.size * CAP;
  return {
    gap,
    h: rise + Math.max(f.size * DESCENT, last.actualBoundingBoxDescent) + (f.lines.length - 1) * lead,
    draw(y, ink) {
      ctx.fillStyle = ink;
      ctx.font = fontString(f.font, f.size);
      const rtl = isRtl(f.lines[0] ?? '');
      ctx.direction = rtl ? 'rtl' : 'ltr';
      ctx.textAlign = rtl ? 'right' : 'left';
      f.lines.forEach((line, i) => {
        // Large letters carry visible side spacing. Remove it so edges line up with the stars.
        const nudge = !rtl && f.size >= 100 ? ctx.measureText(line).actualBoundingBoxLeft : 0;
        ctx.fillText(line, rtl ? x + width : x + nudge, y + rise + i * lead);
      });
    },
  };
}

export function formatDate(iso: string | null, withYear = true): string {
  if (!iso) return '';
  const date = new Date(`${iso}T00:00:00Z`);
  if (isNaN(+date)) return '';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', year: withYear ? 'numeric' : undefined, timeZone: 'UTC',
  }).format(date);
}

/** Every string a story could draw, used to load the right font files first. */
export const storyText = (s: Story) =>
  [s.entry.title, s.entry.year, s.draft.review, s.director, s.user, 'Directed by Rewatched on Letterboxd 0123456789…,', formatDate(s.entry.watched)].join(' ');

function layout(ctx: Ctx, s: Story, logos: Logos | null): { blocks: Block[]; margin: number; truncated: boolean } {
  const { entry, draft } = s;
  const { show } = draft;
  const big = draft.style === 'marquee';
  const margin = big ? 64 : 88;
  const width = W - margin * 2;
  const family = FAMILY[draft.style];
  const body: Font = { family, weight: big ? 500 : 400, leading: big ? 1.08 : 1.34 };
  const title: Font = { family, weight: big ? 700 : 500, leading: big ? 0.86 : 1.12 };

  const review = show.review ? draft.review.trim() : '';
  const rating = show.rating ? entry.rating ?? 0 : 0;
  const liked = show.liked && entry.liked;
  const again = show.rewatch && entry.rewatch;
  const date = show.date ? formatDate(entry.watched) : '';
  const seen = again ? (date ? `Rewatched ${date}` : 'Rewatched') : date;
  const facts = [show.year ? entry.year : '', show.director && s.director ? `${show.year && entry.year ? 'directed' : 'Directed'} by ${s.director}` : '']
    .filter(Boolean).join(', ');
  const user = show.username ? (show.logo ? s.user : `${s.user} on Letterboxd`) : '';

  const small = (text: string, gap: number, size = big ? 48 : 38) =>
    textBlock(ctx, fit(ctx, text, { font: body, max: size, min: size - 6, width, height: 200, maxLines: 2 }), margin, width, gap);
  const heading = fit(ctx, entry.title, big
    ? { font: title, max: 340, min: 104, width, height: review ? 560 : 880, maxLines: 5 }
    : { font: title, max: 84, min: 52, width, height: 400, maxLines: 4 });
  const words = review
    ? fit(ctx, review, { font: body, max: big ? 76 : 48, min: big ? 48 : 36, width, height: big ? 420 : 460 })
    : null;

  const markSize = big ? 60 : 42;
  const marks = (gap: number, trailing: string): Block => ({
    gap,
    h: markSize,
    draw(y, ink, accent) {
      ctx.fillStyle = accent;
      drawStars(ctx, rating, margin, y, markSize);
      if (liked) drawHeart(ctx, margin + (rating ? starsWidth(rating, markSize) + markSize * 0.5 : 0), y, markSize);
      if (!trailing) return;
      ctx.fillStyle = ink;
      ctx.font = fontString(body, 52);
      ctx.direction = 'ltr';
      ctx.textAlign = 'right';
      ctx.fillText(trailing, W - margin, y + markSize / 2 + 52 * CAP / 2);
    },
  });

  const blocks: Block[] = [];
  const hasMarks = rating > 0 || liked;
  if (big) {
    blocks.push(textBlock(ctx, heading, margin, width, 48));
    if (words) blocks.push(textBlock(ctx, words, margin, width, 44));
    if (hasMarks) blocks.push(marks(32, seen));
    else if (seen) blocks.push(small(seen, 18, 52));
    if (facts) blocks.push(small(facts, 18));
  } else {
    if (hasMarks) blocks.push(marks(44, ''));
    blocks.push(textBlock(ctx, heading, margin, width, facts ? 24 : 44));
    if (facts) blocks.push(small(facts, 44));
    if (words) blocks.push(textBlock(ctx, words, margin, width, 44));
    if (seen) blocks.push(small(seen, 22));
  }
  if (user) blocks.push(small(user, 0));
  if (show.logo && logos) {
    blocks[blocks.length - 1].gap = big ? 40 : 44;
    const h = big ? 60 : 50;
    blocks.push({ gap: 0, h, draw: (y) => drawLogo(ctx, logos, margin, y, h) });
  }
  return { blocks, margin, truncated: heading.truncated || !!words?.truncated };
}

export function drawStory(ctx: Ctx, s: Story, assets: Assets): Drawn {
  const { draft } = s;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = FLAT;
  ctx.fillRect(0, 0, W, H);
  if (assets.background) {
    drawArtwork(ctx, assets.background, draft.transform);
    adjustFrame(ctx, draft.adjust, draft.accent ?? DEFAULT_ACCENT.marquee!);
  }

  const { blocks, margin, truncated } = layout(ctx, s, assets.logos);
  const total = blocks.reduce((sum, b, i) => sum + b.h + (i < blocks.length - 1 ? b.gap : 0), 0);
  let y = H - SAFE - total;
  const top = y;
  const { ink, behind } = chooseInk(ctx, { x: margin, y: top, w: W - margin * 2, h: total }, draft.textColor);

  let accent = draft.accent ?? DEFAULT_ACCENT[draft.style] ?? ink;
  if (!draft.accent && contrast(hexLuminance(accent), behind) < 3) accent = ink;

  for (const block of blocks) {
    block.draw(y, ink, accent);
    y += block.h + block.gap;
  }

  let mini: Rect | null = null;
  if (draft.mini && assets.poster) {
    let w = draft.style === 'marquee' ? 220 : 180;
    // Until someone moves it, the poster shrinks to fit above the text.
    if (!draft.miniAt) w = Math.min(w, Math.floor((top - 48 - SAFE) / 1.5));
    const h = w * 1.5;
    const at = draft.miniAt ?? { x: margin, y: top - h - 48 };
    if (w >= 90) {
      mini = {
        x: Math.min(W - 48 - w, Math.max(48, at.x)),
        y: Math.min(H - SAFE - h, Math.max(SAFE, at.y)),
        w, h,
      };
      const p = assets.poster;
      const k = Math.max(w / p.naturalWidth, h / p.naturalHeight);
      const sw = w / k;
      const sh = h / k;
      ctx.drawImage(p, (p.naturalWidth - sw) / 2, (p.naturalHeight - sh) / 2, sw, sh, mini.x, mini.y, w, h);
    }
  }
  ctx.restore();
  return { mini, truncated };
}

/** Distinct colours from the artwork, strongest first. */
export function swatches(img: HTMLImageElement, count = 5): string[] {
  const c = makeCanvas(48, 48);
  c.drawImage(img, 0, 0, 48, 48);
  const { data } = c.getImageData(0, 0, 48, 48);
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    const bin = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    bin.n++; bin.r += r; bin.g += g; bin.b += b;
    bins.set(key, bin);
  }
  const ranked = [...bins.values()]
    .map(({ n, r, g, b }) => {
      const rgb = [r / n, g / n, b / n].map(Math.round);
      const chroma = (Math.max(...rgb) - Math.min(...rgb)) / 255;
      return { rgb, score: Math.sqrt(n) * (0.15 + chroma) * (Math.max(...rgb) > 70 ? 1 : 0.2) };
    })
    .sort((a, b) => b.score - a.score);
  const picked: number[][] = [];
  for (const { rgb } of ranked) {
    if (picked.every((p) => Math.hypot(p[0] - rgb[0], p[1] - rgb[1], p[2] - rgb[2]) > 60)) picked.push(rgb);
    if (picked.length === count) break;
  }
  return picked.map((rgb) => '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join(''));
}
