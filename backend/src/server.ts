// Roberto C Kakui
import express from 'express';
import { prisma } from './config/prisma.js';
import { adminRouter } from './modules/admin/routes.js';
import { authRouter } from './modules/auth/routes.js';
import { authenticate } from './middleware/auth.js';
import { countsRouter } from './modules/counts/routes.js';
import { importsLifecycle, importsRouter } from './modules/imports/routes.js';
import { itemsRouter } from './modules/items/routes.js';
import { ledgerRouter } from './modules/ledger/routes.js';
import { organisationRouter } from './modules/organisation/routes.js';
import { receivingRouter } from './modules/receiving/routes.js';
import { serviceReturnsRouter } from './modules/service-returns/routes.js';
import { transfersRouter } from './modules/transfers/routes.js';
import { errorHandler } from './utils/errors.js';

export function createApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Login is public, so it is mounted before the authentication middleware.
  app.use('/api/auth', authRouter);
  app.use('/api', authenticate);
  app.use('/api/admin', adminRouter);
  app.use('/api/organisation', organisationRouter);
  app.use('/api/items', itemsRouter);
  app.use('/api/imports', importsRouter);
  app.use('/api/ledger', ledgerRouter);
  app.use('/api/v1', receivingRouter);
  app.use('/api/transfers', transfersRouter);
  app.use('/api/counts', countsRouter);
  app.use('/api/service-returns', serviceReturnsRouter);

  app.use(errorHandler);
  return app;
}

if (process.env.NODE_ENV !== 'test') {
  const port = Number(process.env.PORT ?? 4000);
  const server = createApp().listen(port, () => {
    console.log(`StockRoom backend running on http://localhost:${port}`);
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}; shutting down StockRoom backend...`);
    try {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      await importsLifecycle.close();
      await prisma.$disconnect();
      process.exit(0);
    } catch (err) {
      console.error('Error during backend shutdown:', err);
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}
