// Artwork choices and director for one film. The TMDB key stays on the server.
export interface Art {
  backdrops: string[];
  posters: string[];
  director: string;
}

function reply(status: number, body: unknown, cache = 'no-store'): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': cache } });
}

interface TmdbImage { file_path: string; iso_639_1: string | null; vote_average: number }

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const type = params.get('type');
  const id = params.get('id') ?? '';
  if ((type !== 'movie' && type !== 'tv') || !/^\d{1,9}$/.test(id)) return reply(400, { error: 'invalid_film' });

  const key = process.env.TMDB_KEY?.trim();
  if (!key) return reply(503, { error: 'no_key' });

  // TMDB issues a short v3 key and a long v4 token. Accept either.
  const url = new URL(`https://api.themoviedb.org/3/${type}/${id}`);
  url.searchParams.set('append_to_response', 'images,credits');
  url.searchParams.set('include_image_language', 'en,null');
  const headers: Record<string, string> = {};
  if (key.length > 40) headers.Authorization = `Bearer ${key}`;
  else url.searchParams.set('api_key', key);

  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
    if (res.status === 404) return reply(404, { error: 'not_found' });
    if (!res.ok) return reply(502, { error: res.status === 401 ? 'bad_key' : 'refused' });
    const film = await res.json();
    const paths = (main: string | null, list: TmdbImage[] = [], textless: boolean) => {
      const sorted = [...list].sort(
        (a, b) => (textless ? Number(!!a.iso_639_1) - Number(!!b.iso_639_1) : 0) || b.vote_average - a.vote_average,
      );
      return [...new Set([main, ...sorted.map((i) => i.file_path)].filter((p): p is string => !!p))].slice(0, 12);
    };
    const crew: { job: string; name: string }[] = film.credits?.crew ?? [];
    const directors = type === 'tv'
      ? (film.created_by ?? []).map((p: { name: string }) => p.name)
      : crew.filter((p) => p.job === 'Director').map((p) => p.name);
    const art: Art = {
      backdrops: paths(film.backdrop_path, film.images?.backdrops, true),
      posters: paths(film.poster_path, film.images?.posters, false),
      director: directors.slice(0, 2).join(' and '),
    };
    return reply(200, art, 'public, s-maxage=86400, stale-while-revalidate=604800');
  } catch {
    return reply(504, { error: 'unreachable' });
  }
}
