import '@fontsource/hanken-grotesk/400.css';
import '@fontsource/hanken-grotesk/500.css';
import '@fontsource/sofia-sans-extra-condensed/500.css';
import '@fontsource/sofia-sans-extra-condensed/700.css';
import './style.css';
import { openEditor } from './editor';
import { formatDate } from './render';
import { recall, remember } from './store';
import type { Entry } from './types';
import { h, icon, stars } from './ui';

const root = document.getElementById('app')!;
interface Feed { user: string; name: string; entries: Entry[] }
const feeds = new Map<string, Feed>();

const ERRORS: Record<string, string> = {
  invalid_username: 'Usernames only use letters, numbers and underscores.',
  not_found: 'No public account has that username. Check the spelling.',
};

async function getFeed(user: string, signal: AbortSignal): Promise<Feed> {
  const known = feeds.get(user);
  if (known) return known;
  let res: Response;
  try {
    res = await fetch(`/api/feed?user=${encodeURIComponent(user)}`, { signal });
  } catch {
    throw new Error(navigator.onLine ? 'Letterboxd could not be reached. Try again.' : 'You are offline.');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(ERRORS[body.error] ?? 'Letterboxd is not responding. Try again in a minute.');
  feeds.set(user, body);
  return body;
}

/** Accepts a username, an @name, or a pasted profile link. */
const cleanUser = (text: string) =>
  text.trim().replace(/^(https?:\/\/)?(www\.)?letterboxd\.com\//i, '').replace(/^@/, '').split(/[/?#]/)[0].toLowerCase();

function home(message = '', value = recall<string>('user') ?? '') {
  const input = h('input', {
    id: 'user', type: 'text', value, autocomplete: 'off', autocapitalize: 'none', spellcheck: false,
    enterKeyHint: 'go', 'aria-describedby': 'user-error', oninput: () => { error.textContent = ''; },
  });
  const error = h('p', { id: 'user-error', className: 'error', 'aria-live': 'polite' }, message);
  root.replaceChildren(h('section', { className: 'home' },
    h('h1', {}, 'Arlo'),
    h('p', { className: 'lead' }, 'Turn a Letterboxd review into a story.'),
    h('form', { onsubmit: (e: Event) => {
      e.preventDefault();
      const user = cleanUser(input.value);
      if (!user) { error.textContent = 'Enter a username.'; input.focus(); return; }
      if (location.hash === `#/${user}`) void route(); else location.hash = `#/${encodeURIComponent(user)}`;
    } }, h('label', { htmlFor: 'user' }, 'Letterboxd username'), input, error,
    h('button', { className: 'primary', type: 'submit' }, 'Find films')),
    h('footer', { className: 'credit' },
      h('img', { src: 'https://www.themoviedb.org/assets/2/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg', alt: 'TMDB', width: 92, height: 12 }),
      h('p', {}, 'This product uses the TMDB API but is not endorsed or certified by TMDB. Arlo is not affiliated with Letterboxd.'))));
}

function films(feed: Feed) {
  const item = (entry: Entry, i: number) => h('li', {}, h('a', { href: `#/${feed.user}/${encodeURIComponent(entry.id)}` },
    entry.poster
      ? h('img', { src: entry.poster, alt: '', width: 64, height: 96, loading: i > 6 ? 'lazy' : 'eager', onerror: (e: Event) => (e.target as HTMLElement).replaceWith(h('span', { className: 'noposter' })) })
      : h('span', { className: 'noposter' }),
    h('span', { className: 'info' },
      h('span', { className: 'title' }, entry.title),
      h('span', { className: 'meta' }, [entry.year, formatDate(entry.watched, false)].filter(Boolean).join(', ')),
      entry.rating !== null && h('span', { className: 'rating', role: 'img', 'aria-label': `${entry.rating} out of 5 stars` }, stars(entry.rating)),
      entry.review && h('span', { className: 'excerpt' }, entry.spoiler ? 'Contains spoilers' : entry.review))));
  root.replaceChildren(h('section', { className: 'films' },
    h('header', { className: 'bar' },
      h('button', { type: 'button', className: 'iconbtn', 'aria-label': 'Change account', onclick: () => { location.hash = '#/'; } }, icon('back')),
      h('h1', {}, feed.name || feed.user)),
    feed.entries.length
      ? h('ul', {}, ...feed.entries.map(item))
      : h('p', { className: 'lead empty' }, 'This account has no recent films to show.')));
}

let current = new AbortController();
let listScroll = 0;
let wasList = false;

async function route() {
  if (wasList) listScroll = scrollY;
  wasList = false;
  current.abort();
  const { signal } = (current = new AbortController());
  let user = '';
  let id = '';
  try { [user = '', id = ''] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent); } catch { /* bad link */ }
  if (!user) { listScroll = 0; return home(); }
  if (!feeds.has(user)) root.replaceChildren(h('p', { className: 'loading', role: 'status' }, 'Finding films'));
  try {
    const feed = await getFeed(user, signal);
    if (signal.aborted) return;
    remember('user', user);
    const entry = id && feed.entries.find((e) => e.id === id);
    if (entry) {
      scrollTo(0, 0);
      return await openEditor(root, user, entry, signal);
    }
    films(feed);
    wasList = true;
    scrollTo(0, listScroll);
  } catch (error) {
    if (!signal.aborted) home((error as Error).message, user);
  }
}
history.scrollRestoration = 'manual';
addEventListener('hashchange', route);
void route();
