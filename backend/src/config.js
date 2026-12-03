import 'dotenv/config';

// Blank counts as missing: `DATABASE_URL=` in a .env file is a mistake, not a value.
const read = (name) => {
  const value = process.env[name];
  return value === undefined || value.trim() === '' ? undefined : value;
};

export const config = {
  port: Number(read('PORT') ?? 3000),
  databaseUrl: read('DATABASE_URL'),
  jwtSecret: read('JWT_SECRET'),
  jwtExpiresIn: read('JWT_EXPIRES_IN') ?? '12h',
  bcryptRounds: Number(read('BCRYPT_ROUNDS') ?? 10),
  // Desk access code a supervisor shares with new staff. Unset = staff sign-up is closed.
  staffSignupCode: read('STAFF_SIGNUP_CODE'),
  // Failed sign-in attempts allowed before the key is locked for a while.
  authMaxAttempts: Number(read('AUTH_MAX_ATTEMPTS') ?? 8),
  authLockMinutes: Number(read('AUTH_LOCK_MINUTES') ?? 15),
  // Behind Render's proxy, the client address is in X-Forwarded-For. Locally there
  // is no proxy, so trusting it would let a client pick its own address.
  trustProxy: Number(read('TRUST_PROXY') ?? 0),
};

/**
 * Every problem with the required settings, by variable NAME only.
 * Never put a value in these messages: DATABASE_URL holds the password, JWT_SECRET is a secret.
 */
export function checkConfig(env = process.env) {
  const get = (name) => (env[name] === undefined || env[name].trim() === '' ? undefined : env[name]);
  const problems = [];

  for (const name of ['DATABASE_URL', 'JWT_SECRET']) {
    if (!get(name)) problems.push(`${name} is missing`);
  }
  const url = get('DATABASE_URL');
  if (url && !/^postgres(ql)?:\/\//.test(url)) {
    problems.push('DATABASE_URL must start with postgres:// or postgresql://');
  }
  const secret = get('JWT_SECRET');
  if (secret && secret.length < 32) problems.push('JWT_SECRET must be at least 32 characters');

  const port = get('PORT');
  if (port !== undefined && !(Number.isInteger(Number(port)) && Number(port) > 0 && Number(port) < 65536)) {
    problems.push('PORT must be a whole number between 1 and 65535');
  }
  const code = get('STAFF_SIGNUP_CODE');
  if (code && code.length < 8) problems.push('STAFF_SIGNUP_CODE must be at least 8 characters');
  const attempts = get('AUTH_MAX_ATTEMPTS');
  if (attempts !== undefined && !(Number.isInteger(Number(attempts)) && Number(attempts) >= 1)) {
    problems.push('AUTH_MAX_ATTEMPTS must be a whole number of 1 or more');
  }
  const lockMinutes = get('AUTH_LOCK_MINUTES');
  if (lockMinutes !== undefined && !(Number.isInteger(Number(lockMinutes)) && Number(lockMinutes) >= 1)) {
    problems.push('AUTH_LOCK_MINUTES must be a whole number of 1 or more');
  }
  for (const name of ['BCRYPT_ROUNDS']) {
    const v = get(name);
    if (v !== undefined && !(Number.isInteger(Number(v)) && Number(v) >= 4 && Number(v) <= 15)) {
      problems.push(`${name} must be a whole number between 4 and 15`);
    }
  }
  return problems;
}

/** Runs before the server listens (and before any script touches the database). Refuses to start. */
export function assertConfig() {
  const problems = checkConfig();
  if (problems.length === 0) return;
  for (const p of problems) console.error(`startup check failed: ${p}`);
  console.error('Not starting. Set the variable(s) above (see .env.example) and start again.');
  process.exit(1);
}
