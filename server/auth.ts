import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import {
  ALLOW_INSECURE_LOCAL_HTTP,
  CHAIRMAN_PASSWORD_ENV,
  CHAIRMAN_PASSWORD_HASH_ENV,
  CHAIRMAN_USERNAME_ENV,
  SESSION_SIGNING_SECRET,
  isProduction,
} from './config.ts';
import { getClaimedCredential, saveClaimedCredential } from './db.ts';

const COOKIE_NAME = 'boardroom_session';
const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours

interface SessionPayload {
  sub: string;
  iat: number;
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  chairmanUser?: string;
}

function sha256Buffer(input: string): Buffer {
  return crypto.createHash('sha256').update(input, 'utf8').digest();
}

export function constantTimeEqualStrings(a: string, b: string): boolean {
  return crypto.timingSafeEqual(sha256Buffer(a), sha256Buffer(b));
}

export function hashPasswordScrypt(password: string, saltHex?: string): { hash: string; salt: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyScryptPassword(password: string, saltHex: string, expectedHashHex: string): boolean {
  try {
    const derived = crypto.scryptSync(password, saltHex, 64);
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function verifyEnvScryptHash(password: string, encodedHash: string): boolean {
  // Expected format: scrypt$<saltHex>$<hashHex>
  const parts = encodedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  return verifyScryptPassword(password, parts[1], parts[2]);
}

export function getAuthStatus(): {
  setupRequired: boolean;
  authSource: 'env' | 'claimed_local' | 'unconfigured';
} {
  const hasEnvAuth = Boolean(
    CHAIRMAN_USERNAME_ENV && (CHAIRMAN_PASSWORD_ENV || CHAIRMAN_PASSWORD_HASH_ENV)
  );
  if (hasEnvAuth) {
    return { setupRequired: false, authSource: 'env' };
  }
  const claimed = getClaimedCredential();
  if (claimed) {
    return { setupRequired: false, authSource: 'claimed_local' };
  }
  return { setupRequired: !isProduction, authSource: 'unconfigured' };
}

export function verifyChairmanCredentials(username: string, password: string): {
  valid: boolean;
  canonicalUsername: string | null;
} {
  const trimmedUser = username.trim();
  if (!trimmedUser || !password) {
    return { valid: false, canonicalUsername: null };
  }

  // Env credentials always take precedence when configured.
  if (CHAIRMAN_USERNAME_ENV && (CHAIRMAN_PASSWORD_ENV || CHAIRMAN_PASSWORD_HASH_ENV)) {
    const userOk = constantTimeEqualStrings(trimmedUser, CHAIRMAN_USERNAME_ENV);
    let passOk = false;
    if (CHAIRMAN_PASSWORD_HASH_ENV) {
      passOk = verifyEnvScryptHash(password, CHAIRMAN_PASSWORD_HASH_ENV);
    } else if (CHAIRMAN_PASSWORD_ENV) {
      passOk = constantTimeEqualStrings(password, CHAIRMAN_PASSWORD_ENV);
    }
    return {
      valid: userOk && passOk,
      canonicalUsername: userOk && passOk ? CHAIRMAN_USERNAME_ENV : null,
    };
  }

  // In non-production preview, fall back to one-time claimed credential stored in SQLite.
  if (!isProduction) {
    const claimed = getClaimedCredential();
    if (claimed) {
      const userOk = constantTimeEqualStrings(trimmedUser, claimed.username);
      const passOk = verifyScryptPassword(password, claimed.salt, claimed.passwordHash);
      return {
        valid: userOk && passOk,
        canonicalUsername: userOk && passOk ? claimed.username : null,
      };
    }
  }

  return { valid: false, canonicalUsername: null };
}

export function claimInitialChairmanCredential(
  username: string,
  password: string
): { ok: boolean; error?: string } {
  if (isProduction) {
    return {
      ok: false,
      error: 'First-run UI setup is disabled in production. Configure CHAIRMAN_USERNAME and CHAIRMAN_PASSWORD in environment variables.',
    };
  }
  if (CHAIRMAN_USERNAME_ENV && (CHAIRMAN_PASSWORD_ENV || CHAIRMAN_PASSWORD_HASH_ENV)) {
    return {
      ok: false,
      error: 'Environment credentials are already configured on the server.',
    };
  }
  const existing = getClaimedCredential();
  if (existing) {
    return {
      ok: false,
      error: 'Chairman credentials have already been claimed. Please sign in.',
    };
  }

  const cleanUser = username.trim();
  if (cleanUser.length < 3 || cleanUser.length > 64) {
    return { ok: false, error: 'Username must be between 3 and 64 characters.' };
  }
  if (password.length < 10 || password.length > 128) {
    return { ok: false, error: 'Password must be at least 10 characters long.' };
  }

  const { hash, salt } = hashPasswordScrypt(password);
  const saved = saveClaimedCredential(cleanUser, hash, salt);
  if (!saved) {
    return { ok: false, error: 'Chairman credentials have already been claimed.' };
  }
  return { ok: true };
}

function signSessionToken(payload: SessionPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.sub || typeof parsed.exp !== 'number') return null;
    if (Math.floor(Date.now() / 1000) >= parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

export function isRequestHttps(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.get('x-forwarded-proto');
  if (!proto) return false;
  return proto.split(',')[0].trim().toLowerCase() === 'https';
}

export function issueSessionCookie(req: Request, res: Response, username: string): void {
  const now = Math.floor(Date.now() / 1000);
  const token = signSessionToken({
    sub: username,
    iat: now,
    exp: now + SESSION_TTL_SECONDS,
  });

  const https = isRequestHttps(req);
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];

  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }

  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const https = isRequestHttps(req);
  const parts = [`${COOKIE_NAME}=`, 'HttpOnly', 'Path=/', 'Max-Age=0'];
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function getAuthenticatedUser(req: Request): string | null {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[COOKIE_NAME];
  if (!token) return null;
  const payload = verifySessionToken(token);
  return payload?.sub ?? null;
}

export function enforceHttpsInProduction(req: Request, res: Response, next: NextFunction): void {
  if (!isProduction || ALLOW_INSECURE_LOCAL_HTTP) {
    next();
    return;
  }
  // Allow container healthchecks on loopback only for GET /api/health
  if (req.path === '/api/health' && (req.ip === '127.0.0.1' || req.ip === '::1' || req.ip === '::ffff:127.0.0.1')) {
    next();
    return;
  }
  if (!isRequestHttps(req)) {
    res.status(426).json({
      error: 'HTTPS is required in production deployments. Terminate TLS at your reverse proxy and forward X-Forwarded-Proto: https.',
      code: 'HTTPS_REQUIRED',
    });
    return;
  }
  next();
}

export function verifyCsrfOrigin(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }

  const expectedHost = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim().toLowerCase();
  const origin = req.get('origin');
  const customHeader = req.get('x-requested-with');

  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (expectedHost && originHost === expectedHost) {
        next();
        return;
      }
      res.status(403).json({
        error: 'Cross-origin request rejected.',
        code: 'CSRF_ORIGIN_MISMATCH',
      });
      return;
    } catch {
      res.status(403).json({ error: 'Invalid Origin header.', code: 'CSRF_INVALID_ORIGIN' });
      return;
    }
  }

  // Fallback for non-browser API clients or environments omitting Origin: require custom header.
  if (customHeader === 'XMLHttpRequest') {
    next();
    return;
  }

  res.status(403).json({
    error: 'Missing Origin or X-Requested-With header for state-changing request.',
    code: 'CSRF_HEADER_REQUIRED',
  });
}

export function requireChairmanAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const user = getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({
      error: 'Chairman authentication required.',
      code: 'UNAUTHORIZED',
    });
    return;
  }
  req.chairmanUser = user;
  next();
}
