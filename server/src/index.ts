import http from 'node:http';
import { env, getActiveOpenAiKey } from './config/env.js';
import { runMigrations } from './db/migrate.js';
import { seedIfEmpty } from './db/seed.js';
import { closeDb } from './db/connection.js';
import { createApp } from './app.js';
import { workerService } from './services/workerService.js';
import { sseHub } from './events/sseHub.js';
import { logger } from './utils/logger.js';

function main() {
  runMigrations();
  seedIfEmpty();
  workerService.start();

  const app = createApp();
  const server = http.createServer(app);

  server.listen(env.PORT, env.HOST, () => {
    const keyInfo = getActiveOpenAiKey();
    logger.info('SentinelOps server listening', {
      host: env.HOST,
      port: env.PORT,
      env: env.NODE_ENV,
      aiMode: keyInfo.key ? 'live' : 'demo',
      aiKeySource: keyInfo.source,
    });
  });

  const shutdown = (signal: string) => {
    logger.info('Graceful shutdown initiated', { signal });
    workerService.stop();
    sseHub.closeAll();
    server.close(() => {
      closeDb();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 5000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main();
