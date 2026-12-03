import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { createHash, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { query } from '../db.js';
import { HttpError } from '../lib/errors.js';
import { requireAuth } from '../middleware/auth.js';
import { createAttemptLimiter } from '../lib/attemptLimiter.js';

// Two secrets can be guessed at this API: a password, and the desk access code.
// Both are counted per client address and email, and a success clears the count.
const attempts = createAttemptLimiter({
  maxAttempts: config.authMaxAttempts,
  windowMs: config.authLockMinutes * 60_000,
});

/** Throws a 429 with Retry-After when this key has failed too often. */
function guard(key, res, what) {
  const wait = attempts.blockedFor(key);
  if (wait === null) return;
  res.set('Retry-After', String(wait));
  throw new HttpError(429, `Too many failed ${what} attempts. Try again in ${wait} seconds.`);
}

export const authRouter = Router();

const publicUser = (row) => ({
  name: row.name,
  email: row.email,
  studentId: row.student_id,
  role: row.role,
});

const signToken = (user) =>
  jwt.sign({ sub: String(user.id) }, config.jwtSecret, { expiresIn: config.jwtExpiresIn });

const text = (value) => (typeof value === 'string' ? value.trim() : '');

// Compare the desk access code without leaking, through timing, how much of it matched.
const sha = (value) => createHash('sha256').update(String(value)).digest();
function staffCodeMatches(given) {
  if (!config.staffSignupCode) return false;
  return timingSafeEqual(sha(given), sha(config.staffSignupCode));
}

// POST /api/auth/signup
// Students sign up freely. Staff sign up only with the desk access code (STAFF_SIGNUP_CODE),
// which the supervisor shares in person. Sign-up never creates a supervisor: that role still
// comes only from `npm run seed:staff`.
authRouter.post('/signup', async (req, res, next) => {
  try {
    const asStaff = req.body?.role === 'staff';
    const name = text(req.body?.name);
    const studentId = asStaff ? '' : text(req.body?.studentId);
    const email = text(req.body?.email).toLowerCase();
    const password = String(req.body?.password ?? '');

    if (asStaff) {
      if (!config.staffSignupCode) {
        throw new HttpError(403, 'Staff sign-up is closed. Ask the help-desk supervisor for an account.');
      }
      // The code is short enough to guess, so guessing has to cost something.
      const key = `staff-code:${req.ip}:${email}`;
      guard(key, res, 'desk access code');
      if (!staffCodeMatches(text(req.body?.staffCode))) {
        attempts.recordFailure(key);
        throw new HttpError(403, 'That desk access code is not right. Check it with the help-desk supervisor.');
      }
      attempts.clear(key);
    }
    if (!name) throw new HttpError(400, 'Name is required.');
    if (!email.includes('@')) throw new HttpError(400, 'A valid email is required.');
    if (password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters.');

    const passwordHash = await bcrypt.hash(password, config.bcryptRounds);
    // Only two outcomes: 'student', or 'staff' after the code check above. Never 'supervisor'.
    const role = asStaff ? 'staff' : 'student';
    const { rows } = await query(
      `INSERT INTO users (name, student_id, email, password_hash, role)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, email, student_id, role`,
      [name, studentId || null, email, passwordHash, role]
    );
    const user = rows[0];
    res.status(201).json({ user: publicUser(user), token: signToken(user) });
  } catch (err) {
    if (err.code === '23505') {
      return next(new HttpError(409, 'An account with this email already exists. Try logging in.'));
    }
    next(err);
  }
});

// POST /api/auth/login — the returned role is the one in the database.
authRouter.post('/login', async (req, res, next) => {
  try {
    const email = text(req.body?.email).toLowerCase();
    const password = String(req.body?.password ?? '');
    if (!email || !password) throw new HttpError(400, 'Email and password are required.');

    const key = `login:${req.ip}:${email}`;
    guard(key, res, 'sign-in');

    const { rows } = await query(
      'SELECT id, name, email, student_id, role, password_hash FROM users WHERE email = $1',
      [email]
    );
    const user = rows[0];
    // Same message for "no such account" and "wrong password": do not confirm which emails exist.
    const ok = user && (await bcrypt.compare(password, user.password_hash));
    if (!ok) {
      attempts.recordFailure(key);
      throw new HttpError(401, 'Email or password is incorrect.');
    }
    attempts.clear(key);

    res.json({ user: publicUser(user), token: signToken(user) });
  } catch (err) {
    next(err);
  }
});

// GET /api/auth/me — lets the frontend check a stored session.
authRouter.get('/me', requireAuth(), (req, res) => {
  res.json({ user: publicUser(req.user) });
});
