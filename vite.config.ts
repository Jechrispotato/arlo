import { defineConfig, type Plugin } from 'vite';

// Runs the Vercel functions in /api during local development.
function localApi(): Plugin {
  return {
    name: 'local-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const route = req.url?.match(/^\/api\/(feed|art)(?:\?|$)/)?.[1];
        if (!route) return next();
        try {
          const mod = await server.ssrLoadModule(`/api/${route}.ts`);
          const out: Response = await mod.GET(new Request(`http://localhost${req.url}`));
          res.statusCode = out.status;
          out.headers.forEach((value, name) => res.setHeader(name, value));
          res.end(await out.text());
        } catch (error) {
          next(error);
        }
      });
    },
  };
}

export default defineConfig({ plugins: [localApi()] });
