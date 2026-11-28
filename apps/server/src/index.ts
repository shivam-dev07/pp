import 'dotenv/config';

import { buildApp } from './app.js';
import { loadEnv } from './config/env.js';

async function main() {
  const env = loadEnv();
  const { app, ctx, close } = await buildApp({ env });

  await app.listen({ port: env.PORT, host: env.HOST });
  ctx.ready = true;
  app.log.info({ port: env.PORT, host: env.HOST, env: env.NODE_ENV }, 'party server listening');

  const shutdown = (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    close()
      .then(() => process.exit(0))
      .catch((error: unknown) => {
        app.log.error({ err: error }, 'shutdown failed');
        process.exit(1);
      });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  // Unhandled errors must be loud and fatal: silence hides corruption (Section P10).
  process.on('unhandledRejection', (reason) => {
    app.log.fatal({ err: reason }, 'unhandled rejection');
    shutdown('unhandledRejection');
  });
  process.on('uncaughtException', (error) => {
    app.log.fatal({ err: error }, 'uncaught exception');
    shutdown('uncaughtException');
  });
}

main().catch((error: unknown) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});
