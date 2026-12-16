import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import crypto from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../../..');

// Load .env from project root or server folder if present (never required)
dotenv.config({ path: path.join(rootDir, '.env') });
dotenv.config({ path: path.join(rootDir, 'server', '.env') });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('0.0.0.0'),
  SQLITE_DB_PATH: z.string().default(path.join(rootDir, 'data', 'sentinelops.db')),
  DATABASE_URL: z.string().optional(),
  SESSION_SECRET: z.string().default('sentinelops-ephemeral-' + crypto.randomBytes(24).toString('hex')),
  OPENAI_API_KEY: z.string().optional().default(''),
  OPENAI_BASE_URL: z.string().optional().default(''),
  MODEL_LUNA: z.string().default('gpt-5.6-luna'),
  MODEL_TERRA: z.string().default('gpt-5.6-terra'),
  MODEL_SOL: z.string().default('gpt-5.6-sol'),
  EFFORT_LUNA: z.enum(['none', 'low', 'medium', 'high']).default('low'),
  EFFORT_TERRA: z.enum(['none', 'low', 'medium', 'high']).default('medium'),
  EFFORT_SOL: z.enum(['none', 'low', 'medium', 'high']).default('high'),
  ENABLE_DEMO_LOGIN: z
    .string()
    .default('true')
    .transform((v) => v.toLowerCase() !== 'false'),
  CORS_ORIGIN: z.string().default('*'),
  DEMO_WEBHOOK_SECRET: z.string().default('whsec_sentinel_demo_rotate_in_production'),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const resolvedDbPath = path.isAbsolute(parsed.data.SQLITE_DB_PATH)
  ? parsed.data.SQLITE_DB_PATH
  : path.resolve(path.join(rootDir, 'server'), parsed.data.SQLITE_DB_PATH);

export const env = {
  ...parsed.data,
  ROOT_DIR: rootDir,
  RESOLVED_DB_PATH: resolvedDbPath,
};

/**
 * Per-workspace in-memory runtime BYOK store for testing live OpenAI calls in a running session
 * WITHOUT ever writing the API key to disk, SQLite, logs, or workspace snapshots,
 * and without leaking or overwriting another tenant's key.
 */
const runtimeOpenAiKeys = new Map<string, string>();
const DEFAULT_KEY_SLOT = '__default__';

export function getActiveOpenAiKey(workspaceId?: string): { key: string | null; source: 'runtime' | 'env' | 'none' } {
  const slot = workspaceId || DEFAULT_KEY_SLOT;
  const scoped = runtimeOpenAiKeys.get(slot);
  if (scoped && scoped.trim().length > 0) {
    return { key: scoped.trim(), source: 'runtime' };
  }
  if (env.OPENAI_API_KEY && env.OPENAI_API_KEY.trim().length > 0) {
    return { key: env.OPENAI_API_KEY.trim(), source: 'env' };
  }
  return { key: null, source: 'none' };
}

export function setRuntimeOpenAiKey(key: string | null, workspaceId?: string): void {
  const slot = workspaceId || DEFAULT_KEY_SLOT;
  if (key && key.trim().length > 0) {
    runtimeOpenAiKeys.set(slot, key.trim());
  } else {
    runtimeOpenAiKeys.delete(slot);
  }
}

export function maskSecret(value: string | null): string | null {
  if (!value) return null;
  if (value.length <= 12) return '••••••••';
  return `${value.slice(0, 7)}••••••${value.slice(-4)}`;
}
