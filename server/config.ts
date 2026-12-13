import crypto from 'node:crypto';
import path from 'node:path';
import dotenv from 'dotenv';

dotenv.config();

function parsePositiveInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed) || Number.isNaN(parsed)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, parsed));
}

export const isProduction = process.env.NODE_ENV === 'production';

export const PORT = parsePositiveInt(process.env.PORT, 3000, 1, 65535);

export const SQLITE_DB_PATH = path.resolve(
  process.cwd(),
  process.env.SQLITE_DB_PATH?.trim() || './data/boardroom.db'
);

export const GEMINI_MODEL = process.env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen';

export const DEFAULT_MAX_MODEL_CALLS_PER_MEETING = parsePositiveInt(
  process.env.DEFAULT_MAX_MODEL_CALLS_PER_MEETING,
  25,
  1,
  200
);

export const HARD_MAX_MODEL_CALLS_CAP = parsePositiveInt(
  process.env.HARD_MAX_MODEL_CALLS_CAP,
  50,
  1,
  500
);

export const DEFAULT_MAX_RESPONSE_WORDS = parsePositiveInt(
  process.env.DEFAULT_MAX_RESPONSE_WORDS,
  180,
  40,
  600
);

export const ALLOW_INSECURE_LOCAL_HTTP =
  process.env.ALLOW_INSECURE_LOCAL_HTTP?.trim().toLowerCase() === 'true';

export const CHAIRMAN_USERNAME_ENV = process.env.CHAIRMAN_USERNAME?.trim() || '';
export const CHAIRMAN_PASSWORD_ENV = process.env.CHAIRMAN_PASSWORD || '';
export const CHAIRMAN_PASSWORD_HASH_ENV = process.env.CHAIRMAN_PASSWORD_HASH?.trim() || '';

const envSessionSecret = process.env.SESSION_SECRET?.trim() || '';

export function validateProductionConfig(): void {
  if (!isProduction) {
    return;
  }
  const missing: string[] = [];
  if (!CHAIRMAN_USERNAME_ENV) {
    missing.push('CHAIRMAN_USERNAME');
  }
  if (!CHAIRMAN_PASSWORD_ENV && !CHAIRMAN_PASSWORD_HASH_ENV) {
    missing.push('CHAIRMAN_PASSWORD (or CHAIRMAN_PASSWORD_HASH)');
  }
  if (!envSessionSecret || envSessionSecret.length < 32) {
    missing.push('SESSION_SECRET (minimum 32 characters)');
  }
  if (missing.length > 0) {
    console.error(
      `[Startup Error] Production mode requires secure authentication configuration. Missing or invalid: ${missing.join(', ')}. Refusing to start without safe credentials.`
    );
    process.exit(1);
  }
}

// In non-production preview, fall back to an ephemeral in-memory signing secret if SESSION_SECRET is unset.
export const SESSION_SIGNING_SECRET: string =
  envSessionSecret || crypto.randomBytes(32).toString('hex');

export function getGeminiApiKey(): string | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return key;
}
