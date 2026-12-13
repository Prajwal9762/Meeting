import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { enforceHttpsInProduction } from './server/auth.ts';
import {
  ALLOW_INSECURE_LOCAL_HTTP,
  PORT,
  SQLITE_DB_PATH,
  isProduction,
  validateProductionConfig,
} from './server/config.ts';
import { apiRouter } from './server/routes.ts';

validateProductionConfig();

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'microphone=(), camera=(), geolocation=()');
    if (isProduction && !ALLOW_INSECURE_LOCAL_HTTP) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  app.use(enforceHttpsInProduction);
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', apiRouter);

  if (!isProduction) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (!fs.existsSync(distDir)) {
      console.error('[Startup Error] Production dist/ directory not found. Run npm run build first.');
      process.exit(1);
    }
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `AI Corporate Boardroom server listening on port ${PORT} (mode=${isProduction ? 'production' : 'development'}, db=${SQLITE_DB_PATH})`
    );
  });
}

startServer().catch((err) => {
  console.error('[Fatal Startup Error]', err instanceof Error ? err.message : err);
  process.exit(1);
});
