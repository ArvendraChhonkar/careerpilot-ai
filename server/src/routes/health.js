import { Router } from 'express';
import { safeErrorDiagnostic } from '../utils/error-diagnostics.js';

export function createHealthRouter({ checkDatabase, logger } = {}) {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.status(200).json({ success: true, data: { status: 'ok' } });
  });

  router.get('/ready', async (_req, res) => {
    try {
      await checkDatabase();
      return res.status(200).json({ success: true, data: { status: 'ready' } });
    } catch (error) {
      logger?.warn(safeErrorDiagnostic(error), 'Readiness check failed');
      return res.status(503).json({
        success: false,
        error: { code: 'SERVICE_UNAVAILABLE', message: 'A required service is unavailable.' },
      });
    }
  });

  return router;
}
