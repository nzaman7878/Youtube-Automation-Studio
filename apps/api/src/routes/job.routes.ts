import { Router, type RequestHandler } from 'express';
import {
  CancelJobRequestSchema,
  CreateScheduledTaskRequestSchema,
  DiscardDlqRequestSchema,
  ListDlqQuerySchema,
  ListJobsQuerySchema,
  ListScheduledTasksQuerySchema,
  ManualRetryJobRequestSchema,
  ObservabilityQuerySchema,
  Permission,
  RealtimeStreamQuerySchema,
  ReplayDlqRequestSchema,
  SeedSchedulesRequestSchema,
  TriggerScheduleRequestSchema,
  UpdateScheduledTaskRequestSchema,
} from '@yt-studio/shared';
import {
  JobDashboardController,
  jobDashboardController,
} from '../controllers/job-dashboard.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { requirePermission } from '../middlewares/rbac.middleware.js';
import { validateBody, validateQuery } from '../middlewares/validate.middleware.js';
import { requireWorkspaceMember } from '../middlewares/workspace.middleware.js';

export function createJobsRouter(
  controller: JobDashboardController = jobDashboardController,
  workspaceMemberGuard: RequestHandler = requireWorkspaceMember,
): Router {
  const router = Router();

  // Realtime SSE stream (registered before `/:jobId`)
  router.get(
    '/events',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    validateQuery(RealtimeStreamQuerySchema),
    controller.streamEvents,
  );

  // Dashboard metrics & queue topology (registered before `/:jobId`)
  router.get(
    '/summary',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    controller.getSummary,
  );

  router.get(
    '/observability',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    validateQuery(ObservabilityQuerySchema),
    controller.getObservability,
  );

  router.get(
    '/metrics',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    validateQuery(ObservabilityQuerySchema),
    controller.getPrometheusMetrics,
  );

  router.get(
    '/queues',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    controller.listQueues,
  );

  // Dead-letter queue (DLQ) endpoints
  router.get(
    '/dlq',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    validateQuery(ListDlqQuerySchema),
    controller.listDlq,
  );

  router.get(
    '/dlq/:dlqId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    controller.getDlqEntry,
  );

  router.post(
    '/dlq/:dlqId/replay',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(ReplayDlqRequestSchema),
    controller.replayDlqEntry,
  );

  router.post(
    '/dlq/:dlqId/discard',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(DiscardDlqRequestSchema),
    controller.discardDlqEntry,
  );

  // Cron schedule endpoints
  router.get(
    '/schedules',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    validateQuery(ListScheduledTasksQuerySchema),
    controller.listSchedules,
  );

  router.post(
    '/schedules/seed-defaults',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(SeedSchedulesRequestSchema),
    controller.seedSchedules,
  );

  router.get(
    '/schedules/:scheduleId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    controller.getSchedule,
  );

  router.post(
    '/schedules',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(CreateScheduledTaskRequestSchema),
    controller.createSchedule,
  );

  router.patch(
    '/schedules/:scheduleId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(UpdateScheduledTaskRequestSchema),
    controller.updateSchedule,
  );

  router.post(
    '/schedules/:scheduleId/trigger',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(TriggerScheduleRequestSchema),
    controller.triggerSchedule,
  );

  router.delete(
    '/schedules/:scheduleId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    controller.deleteSchedule,
  );

  // Job listing & control endpoints
  router.get(
    '/',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    validateQuery(ListJobsQuerySchema),
    controller.listJobs,
  );

  router.get(
    '/:jobId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    controller.getJob,
  );

  router.get(
    '/:jobId/events',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    validateQuery(RealtimeStreamQuerySchema),
    controller.streamJobEvents,
  );

  router.post(
    '/:jobId/retry',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(ManualRetryJobRequestSchema),
    controller.retryJob,
  );

  router.post(
    '/:jobId/cancel',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(CancelJobRequestSchema),
    controller.cancelJob,
  );

  return router;
}

export default createJobsRouter();
