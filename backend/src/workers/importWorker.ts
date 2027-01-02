import { prisma } from '../config/prisma.js';
import { createImportWorker } from '../modules/imports/bullmqQueue.js';

const managed = createImportWorker();
console.log('StockRoom BullMQ import worker started');

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}; shutting down import worker gracefully...`);
  try {
    await managed.close();
    await prisma.$disconnect();
    process.exit(0);
  } catch (err) {
    console.error('Error during import worker shutdown:', err);
    process.exit(1);
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
