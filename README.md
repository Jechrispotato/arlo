# Arlo

Turns a Letterboxd rating or review into a 9:16 image for Instagram Stories.
Type a public username, pick a film, adjust the story, save the image.

## How it works

- `src/` is the app: Vite and TypeScript, no framework.
- `src/render.ts` draws every story at 1080x1920. The preview is the same canvas that gets saved.
- `api/feed.ts` looks up one public Letterboxd feed. It only holds recent activity.
- `api/art.ts` gets artwork and the director from TMDB. The key stays on the server.
- Photos and drafts stay in the browser on the person's own device.

## Hosting

Vercel publishes `main` automatically. In the Vercel project, add an environment variable
named `TMDB_KEY` with a TMDB API key or read access token, then redeploy. Without it, the
app still works with people's own photos.

## Running it locally

```
npm install
TMDB_KEY=your_key npm run dev
```

This product uses the TMDB API but is not endorsed or certified by TMDB.
Arlo is not affiliated with Letterboxd. The optional logo on stories is Letterboxd's official file,
used under its [brand rules](https://letterboxd.com/about/brand/): non-commercial, and never implying endorsement.
