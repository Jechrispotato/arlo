import { blobToImage, importPhoto, loadImage } from './photo';
import { clampTransform, coverScale, drawStory, FAMILY, H, SAFE, storyText, swatches, W, type Assets, type Drawn, type Story } from './render';
import { deletePhoto, getDraft, getPhoto, putDraft, putPhoto, recall, remember } from './store';
import type { Adjust, Art, Draft, Entry, Field, SourceKind, StyleId } from './types';
import { h, icon } from './ui';

const TMDB = 'https://image.tmdb.org/t/p';
const FIELDS: [Field, string][] = [
  ['rating', 'Rating'], ['review', 'Review'], ['date', 'Date'], ['year', 'Year'],
  ['director', 'Director'], ['rewatch', 'Rewatch'], ['liked', 'Liked'], ['username', 'Username'], ['logo', 'Letterboxd logo'],
];
const NO_ADJUST: Adjust = { dim: 0, blur: 0, grain: 0, mono: 0, tint: 0 };
const CENTRED = { x: 0, y: 0, zoom: 1, angle: 0 };

function newDraft(entry: Entry): Draft {
  const last = recall<{ style: StyleId; show: Draft['show']; mini: boolean }>('last');
  return {
    style: last?.style ?? 'index',
    source: 'backdrop', path: null,
    transform: { ...CENTRED }, adjust: { ...NO_ADJUST },
    textColor: 'auto', accent: null,
    show: last?.show ?? { rating: true, review: true, date: true, year: true, director: false, rewatch: true, liked: false, username: false, logo: false },
    review: entry.review,
    mini: last?.mini ?? true, miniAt: null,
  };
}

