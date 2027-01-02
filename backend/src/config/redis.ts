import { Redis } from 'ioredis';
import { getRedisConnectionConfig } from '../modules/imports/redisConfig.js';

/**
 * Creates a dedicated ioredis connection configured for BullMQ
 * (maxRetriesPerRequest: null, optional TLS/password, and REDIS_URL support).
 */
export function createRedisConnection(env: NodeJS.ProcessEnv = process.env): Redis {
  const cfg = getRedisConnectionConfig(env);
  if (cfg.url) {
    return new Redis(cfg.url, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    });
  }

  return new Redis({
    host: cfg.host,
    port: cfg.port,
    password: cfg.password,
    tls: cfg.tls ? {} : undefined,
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
  });
}
