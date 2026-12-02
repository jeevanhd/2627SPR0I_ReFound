// Logs are for teammates, responses are for users, and neither gets a password.
//
// Users get a short, fixed message (see app.js). The private log names the dependency and the
// failure type, with any credentials in URLs masked, so a teammate can fix it without the log
// itself becoming a leak.

import { config } from '../config.js';

/** Mask credentials in any text: scheme://user:secret@host → scheme://user:***@host. */
export function redact(text, password = dbPassword()) {
  let out = String(text ?? '').replace(/([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+):[^\s@]+@/gi, '$1:***@');
  // Belt and braces: the real password, wherever it appears outside a URL.
  // Not when it is a scheme name, though: the common local password "postgres"
  // would otherwise rewrite "postgres://" to "***://" and mangle every log line.
  if (password && password.length >= 4) {
    out = out.replace(new RegExp(`${escapeRegExp(password)}(?!:\/\/)`, 'g'), '***');
  }
  return out;
}

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function dbPassword() {
  try { return decodeURIComponent(new URL(config.databaseUrl).password); } catch { return ''; }
}

/** Where the database is, without who or with what password: "db:5432/refound". */
export function dbTarget() {
  try {
    const u = new URL(config.databaseUrl);
    return `${u.hostname}:${u.port || 5432}${u.pathname}`;
  } catch {
    return 'unparseable DATABASE_URL';
  }
}

// Failure types a teammate can act on. Keys are Node socket codes or PostgreSQL SQLSTATEs.
const DB_FAILURES = {
  ECONNREFUSED: 'connection refused (is the database running?)',
  ENOTFOUND: 'host not found (check the host in DATABASE_URL)',
  EAI_AGAIN: 'host lookup failed (DNS)',
  ETIMEDOUT: 'connection timed out',
  EHOSTUNREACH: 'host unreachable',
  ECONNRESET: 'connection reset',
  '57P01': 'database is shutting down',
  '57P03': 'database is starting up, not accepting connections yet',
  '08000': 'connection exception', '08001': 'could not connect', '08003': 'connection does not exist',
  '08004': 'connection rejected', '08006': 'connection failure',
  '28P01': 'password authentication failed (password in DATABASE_URL is wrong or was rotated)',
  '28000': 'role not allowed to log in',
  '3D000': 'database does not exist',
};

/** The failure type if this error means "the database is unavailable", else null. */
export function dbFailure(err) {
  if (DB_FAILURES[err?.code]) return DB_FAILURES[err.code];
  if (/Connection terminated|timeout exceeded when trying to connect/i.test(err?.message ?? '')) {
    return 'connection terminated or pool timeout';
  }
  return null;
}

/** One private log line for a database outage. Never includes the password or the full URL. */
export function logDbFailure(where, err) {
  console.error(redact(
    `[db] database connection failed for dependency db (${dbTarget()}) during ${where}: ` +
    `${err.code ?? 'no code'}: ${dbFailure(err) ?? 'unknown'}`
  ));
}
