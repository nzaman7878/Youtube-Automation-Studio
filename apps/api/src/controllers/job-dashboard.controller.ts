import { type NextFunction, type Request, type Response } from 'express';
import {
  parseRealtimeEventFilter,
  type CancelJobInput,
  type CreateScheduledTaskInput,
  type DiscardDlqInput,
  type ListDlqQueryInput,
  type ListJobsQueryInput,
  type ListScheduledTasksQueryInput,
  type ObservabilityQueryInput,
  type RealtimeStreamQueryInput,
  type ReplayDlqInput,
  type SeedSchedulesInput,
  type UpdateScheduledTaskInput,
} from '@yt-studio/shared';
import { BadRequestError, UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { type ValidatedQueryRequest } from '../middlewares/validate.middleware.js';
import {
  deadLetterService,
  type DeadLetterService,
} from '../services/dead-letter.service.js';
import {
  jobDashboardService,
  type JobDashboardService,
} from '../services/job-dashboard.service.js';
import {
  jobLifecycleService,
  type JobLifecycleService,
} from '../services/job-lifecycle.service.js';
import { realtimeService, type RealtimeService } from '../services/realtime.service.js';
import { schedulerService, type SchedulerService } from '../services/scheduler.service.js';
import { sendCreated, sendSuccess } from '../utils/response.js';

function getRequiredParam(req: Request, key: string, label: string): string {
  const raw = req.params[key];
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new BadRequestError(`${label} is required`);
  }
  return raw.trim();
}

function getWorkspaceContextId(req: Request): string {
  const authReq = req as AuthenticatedRequest;
  if (!authReq.workspaceContext) {
    throw new UnauthorizedError('Workspace context missing');
  }
  return authReq.workspaceContext.workspaceId;
}

function getAuditContext(req: Request) {
  const authReq = req as AuthenticatedRequest;
  return {
    actorUserId: authReq.authUser?.id,
    ipAddress: req.ip,
    userAgent: req.get('user-agent'),
  };
}

export class JobDashboardController {
  private readonly dashboard: JobDashboardService;
  private readonly lifecycle: JobLifecycleService;
  private readonly dlq: DeadLetterService;
  private readonly scheduler: SchedulerService;
  private readonly realtime: RealtimeService;

  constructor(deps?: {
    dashboard?: JobDashboardService;
    lifecycle?: JobLifecycleService;
    dlq?: DeadLetterService;
    scheduler?: SchedulerService;
    realtime?: RealtimeService;
  }) {
    this.dashboard = deps?.dashboard ?? jobDashboardService;
    this.lifecycle = deps?.lifecycle ?? jobLifecycleService;
    this.dlq = deps?.dlq ?? deadLetterService;
    this.scheduler = deps?.scheduler ?? schedulerService;
    this.realtime = deps?.realtime ?? realtimeService;
  }

  public streamEvents = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const workspaceId = getWorkspaceContextId(req);
      const query =
        (req as ValidatedQueryRequest<RealtimeStreamQueryInput>).validatedQuery ?? {};
      const lastEventIdHeader = req.get('last-event-id');

