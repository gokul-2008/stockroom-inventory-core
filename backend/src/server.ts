// Roberto C Kakui
import express from 'express';
import { adminRouter } from './modules/admin/routes.js';
import { authRouter } from './modules/auth/routes.js';
import { authenticate } from './middleware/auth.js';
import { countsRouter } from './modules/counts/routes.js';
import { itemsRouter } from './modules/items/routes.js';
import { ledgerRouter } from './modules/ledger/routes.js';
import { organisationRouter } from './modules/organisation/routes.js';
import { serialsRouter } from './modules/serials/routes.js';
import { serviceReturnsRouter } from './modules/service-returns/routes.js';
import { transfersRouter } from './modules/transfers/routes.js';
import { productsV1Router } from './modules/v1/products.js';
import { stockV1Router } from './modules/v1/stock.js';
import { errorHandler } from './utils/errors.js';

export function createApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // /api/v1/health is one of the fixed addresses of the BRD (Annexure A.3).
  app.get(['/health', '/api/v1/health'], (_req, res) => {
    res.json({ ok: true });
  });

  // Login is public, so it is mounted before the authentication middleware.
  app.use(['/api/auth', '/api/v1/auth'], authRouter);
  app.use('/api', authenticate);
  app.use('/api/admin', adminRouter);
  app.use('/api/organisation', organisationRouter);
  app.use('/api/items', itemsRouter);
  app.use('/api/ledger', ledgerRouter);
  app.use(['/api/transfers', '/api/v1/transfers'], transfersRouter);
  app.use(['/api/counts', '/api/v1/counts'], countsRouter);
  app.use('/api/v1/products', productsV1Router);
  app.use('/api/v1/stock', stockV1Router);
  app.use('/api/service-returns', serviceReturnsRouter);
  app.use('/api/serials', serialsRouter);

  app.use(errorHandler);
  return app;
}

if (process.env.NODE_ENV !== 'test') {
  const port = Number(process.env.PORT ?? 4000);
  createApp().listen(port, () => {
    console.log(`StockRoom backend running on http://localhost:${port}`);
  });
}
