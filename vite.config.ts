import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vitest/config';
import react from '@vitejs/plugin-react';

/** Dev only: serve local test videos from dev-fixtures/ at /test-videos (never part of the build). */
function devFixtures(): Plugin {
  return {
    name: 'dev-fixtures',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/test-videos', (req, res, next) => {
        const file = path.join(process.cwd(), 'dev-fixtures', path.basename(decodeURIComponent(req.url ?? '')));
        if (!existsSync(file)) return next();
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Content-Length', statSync(file).size);
        createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), devFixtures()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:8787' },
  },
  build: { chunkSizeWarningLimit: 1200 },
  test: { environment: 'node', include: ['src/**/*.test.ts', 'server/**/*.test.ts'] },
});
