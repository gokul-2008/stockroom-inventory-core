export const IMPORT_QUEUE_NAME = 'stock-import';

export interface RedisConnectionConfig {
  host: string;
  port: number;
  password?: string;
  tls: boolean;
  url?: string;
  maxRetriesPerRequest: null;
}

export interface ImportQueueJobOptions {
  attempts: number;
  backoff: {
    type: 'exponential';
    delayMs: number;
  };
  removeOnComplete: boolean;
  removeOnFail: boolean;
}

export const DEFAULT_IMPORT_JOB_OPTIONS: ImportQueueJobOptions = {
  attempts: 3,
  backoff: {
    type: 'exponential',
    delayMs: 1000,
  },
  removeOnComplete: false,
  removeOnFail: false,
};

export function getRedisConnectionConfig(
  env: NodeJS.ProcessEnv = process.env,
): RedisConnectionConfig {
  const rawUrl = env.REDIS_URL?.trim();
  if (rawUrl) {
    const parsed = new URL(rawUrl);
    return {
      host: parsed.hostname || '127.0.0.1',
      port: parsed.port ? Number.parseInt(parsed.port, 10) : 6379,
      password: parsed.password || undefined,
      tls: parsed.protocol === 'rediss:',
      url: rawUrl,
      maxRetriesPerRequest: null,
    };
  }

  const host = env.REDIS_HOST?.trim() || '127.0.0.1';
  const port = env.REDIS_PORT ? Number.parseInt(env.REDIS_PORT, 10) : 6379;
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid REDIS_PORT: "${env.REDIS_PORT}"`);
  }

  return {
    host,
    port,
    password: env.REDIS_PASSWORD?.trim() || undefined,
    tls: env.REDIS_TLS === 'true',
    maxRetriesPerRequest: null,
  };
}