      this.realtime.openSseStream(req, res, {
        workspaceId,
        jobId: query.jobId,
        queueName: query.queueName,
        eventTypes: parseRealtimeEventFilter(query.events),
        lastEventId: lastEventIdHeader ?? query.lastEventId,
      });
    } catch (err) {
      next(err);
    }
  };

  public streamJobEvents = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const workspaceId = getWorkspaceContextId(req);
      const jobId = getRequiredParam(req, 'jobId', 'Job ID');
      await this.lifecycle.getJob(workspaceId, jobId);

      const query =
        (req as ValidatedQueryRequest<RealtimeStreamQueryInput>).validatedQuery ?? {};
      const lastEventIdHeader = req.get('last-event-id');

      this.realtime.openSseStream(req, res, {
        workspaceId,
        jobId,
        queueName: query.queueName,
        eventTypes: parseRealtimeEventFilter(query.events),
        lastEventId: lastEventIdHeader ?? query.lastEventId,
      });
    } catch (err) {
      next(err);
    }
  };

  public getObservability = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query =
        (req as ValidatedQueryRequest<ObservabilityQueryInput>).validatedQuery ?? {
          staleMinutes: 15,
        };
      const observability = await this.dashboard.getObservabilityReport(
        getWorkspaceContextId(req),
        query.staleMinutes,
      );
      sendSuccess(res, { observability });
    } catch (err) {
      next(err);
    }
  };

  public getPrometheusMetrics = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query =
        (req as ValidatedQueryRequest<ObservabilityQueryInput>).validatedQuery ?? {
          staleMinutes: 15,
        };
      const metrics = await this.dashboard.renderPrometheusMetrics(
        getWorkspaceContextId(req),
        query.staleMinutes,
      );
      res.status(200);
      res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
      res.send(metrics);
    } catch (err) {
      next(err);
    }
  };

  public getSummary = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const summary = await this.dashboard.getSummary(getWorkspaceContextId(req));
      sendSuccess(res, { summary });
    } catch (err) {
      next(err);
    }
  };

  public listQueues = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const queues = await this.dashboard.listQueueMetrics(getWorkspaceContextId(req));
      sendSuccess(res, { queues });
    } catch (err) {
      next(err);
    }
  };

  public listJobs = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query =
        (req as ValidatedQueryRequest<ListJobsQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 20,
        };
      const result = await this.lifecycle.listWorkspaceJobs(
        getWorkspaceContextId(req),
        query,
      );
      sendSuccess(res, result.jobs, 200, { pagination: result.pagination });
    } catch (err) {
      next(err);
    }
  };

  public getJob = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const job = await this.lifecycle.getJob(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'jobId', 'Job ID'),
      );
      sendSuccess(res, { job });
    } catch (err) {
      next(err);
    }
  };

  public retryJob = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const job = await this.lifecycle.requestManualRetry(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'jobId', 'Job ID'),
        getAuditContext(req),
      );
      sendSuccess(res, { job });
    } catch (err) {
      next(err);
    }
  };

  public cancelJob = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const body = (req.body ?? {}) as CancelJobInput;
      const job = await this.lifecycle.cancelJob(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'jobId', 'Job ID'),
        body.reason,
        getAuditContext(req),
      );
      sendSuccess(res, { job });
    } catch (err) {
      next(err);
    }
  };

  public listDlq = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query =
        (req as ValidatedQueryRequest<ListDlqQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 20,
        };
      const result = await this.dlq.listEntries(getWorkspaceContextId(req), query);
      sendSuccess(res, result.entries, 200, { pagination: result.pagination });
    } catch (err) {
      next(err);
    }
  };

  public getDlqEntry = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const entry = await this.dlq.getEntry(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'dlqId', 'Dead-letter ID'),
      );
      sendSuccess(res, { entry });
    } catch (err) {
      next(err);
    }
  };

  public replayDlqEntry = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const body = (req.body ?? {}) as ReplayDlqInput;
      const result = await this.dlq.replayEntry(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'dlqId', 'Dead-letter ID'),
        body,
        getAuditContext(req),
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public discardDlqEntry = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const body = (req.body ?? {}) as DiscardDlqInput;
      const entry = await this.dlq.discardEntry(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'dlqId', 'Dead-letter ID'),
        body.note,
        getAuditContext(req),
      );
      sendSuccess(res, { entry });
    } catch (err) {
      next(err);
    }
  };

  public listSchedules = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query =
        (req as ValidatedQueryRequest<ListScheduledTasksQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 20,
        };
      const result = await this.scheduler.listSchedules(
        getWorkspaceContextId(req),
        query,
      );
      sendSuccess(res, result.schedules, 200, { pagination: result.pagination });
    } catch (err) {
      next(err);
    }
  };

  public getSchedule = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const schedule = await this.scheduler.getSchedule(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'scheduleId', 'Schedule ID'),
      );
      sendSuccess(res, { schedule });
    } catch (err) {
      next(err);
    }
  };

  public createSchedule = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const schedule = await this.scheduler.createSchedule(
        getWorkspaceContextId(req),
        req.body as CreateScheduledTaskInput,
        getAuditContext(req),
      );
      sendCreated(res, { schedule });
    } catch (err) {
      next(err);
    }
  };

  public seedSchedules = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const body = (req.body ?? {}) as SeedSchedulesInput;
      const schedules = await this.scheduler.seedDefaultWorkspaceSchedules(
        getWorkspaceContextId(req),
        body.channelId,
        getAuditContext(req),
      );
      sendCreated(res, { schedules });
    } catch (err) {
      next(err);
    }
  };

  public updateSchedule = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const schedule = await this.scheduler.updateSchedule(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'scheduleId', 'Schedule ID'),
        req.body as UpdateScheduledTaskInput,
        getAuditContext(req),
      );
      sendSuccess(res, { schedule });
    } catch (err) {
      next(err);
    }
  };

  public triggerSchedule = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.scheduler.triggerScheduleNow(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'scheduleId', 'Schedule ID'),
        getAuditContext(req),
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public deleteSchedule = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.scheduler.deleteSchedule(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'scheduleId', 'Schedule ID'),
        getAuditContext(req),
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };
}

export const jobDashboardController = new JobDashboardController();
