'use strict';
/**
 * Builds the Express application (no network listening here, so tests can
 * import it with Supertest).
 */
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const db = require('./db');
const config = require('./config');
const apiRoutes = require('./routes');
const { requestLogger, apiNotFound, errorHandler } = require('./middleware/common');

function createApp() {
  const app = express();

  // Hostinger (and most hosts) run Node behind a reverse proxy that terminates HTTPS.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'self'"],
          upgradeInsecureRequests: null,
        },
      },
    })
  );
  app.use(requestLogger);
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      time: new Date().toISOString(),
      db: db.filePath() ? 'file' : 'memory',
      demo: config.seedDemo,
    });
  });
  app.use('/api', apiRoutes);
  app.use('/api', apiNotFound);

  // Front-end: static pages (/dashboard → dashboard.html, etc.)
  const publicDir = path.join(__dirname, '..', 'public');
  app.use(
    express.static(publicDir, {
      extensions: ['html'],
      maxAge: '1h',
      setHeaders: (res, filePath) => {
        // Always re-check pages, scripts and styles so updates show up immediately after a
        // redeploy (a new page with an old cached script breaks). Unchanged files answer 304.
        if (/\.(html|js|css)$/.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
      },
    })
  );
  app.use((req, res) => res.status(404).sendFile(path.join(publicDir, '404.html')));

  app.use(errorHandler);
  return app;
}

module.exports = createApp;
