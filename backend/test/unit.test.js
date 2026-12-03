import test from 'node:test';
import assert from 'node:assert/strict';
import { formatRef } from '../src/lib/ref.js';
import { toPublicItem, parseItemInput } from '../src/lib/items.js';
import { HttpError } from '../src/lib/errors.js';

test('formatRef builds zero-padded reference codes', () => {
  assert.equal(formatRef(149), 'RF-0149');
  assert.equal(formatRef(9), 'RF-0009');
  assert.equal(formatRef(1000), 'RF-1000');
});

test('formatRef refuses anything that is not a positive integer', () => {
  for (const bad of [0, -1, 1.5, '149', null, undefined]) {
    assert.throws(() => formatRef(bad), /positive integer/);
  }
});

test('toPublicItem exposes exactly the public fields', () => {
  const row = {
    id: 7, ref: 'RF-0149', title: 'Silver laptop charger', description: 'USB-C charger.',
    category: 'Electronics', location: 'Library', found_on: '2026-11-11', status: 'available',
    private_note: 'SERIAL-9931 — staff only', registered_by: 3,
  };
  const item = toPublicItem(row);
  assert.deepEqual(Object.keys(item).sort(), ['category', 'description', 'foundOn', 'location', 'ref', 'status', 'title']);
  assert.equal(item.foundOn, '2026-11-11');
  assert.ok(!('private_note' in item));
  assert.ok(!JSON.stringify(item).includes('SERIAL-9931'));
});

test('parseItemInput trims values and defaults optional fields', () => {
  const parsed = parseItemInput({ title: '  Umbrella ', description: 'Red', category: 'Accessories', location: 'Main gate' }, { HttpError });
  assert.equal(parsed.title, 'Umbrella');
  assert.equal(parsed.foundOn, null);
  assert.equal(parsed.privateNote, null);
});

test('parseItemInput rejects impossible calendar dates and future dates', () => {
  const base = { title: 'Umbrella', description: 'Red', category: 'Accessories', location: 'Main gate' };

  // Right shape, not a real day. This used to reach Postgres and come back as a 500.
  assert.throws(() => parseItemInput({ ...base, foundOn: '2026-02-31' }, { HttpError }), /real date/);
  assert.throws(() => parseItemInput({ ...base, foundOn: '2026-13-01' }, { HttpError }), /real date/);

  const future = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  assert.throws(() => parseItemInput({ ...base, foundOn: future }, { HttpError }), /future/);

  // Yesterday is fine.
  const past = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  assert.equal(parseItemInput({ ...base, foundOn: past }, { HttpError }).foundOn, past);
});

test('parseItemInput rejects missing fields and bad dates', () => {
  assert.throws(() => parseItemInput({ title: 'Umbrella' }, { HttpError }), /required: description, category, location/);
  assert.throws(
    () => parseItemInput({ title: 'a', description: 'b', category: 'c', location: 'd', foundOn: '11-11-2026' }, { HttpError }),
    /YYYY-MM-DD/
  );
});

import { checkConfig } from '../src/config.js';

test('startup check names each missing variable and never prints values', () => {
  const secretUrl = 'postgres://u:super-secret-pw@host:5432/db';
  assert.deepEqual(checkConfig({}), ['DATABASE_URL is missing', 'JWT_SECRET is missing']);
  assert.deepEqual(checkConfig({ DATABASE_URL: '  ', JWT_SECRET: 'x'.repeat(32) }), ['DATABASE_URL is missing']);
  const problems = checkConfig({ DATABASE_URL: secretUrl, JWT_SECRET: 'short-secret', PORT: 'abc' });
  assert.deepEqual(problems, ['JWT_SECRET must be at least 32 characters', 'PORT must be a whole number between 1 and 65535']);
  assert.ok(!problems.join(' ').includes('super-secret-pw') && !problems.join(' ').includes('short-secret'));
  assert.deepEqual(checkConfig({ DATABASE_URL: secretUrl, JWT_SECRET: 'x'.repeat(32), PORT: '3000' }), []);
});

import { redact, dbFailure } from '../src/lib/safeLog.js';

test('the startup check rejects nonsense auth-throttle settings', () => {
  const base = { DATABASE_URL: 'postgres://u:p@h:5432/d', JWT_SECRET: 'x'.repeat(32) };
  assert.deepEqual(checkConfig({ ...base, AUTH_MAX_ATTEMPTS: '0' }), ['AUTH_MAX_ATTEMPTS must be a whole number of 1 or more']);
  assert.deepEqual(checkConfig({ ...base, AUTH_LOCK_MINUTES: '0' }), ['AUTH_LOCK_MINUTES must be a whole number of 1 or more']);
  assert.deepEqual(checkConfig({ ...base, AUTH_MAX_ATTEMPTS: '5', AUTH_LOCK_MINUTES: '10' }), []);
});

test('redact masks credentials in any URL and never keeps the password', () => {
  const line = 'connect failed postgres://practice:real-password@db:5432/practice and redis://u:tok3n@cache'; // secret-scan: allow (fake value for the redaction test)
  const out = redact(line);
  assert.ok(!out.includes('real-password') && !out.includes('tok3n'));
  assert.ok(out.includes('postgres://practice:***@db:5432/practice'));
});

test('a password that is also a scheme name does not mangle the log line', () => {
  // "postgres" is the most common local password, and also a URL scheme.
  const out = redact('connect failed postgres://practice:postgres@db:5432/practice', 'postgres');
  assert.equal(out, 'connect failed postgres://practice:***@db:5432/practice');
});

test('database outages and wrong passwords are recognised as "db unavailable"', () => {
  assert.match(dbFailure({ code: 'ECONNREFUSED' }), /refused/);
  assert.match(dbFailure({ code: '28P01' }), /password authentication failed/);
  assert.equal(dbFailure({ code: '23505' }), null); // unique violation: a real bug, not an outage
});
