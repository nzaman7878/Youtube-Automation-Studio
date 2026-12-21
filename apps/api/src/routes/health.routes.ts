import { Router } from 'express';
import {
  getHealthStatus,
  getLivenessProbe,
  getPrometheusMetrics,
  getReadinessProbe,
} from '../controllers/health.controller.js';

const router = Router();

router.get('/', getHealthStatus);
router.get('/live', getLivenessProbe);
router.get('/ready', getReadinessProbe);
router.get('/metrics', getPrometheusMetrics);

export default router;
