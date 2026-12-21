import { Router } from 'express';
import healthRoutes from './health.routes.js';
import authRoutes from './auth.routes.js';
import workspaceRoutes from './workspace.routes.js';
import youtubeRoutes from './youtube.routes.js';
import videoRoutes from './video.routes.js';
import { assetRoutes } from './asset.routes.js';
import { commentRoutes } from './comment.routes.js';
import { analyticsRoutes } from './analytics.routes.js';
import { abTestRoutes } from './ab-test.routes.js';
import { competitorRoutes } from './competitor.routes.js';
import { notificationRoutes } from './notification.routes.js';
import { settingsRoutes } from './settings.routes.js';
import { reportRoutes } from './report.routes.js';
import { billingRoutes } from './billing.routes.js';
import { mcpAuthRoutes, publicApiRoutes } from './public.routes.js';
import playlistRoutes from './playlist.routes.js';
import jobRoutes from './job.routes.js';
import aiRoutes from './ai.routes.js';
import n8nRoutes from './n8n.routes.js';
import { config } from '../config.js';
import { BadRequestError, QuotaExceededError } from '../errors/app-error.js';
import { z } from 'zod';

const router = Router();

router.use('/health', healthRoutes);
router.use('/auth', authRoutes);
router.use('/workspaces', workspaceRoutes);
router.use('/youtube', youtubeRoutes);
router.use('/videos', videoRoutes);
router.use('/assets', assetRoutes);
router.use('/comments', commentRoutes);
router.use('/analytics', analyticsRoutes);
router.use('/ab-tests', abTestRoutes);
router.use('/competitors', competitorRoutes);
router.use('/notifications', notificationRoutes);
router.use('/settings', settingsRoutes);
router.use('/reports', reportRoutes);
router.use('/billing', billingRoutes);
router.use('/public', publicApiRoutes);
router.use('/mcp', mcpAuthRoutes);
router.use('/playlists', playlistRoutes);
router.use('/jobs', jobRoutes);
router.use('/ai', aiRoutes);
router.use('/n8n', n8nRoutes);

// Test routes enabled exclusively in test environment for error middleware verification
if (config.NODE_ENV === 'test') {
  router.get('/test/app-error', (_req, _res, next) => {
    next(new BadRequestError('Invalid query parameters provided', { field: 'filter' }));
  });

  router.get('/test/quota-error', (_req, _res, next) => {
    next(new QuotaExceededError());
  });

  router.get('/test/unhandled-error', () => {
    throw new Error('Database connection unexpectedly dropped');
  });

  router.post('/test/zod-validation', (req, res, next) => {
    try {
      const schema = z.object({
        email: z.string().email(),
        channelName: z.string().min(3),
      });
      const validated = schema.parse(req.body);
      res.json({ success: true, data: validated });
    } catch (err) {
      next(err);
    }
  });
}

export default router;
