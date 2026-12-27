import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { prisma } from '../../config/prisma.js';
import { canAccessLocation, requireRole } from '../../middleware/auth.js';
import { forbidden, notFound, validationError } from '../../utils/errors.js';
import { param } from '../../utils/params.js';
import { BullMQImportDispatcher } from './bullmqQueue.js';
import { computeFileHash } from './loader.js';
import { parseStockWorkbookBuffer } from './parser.js';
import { PrismaImportRepository } from './repository.js';
import { QUANTITY_COLUMNS, type QuantityColumn } from './types.js';

export const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMPORT_FILE_BYTES },
});

const locationMapSchema = z
  .object(
    Object.fromEntries(QUANTITY_COLUMNS.map((col) => [col, z.string().min(1).optional()])) as Record<
      QuantityColumn,
      z.ZodOptional<z.ZodString>
    >,
  )
  .strict();

const createImportBodySchema = z.object({
  locationMap: z.union([z.string(), locationMapSchema]),
  allowReimport: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .optional()
    .transform((v) => v === true || v === 'true'),
  reimportOfJobId: z.string().min(1).optional(),
});

export interface ImportsRouterDeps {
  repo?: PrismaImportRepository;
  dispatchJob?: (data: {
    importJobId: string;
    tenantId: string;
    fileHash: string;
    dispatchGeneration: number;
  }) => Promise<boolean>;
}

export interface ImportsRouterHandle {
  router: Router;
  close: () => Promise<void>;
}

export function createImportsRouterWithLifecycle(deps: ImportsRouterDeps = {}): ImportsRouterHandle {
  const router = Router();
  const repo = deps.repo ?? new PrismaImportRepository();

  let lazyDispatcher: BullMQImportDispatcher | null = null;
  let closed = false;
  const dispatchJob =
    deps.dispatchJob ??
    (async (data) => {
      if (closed) return false;
      if (!lazyDispatcher) {
        lazyDispatcher = new BullMQImportDispatcher(repo);
      }
      return lazyDispatcher.enqueueJob(data);
    });

  router.post(
    '/',
    requireRole('ADMIN', 'WAREHOUSE_MANAGER'),
    upload.single('file'),
    async (req, res) => {
      if (!req.file) {
        throw validationError({ file: ['Workbook file (.xlsx) is required'] });
      }

      const parsedBody = createImportBodySchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        throw validationError(parsedBody.error.flatten());
      }

      let rawMap: unknown = parsedBody.data.locationMap;
      if (typeof rawMap === 'string') {
        try {
          rawMap = JSON.parse(rawMap);
        } catch {
          throw validationError({ locationMap: ['locationMap must be valid JSON'] });
        }
      }

      const parsedMap = locationMapSchema.safeParse(rawMap);
      if (!parsedMap.success) {
        throw validationError(parsedMap.error.flatten());
      }

      const user = req.user!;
      const locationMap = parsedMap.data as Partial<Record<QuantityColumn, string>>;
      const mappedIds = [...new Set(Object.values(locationMap).filter((id): id is string => Boolean(id)))];

      if (mappedIds.length > 0) {
        const locations = await prisma.location.findMany({
          where: { tenantId: user.tenantId, id: { in: mappedIds } },
          select: { id: true },
        });
        const foundIds = new Set(locations.map((l) => l.id));
        for (const locId of mappedIds) {
          if (!foundIds.has(locId)) throw notFound('Location');
          if (!canAccessLocation(user, locId)) throw forbidden('No access to mapped location');
        }
      }

      // Validate workbook structure & count rows synchronously before persisting ImportJob
      const validationReport = parseStockWorkbookBuffer(req.file.buffer);
      const fileHash = computeFileHash(req.file.buffer);

      const job = await repo.createJob({
        tenantId: user.tenantId,
        uploadedById: user.id,
        fileHash,
        originalFilename: req.file.originalname || 'stock-import.xlsx',
        workbookData: req.file.buffer,
        locationMap,
        totalRows: validationReport.totalRows,
        allowReimport: parsedBody.data.allowReimport,
        reimportOfJobId: parsedBody.data.reimportOfJobId,
      });

      // Best-effort immediate dispatch; if Redis is unavailable, job remains QUEUED in PostgreSQL
      // and the outbox dispatcher will enqueue it once Redis recovers.
      void dispatchJob({
        importJobId: job.id,
        tenantId: job.tenantId,
        fileHash: job.fileHash,
        dispatchGeneration: job.dispatchGeneration,
      });

      res.status(202).json({
        id: job.id,
        status: job.status,
        fileHash: job.fileHash,
        originalFilename: job.originalFilename,
        reimportOfJobId: job.reimportOfJobId,
        totalRows: job.totalRows,
        createdAt: job.createdAt,
      });
    },
  );

  router.get(
    '/:id',
    requireRole('ADMIN', 'WAREHOUSE_MANAGER', 'READ_ONLY'),
    async (req, res) => {
      const job = await repo.getJobForTenant(req.user!.tenantId, param(req.params.id));
      res.json(job);
    },
  );

  const close = async () => {
    if (closed) return;
    closed = true;
    const dispatcherToClose = lazyDispatcher;
    lazyDispatcher = null;
    if (dispatcherToClose) {
      await dispatcherToClose.close();
    }
  };

  return { router, close };
}

export function createImportsRouter(deps: ImportsRouterDeps = {}): Router {
  return createImportsRouterWithLifecycle(deps).router;
}

export const importsLifecycle = createImportsRouterWithLifecycle();
export const importsRouter = importsLifecycle.router;
