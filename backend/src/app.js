import express from 'express';
import cors from 'cors';
import { HttpError } from './lib/errors.js';
import { query } from './db.js';
import { dbFailure, logDbFailure, redact } from './lib/safeLog.js';
import { config } from './config.js';
import { authRouter } from './routes/auth.js';
import { itemsRouter } from './routes/items.js';
import { claimsRouter } from './routes/claims.js';
import { auditRouter } from './routes/audit.js';
import { staffRouter } from './routes/staff.js';

// What a user sees when the database is down. Fixed text: no host, no code, no stack.
export const DB_DOWN_MESSAGE = 'Service temporarily unavailable. Please try again in a few minutes.';

export function createApp() {
  const app = express();

  // Only when the API sits behind a proxy (Render). Otherwise a client could set
  // X-Forwarded-For itself and choose the key its rate limit is counted against.
  if (config.trustProxy > 0) app.set('trust proxy', config.trustProxy);

  app.use(cors());
  app.use(express.json({ limit: '100kb' }));

  // Render uses this path as its health check, so it has to fail when the
  // database is gone. Reporting ok without touching it hid a dead database.
  app.get('/api/health', async (req, res) => {
    try {
      await query('SELECT 1');
      res.json({ ok: true, db: 'up' });
    } catch (err) {
      logDbFailure('GET /api/health', err);
      res.status(503).json({ ok: false, db: 'down' });
    }
  });

  app.use('/api/auth', authRouter);
  app.use('/api/items', itemsRouter);
  app.use('/api/claims', claimsRouter);
  app.use('/api/audit', auditRouter);
  app.use('/api/staff', staffRouter);

  app.use((req, res) => res.status(404).json({ error: 'Not found.' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err instanceof SyntaxError && 'body' in err) {
      return res.status(400).json({ error: 'Request body must be valid JSON.' });
    }
    // The database being unreachable is not our bug, and it is not a 500: it is
    // 503, so a client knows to retry instead of treating the request as broken.
    // Private log: names the dependency and failure type. User: fixed text only.
    if (dbFailure(err)) {
      logDbFailure(`${req.method} ${req.path}`, err);
      return res.status(503).json({ error: DB_DOWN_MESSAGE });
    }
    console.error(redact(`Unhandled error on ${req.method} ${req.path}: ${err?.stack ?? err}`));
    // Never leak a stack trace or a database message to the caller.
    res.status(500).json({ error: 'Something went wrong on our side.' });
  });

  return app;
}
