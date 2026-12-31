// Looks up one public Letterboxd feed and returns its film entries as JSON.
// The upstream host is fixed and the username is validated, so this cannot be
// used to fetch anything else.
import { XMLParser } from 'fast-xml-parser';

export interface Entry {
  id: string;
  title: string;
  year: string;
  rating: number | null;
  watched: string | null;
  rewatch: boolean;
  liked: boolean;
  review: string;
  spoiler: boolean;
  poster: string | null;
  tmdb: { type: 'movie' | 'tv'; id: string } | null;
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decode(text: string): string {
  return text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, code: string) => {
    if (code[0] !== '#') return NAMED[code.toLowerCase()] ?? whole;
    const n = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
  });
}

function htmlToText(html: string): string {
  const text = html
    .replace(/\s*\n\s*/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|blockquote|li)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '');
  return decode(text)
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function parseFeed(xml: string): { name: string; entries: Entry[] } {
  const doc = new XMLParser({ parseTagValue: false, isArray: (name) => name === 'item' }).parse(xml);
  const channel = doc?.rss?.channel;
  if (!channel) throw new Error('Not a feed');

  const entries: Entry[] = [];
  for (const item of channel.item ?? []) {
    // Lists share the feed but have no film title.
    if (!item['letterboxd:filmTitle']) continue;
    const html = String(item.description ?? '');
    const poster = html.match(/<img[^>]+src="(https:\/\/[^"]+)"/)?.[1] ?? null;
    const spoilerNote = /<p>\s*<em>\s*This review may contain spoilers\.?\s*<\/em>\s*<\/p>/i;
    const guid = String(item.guid ?? '');
    const rating = parseFloat(item['letterboxd:memberRating']);
    const movie = item['tmdb:movieId'];
    const tv = item['tmdb:tvId'];
    entries.push({
      id: guid || String(item.link),
      title: decode(String(item['letterboxd:filmTitle'])),
      year: String(item['letterboxd:filmYear'] ?? ''),
      rating: Number.isFinite(rating) ? rating : null,
      watched: item['letterboxd:watchedDate'] || null,
      rewatch: item['letterboxd:rewatch'] === 'Yes',
      liked: item['letterboxd:memberLike'] === 'Yes',
      // Entries without a review only carry a "Watched on ..." line.
      review: guid.startsWith('letterboxd-watch-') ? '' : htmlToText(html.replace(spoilerNote, '')),
      spoiler: spoilerNote.test(html),
      poster,
      tmdb: movie ? { type: 'movie', id: String(movie) } : tv ? { type: 'tv', id: String(tv) } : null,
    });
  }
  const name = decode(String(channel.title ?? '')).replace(/^Letterboxd - /, '');
  return { name, entries };
}

function reply(status: number, body: unknown, cache = 'no-store'): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': cache } });
}

export async function GET(request: Request): Promise<Response> {
  const user = (new URL(request.url).searchParams.get('user') ?? '').trim().toLowerCase();
  if (!/^[a-z0-9_]{1,40}$/.test(user)) return reply(400, { error: 'invalid_username' });

  let upstream: Response;
  try {
    upstream = await fetch(`https://letterboxd.com/${user}/rss/`, { signal: AbortSignal.timeout(8000) });
  } catch {
    return reply(504, { error: 'unreachable' });
  }
  if (upstream.status === 404) return reply(404, { error: 'not_found' }, 'public, s-maxage=60');
  if (!upstream.ok) return reply(502, { error: 'refused', status: upstream.status });

  try {
    const feed = parseFeed(await upstream.text());
    return reply(200, { user, ...feed }, 'public, s-maxage=300, stale-while-revalidate=600');
  } catch {
    return reply(502, { error: 'unreadable' });
  }
}