export async function openEditor(root: HTMLElement, user: string, entry: Entry, signal: AbortSignal) {
  const key = `${user}:${entry.id}`;
  const draft = (await getDraft(key).catch(() => undefined)) ?? newDraft(entry);
  let photo = await getPhoto(key).then((b) => b && blobToImage(b)).catch(() => undefined);
  if (signal.aborted) return;
  if (draft.source === 'photo' && !photo) draft.source = 'backdrop';

  let art: Art | null = null;
  const assets: Assets = { background: null, poster: null, logos: null };
  const story: Story = { entry, user, director: '', draft };
  let drawn: Drawn = { mini: null, truncated: false };
  let colors: string[] = [];

  // ---------- Elements ----------
  const canvas = h('canvas', { width: W, height: H, role: 'img', 'aria-label': `Story for ${entry.title}` });
  const ctx = canvas.getContext('2d')!;
  const guide = h('div', { className: 'guide', hidden: true, 'aria-hidden': 'true' });
  guide.style.setProperty('--safe', `${(SAFE / H) * 100}%`);
  const frame = h('div', { className: 'frame' }, canvas, guide);
  const stage = h('div', { className: 'stage' }, frame);
  const status = h('p', { className: 'status', 'aria-live': 'polite' });
  const panel = h('div', { className: 'panel', hidden: true });
  const save = h('button', { className: 'primary', type: 'button', onclick: onSave }, 'Save image');
  const picker = h('input', { type: 'file', accept: 'image/*,.heic,.heif', hidden: true, 'aria-label': 'Add photo', onchange: () => {
    const file = picker.files?.[0];
    picker.value = '';
    if (file) void usePhoto(file);
  } });

  type PanelName = 'artwork' | 'adjust' | 'text' | 'style';
  const tools: [PanelName, string, Parameters<typeof icon>[0]][] = [
    ['artwork', 'Artwork', 'image'], ['adjust', 'Adjust', 'adjust'], ['text', 'Text', 'text'], ['style', 'Style', 'style'],
  ];
  let openPanel: PanelName | null = null;
  const toolButtons = tools.map(([name, label, glyph]) =>
    h('button', { type: 'button', className: 'tool', 'aria-expanded': 'false', onclick: () => showPanel(openPanel === name ? null : name) }, icon(glyph), label));

  root.replaceChildren(h('section', { className: 'editor' },
    h('header', { className: 'bar' },
      h('button', { type: 'button', className: 'iconbtn', 'aria-label': 'Back to films', onclick: () => { location.hash = `#/${user}`; } }, icon('back')),
      h('h1', {}, entry.title)),
    stage, status, panel,
    h('nav', { className: 'tools', 'aria-label': 'Edit story' }, ...toolButtons),
    h('footer', {}, save), picker));

  const say = (message = '') => { status.textContent = message; };

  const resize = new ResizeObserver(() => {
    const k = Math.min(stage.clientWidth / W, stage.clientHeight / H);
    frame.style.width = `${W * k}px`;
    frame.style.height = `${H * k}px`;
  });
  resize.observe(stage);

  // ---------- Drawing and the ready-made file ----------
  let queued = 0;
  let revision = 0;
  let ready: File | null = null;
  let timer = 0;
  let saveWhenReady = false;
  const fileName = `${entry.title.normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 50) || 'story'}.png`;

  function render() {
    queued = 0;
    drawn = drawStory(ctx, story, assets);
  }
  /** Redraw, store the draft, and prepare the PNG ahead of the tap, as iOS requires. */
  function changed(persist = true) {
    revision++;
    ready = null;
    if (!queued) queued = requestAnimationFrame(render);
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (persist) {
        putDraft(key, draft).catch(() => {});
        remember('last', { style: draft.style, show: draft.show, mini: draft.mini });
      }
      void prepare();
    }, 250);
  }
  async function prepare() {
    const mine = revision;
    await loadFonts();
    if (mine !== revision || signal.aborted) return;
    render();
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
    if (mine !== revision || signal.aborted) return;
    if (!blob) return say('This image could not be created. Try different artwork.');
    ready = new File([blob], fileName, { type: 'image/png' });
    if (saveWhenReady) { saveWhenReady = false; save.textContent = 'Save image'; onSave(); }
  }
  function loadFonts() {
    const text = storyText(story);
    const family = FAMILY[draft.style];
    const weights = draft.style === 'marquee' ? [500, 700] : [400, 500];
    return Promise.all(weights.map((w) => document.fonts.load(`${w} 40px "${family}"`, text))).catch(() => {});
  }

  function onSave() {
    if (!ready) {
      saveWhenReady = true;
      save.textContent = 'Preparing';
      return;
    }
    say();
    if (entry.spoiler && draft.show.review && draft.review.trim()) {
      const file = ready;
      return dialog('This review is marked as containing spoilers.', [
        ['Save anyway', () => deliver(file)], ['Go back', () => {}],
      ]);
    }
    deliver(ready);
  }
  function deliver(file: File) {
    const touch = matchMedia('(pointer: coarse)').matches;
    if (touch && navigator.canShare?.({ files: [file] })) {
      navigator.share({ files: [file] }).catch((error: DOMException) => {
        // The first tap can expire while the image is being made.
        if (error.name === 'NotAllowedError') say('Your image is ready. Tap Save image.');
        else if (error.name !== 'AbortError') showImage(file);
      });
    } else if (touch) showImage(file);
    else {
      const url = URL.createObjectURL(file);
      h('a', { href: url, download: file.name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
      say('Saved to your downloads.');
    }
  }
  function showImage(file: File) {
    const url = URL.createObjectURL(file);
    dialog('Press and hold the image to save it.', [['Done', () => URL.revokeObjectURL(url)]],
      h('img', { src: url, alt: `Story for ${entry.title}` }));
  }
  function dialog(message: string, actions: [string, () => void][], extra?: HTMLElement) {
    const box = h('dialog', { onclose: () => box.remove() }, extra, h('p', {}, message),
      ...actions.map(([label, act], i) =>
        h('button', { type: 'button', className: i ? 'plain' : 'primary', onclick: () => { box.close(); act(); } }, label)));
    root.append(box);
    box.showModal();
  }

  // ---------- Artwork ----------
  let loading = 0;
  async function choose(source: SourceKind, path: string | null, keepPosition = false) {
    const mine = ++loading;
    let image: HTMLImageElement | null = null;
    say(source === 'backdrop' || source === 'poster' ? 'Loading artwork' : '');
    try {
      if (source === 'photo') image = photo ?? null;
      else if (path) image = await loadImage(`${TMDB}/original${path}`, true);
    } catch {
      if (mine === loading) say('That artwork could not be loaded.');
      return;
    }
    if (mine !== loading || signal.aborted) return;
    say();
    draft.source = source;
    draft.path = path;
    if (!keepPosition) draft.transform = { ...CENTRED };
    assets.background = image;
    colors = image ? swatches(image) : [];
    changed(!keepPosition);
    if (openPanel === 'artwork' || openPanel === 'style') showPanel(openPanel);
  }
  async function usePhoto(file: Blob) {
    say('Preparing photo');
    try {
      const small = await importPhoto(file);
      photo = await blobToImage(small);
      await choose('photo', null);
      await putPhoto(key, small).catch(() => say('Photo added, but this browser could not keep it for next time.'));
    } catch {
      say('That photo could not be opened. Try a JPEG or PNG.');
    }
  }
  async function removePhoto() {
    photo = undefined;
    await deletePhoto(key).catch(() => {});
    await fallbackArt();
  }
  function fallbackArt() {
    if (art?.backdrops[0]) return choose('backdrop', art.backdrops[0]);
    if (art?.posters[0]) return choose('poster', art.posters[0]);
    return choose('flat', null);
  }
  function onPaste(event: ClipboardEvent) {
    const file = [...(event.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
    if (file) { event.preventDefault(); void usePhoto(file); }
  }
  async function pastePhoto() {
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith('image/'));
        if (type) return void usePhoto(await item.getType(type));
      }
      say('There is no image to paste.');
    } catch { say('Paste was not allowed.'); }
  }
  document.addEventListener('paste', onPaste);

  // ---------- Panels ----------
  function showPanel(name: PanelName | null) {
    const scroll = name === openPanel ? panel.querySelector('.strip')?.scrollLeft ?? 0 : 0;
    openPanel = name;
    toolButtons.forEach((b, i) => b.setAttribute('aria-expanded', String(tools[i][0] === name)));
    panel.hidden = !name;
    if (!name) return;
    panel.replaceChildren(...{ artwork: artworkPanel, adjust: adjustPanel, text: textPanel, style: stylePanel }[name]());
    const strip = panel.querySelector('.strip');
    if (strip) strip.scrollLeft = scroll;
  }
  function toggle(label: string, on: boolean, act: (on: boolean) => void) {
    const b = h('button', { type: 'button', className: 'chip', 'aria-pressed': String(on), onclick: () => {
      const next = b.getAttribute('aria-pressed') !== 'true';
      b.setAttribute('aria-pressed', String(next));
      act(next);
    } }, label);
    return b;
  }
  function choice<T extends string>(label: string, options: [T, string][], value: T, act: (v: T) => void) {
    const buttons = options.map(([v, text]) => h('button', { type: 'button', 'aria-pressed': String(v === value), onclick: () => {
      buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i][0] === v)));
      act(v);
    } }, text));
    return h('div', { className: 'choice', role: 'group', 'aria-label': label }, ...buttons);
  }

  function artworkPanel() {
    const thumb = (source: SourceKind, path: string, label: string) =>
      h('button', { type: 'button', className: `thumb ${source}`, 'aria-label': label, 'aria-pressed': String(draft.source === source && draft.path === path), onclick: () => choose(source, path) },
        h('img', { src: `${TMDB}/w300${path}`, alt: '', loading: 'lazy' }));
    const own = photo && h('button', { type: 'button', className: 'thumb poster', 'aria-label': 'Your photo', 'aria-pressed': String(draft.source === 'photo'), onclick: () => choose('photo', null) },
      h('img', { src: photo.src, alt: '' }));
    if (own && photo) {
      // The photo's object URL may be gone, so draw the thumbnail.
      const c = h('canvas', { width: 120, height: 180 });
      const k = Math.max(120 / photo.naturalWidth, 180 / photo.naturalHeight);
      c.getContext('2d')!.drawImage(photo, (120 - photo.naturalWidth * k) / 2, (180 - photo.naturalHeight * k) / 2, photo.naturalWidth * k, photo.naturalHeight * k);
      own.replaceChildren(c);
    }
    return [
      h('div', { className: 'strip' },
        h('button', { type: 'button', className: 'thumb add', onclick: () => picker.click() }, icon('add'), 'Add photo'),
        own,
        ...(art?.backdrops ?? []).map((p, i) => thumb('backdrop', p, `Backdrop ${i + 1}`)),
        ...(art?.posters ?? []).map((p, i) => thumb('poster', p, `Poster ${i + 1}`))),
      h('div', { className: 'chips' },
        art?.posters.length ? toggle('Mini poster', draft.mini, (on) => { draft.mini = on; if (on) draft.miniAt = null; changed(); }) : null,
        'clipboard' in navigator && 'read' in navigator.clipboard ? h('button', { type: 'button', className: 'chip', onclick: pastePhoto }, 'Paste') : null,
        photo ? h('button', { type: 'button', className: 'chip', onclick: removePhoto }, 'Delete my photo') : null),
    ];
  }
  function adjustPanel() {
    const rows: [keyof Adjust, string][] = [['dim', 'Dim'], ['blur', 'Blur'], ['grain', 'Grain'], ['mono', 'Black and white'], ['tint', 'Tint']];
    return rows.map(([name, label]) => h('label', { className: 'slider' }, h('span', {}, label),
      h('input', { type: 'range', min: '0', max: '100', value: String(Math.round(draft.adjust[name] * 100)), oninput: (e: Event) => {
        draft.adjust[name] = Number((e.target as HTMLInputElement).value) / 100;
        changed();
      } })));
  }
  function textPanel() {
    const available = FIELDS.filter(([f]) => ({
      rating: entry.rating !== null, review: true, date: !!entry.watched, year: !!entry.year,
      director: !!story.director, rewatch: entry.rewatch, liked: entry.liked, username: true, logo: true,
    })[f]);
    const words = h('textarea', { value: draft.review, rows: 2, placeholder: 'Write something', 'aria-label': 'Review text for this story', hidden: !draft.show.review, oninput: () => {
      draft.review = words.value;
      changed();
    } });
    return [
      h('div', { className: 'strip' }, ...available.map(([f, label]) => toggle(label, !!draft.show[f], (on) => {
        draft.show[f] = on;
        if (f === 'review') words.hidden = !on;
        changed();
      }))),
      words,
      choice('Text color', [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']], draft.textColor, (v) => { draft.textColor = v; changed(); }),
    ];
  }
  function stylePanel() {
    const pick = (value: string | null) => { draft.accent = value; changed(); showPanel('style'); };
    const custom = h('input', { type: 'color', value: draft.accent ?? '#e6ee5a', 'aria-label': 'Custom color', oninput: () => { draft.accent = custom.value; changed(); } });
    return [
      choice<StyleId>('Style', [['index', 'Index'], ['marquee', 'Marquee']], draft.style, (v) => { draft.style = v; draft.miniAt = null; changed(); }),
      h('div', { className: 'swatches', role: 'group', 'aria-label': 'Accent color' },
        h('button', { type: 'button', className: 'chip', 'aria-pressed': String(!draft.accent), onclick: () => pick(null) }, 'Default'),
        ...colors.map((c) => {
          const b = h('button', { type: 'button', className: 'swatch', 'aria-label': `Accent ${c}`, 'aria-pressed': String(draft.accent === c), onclick: () => pick(c) });
          b.style.background = c;
          return b;
        }), custom),
      h('div', { className: 'chips' }, toggle('Safe area guide', !guide.hidden, (on) => { guide.hidden = !on; })),
    ];
  }

  // ---------- Drag, pinch, rotate ----------
  const points = new Map<number, { x: number; y: number }>();
  let miniGrab: { x: number; y: number } | null = null;
  const at = (e: PointerEvent) => {
    const box = canvas.getBoundingClientRect();
    return { x: ((e.clientX - box.left) / box.width) * W, y: ((e.clientY - box.top) / box.height) * H };
  };
  const setTransform = (t: Draft['transform']) => {
    const bg = assets.background;
    if (!bg) return;
    draft.transform = clampTransform(t, bg.naturalWidth, bg.naturalHeight);
    changed();
  };
  /** Zoom and turn around a point so it stays under the fingers. */
  function pivot(from: { x: number; y: number }, to: { x: number; y: number }, ratio: number, turn: number) {
    const bg = assets.background;
    if (!bg) return;
    const t = draft.transform;
    const { naturalWidth: iw, naturalHeight: ih } = bg;
    const before = coverScale(iw, ih, t.angle) * t.zoom;
    const angle = t.angle + turn;
    const zoom = Math.min(6, Math.max(1, (before * ratio) / coverScale(iw, ih, angle)));
    const k = (coverScale(iw, ih, angle) * zoom) / before;
    const dx = t.x - (from.x - W / 2);
    const dy = t.y - (from.y - H / 2);
    const c = Math.cos(turn) * k;
    const s = Math.sin(turn) * k;
    setTransform({ x: to.x - W / 2 + dx * c - dy * s, y: to.y - H / 2 + dx * s + dy * c, zoom, angle });
  }
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    const p = at(e);
    points.set(e.pointerId, p);
    const m = drawn.mini;
    const slop = 24;
    miniGrab = points.size === 1 && m && p.x > m.x - slop && p.x < m.x + m.w + slop && p.y > m.y - slop && p.y < m.y + m.h + slop
      ? { x: p.x - m.x, y: p.y - m.y } : null;
  });
  canvas.addEventListener('pointermove', (e) => {
    const old = points.get(e.pointerId);
    if (!old) return;
    const p = at(e);
    points.set(e.pointerId, p);
    if (miniGrab) {
      draft.miniAt = { x: p.x - miniGrab.x, y: p.y - miniGrab.y };
      changed();
    } else if (points.size === 1) {
      setTransform({ ...draft.transform, x: draft.transform.x + p.x - old.x, y: draft.transform.y + p.y - old.y });
    } else if (points.size === 2) {
      const other = [...points].find(([id]) => id !== e.pointerId)![1];
      const mid = (a: { x: number; y: number }) => ({ x: (a.x + other.x) / 2, y: (a.y + other.y) / 2 });
      const angle = (a: { x: number; y: number }) => Math.atan2(a.y - other.y, a.x - other.x);
      const span = (a: { x: number; y: number }) => Math.max(1, Math.hypot(a.x - other.x, a.y - other.y));
      let turn = angle(p) - angle(old);
      if (Math.abs(turn) > Math.PI) turn -= Math.sign(turn) * 2 * Math.PI;
      pivot(mid(old), mid(p), span(p) / span(old), turn);
    }
  });
  const lift = (e: PointerEvent) => {
    points.delete(e.pointerId);
    miniGrab = null;
    // Settle almost-straight images.
    const quarter = Math.PI / 2;
    const near = Math.round(draft.transform.angle / quarter) * quarter;
    if (draft.transform.angle !== near && Math.abs(draft.transform.angle - near) < 0.05) setTransform({ ...draft.transform, angle: near });
  };
  canvas.addEventListener('pointerup', lift);
  canvas.addEventListener('pointercancel', lift);
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const p = at(e as unknown as PointerEvent);
    pivot(p, p, Math.exp(-e.deltaY / 400), 0);
  }, { passive: false });

  signal.addEventListener('abort', () => {
    resize.disconnect();
    clearTimeout(timer);
    putDraft(key, draft).catch(() => {});
    document.removeEventListener('paste', onPaste);
  });

  // ---------- Start ----------
  const [onDark, onLight] = await Promise.all([
    loadImage('/letterboxd-on-dark.svg'), loadImage('/letterboxd-on-light.svg'), loadFonts(),
  ]).catch(() => []);
  if (onDark && onLight) assets.logos = { onDark, onLight };
  if (signal.aborted) return;
  if (draft.source === 'photo') await choose('photo', null, true);
  else changed(false);

  let problem = '';
  if (entry.tmdb) {
    try {
      const res = await fetch(`/api/art?type=${entry.tmdb.type}&id=${entry.tmdb.id}`, { signal });
      if (res.ok) art = await res.json();
      else problem = 'Film artwork is unavailable right now. You can add your own photo.';
    } catch { problem = 'Film artwork could not be reached. You can add your own photo.'; }
  } else problem = 'No artwork was found for this film. You can add your own photo.';
  if (signal.aborted) return;
  if (art) {
    story.director = art.director;
    if (art.posters[0]) {
      loadImage(`${TMDB}/w500${art.posters[0]}`, true).then((img) => { assets.poster = img; changed(false); }).catch(() => {});
    }
  }
  if (draft.source !== 'photo') {
    if (draft.path && art) await choose(draft.source, draft.path, true);
    else if (!art) { draft.source = 'flat'; changed(false); }
    else await fallbackArt();
  }
  if (problem && draft.source !== 'photo') say(problem);
  if (openPanel) showPanel(openPanel);
  else if (draft.source === 'flat') showPanel('artwork');
}
