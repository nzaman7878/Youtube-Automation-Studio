import { type NextFunction, type Request, type Response } from 'express';
import {
  type AnalyticsInsightRequestInput,
  type CheckGuardrailsRequestInput,
  type ContentCalendarRequestInput,
  type ExecuteAgentRunInput,
  type IdeaAgentRequestInput,
  type ListAgentRunsQueryInput,
  type ListIdeaInboxQueryInput,
  type ListPendingApprovalsQueryInput,
  type ModerationAgentRequestInput,
  type PromoteIdeaCandidateInput,
  type ReplyDraftRequestInput,
  type ResearchAgentRequestInput,
  type RunAgentEvaluationRequestInput,
  type ScriptAgentRequestInput,
  type SeoAgentRequestInput,
  type SubmitAgentApprovalDecisionInput,
  type ThumbnailBriefRequestInput,
} from '@yt-studio/shared';
import { BadRequestError, UnauthorizedError } from '../errors/app-error.js';
import { type AuthenticatedRequest } from '../middlewares/auth.middleware.js';
import { type ValidatedQueryRequest } from '../middlewares/validate.middleware.js';
import {
  agentOrchestratorService,
  type AgentOrchestratorService,
} from '../services/agent-orchestrator.service.js';
import { sendCreated, sendSuccess } from '../utils/response.js';

function getWorkspaceContextId(req: Request): string {
  const authReq = req as AuthenticatedRequest;
  if (!authReq.workspaceContext) {
    throw new UnauthorizedError('Workspace context missing');
  }
  return authReq.workspaceContext.workspaceId;
}

function getRequiredParam(req: Request, key: string, label: string): string {
  const raw = req.params[key];
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new BadRequestError(`${label} is required`);
  }
  return raw.trim();
}

function getAuditContext(req: Request) {
  const authReq = req as AuthenticatedRequest;
  return {
    actorUserId: authReq.authUser?.id,
    ipAddress: req.ip,
    userAgent: req.get('user-agent'),
  };
}

export class AgentController {
  private readonly service: AgentOrchestratorService;

  constructor(service: AgentOrchestratorService = agentOrchestratorService) {
    this.service = service;
  }

  public listAgents = (_req: Request, res: Response, next: NextFunction): void => {
    try {
      const agents = this.service.listAgents();
      sendSuccess(res, { agents });
    } catch (err) {
      next(err);
    }
  };

  public executeRun = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const run = await this.service.executeRun(
        getWorkspaceContextId(req),
        req.body as ExecuteAgentRunInput,
        getAuditContext(req),
      );
      sendCreated(res, { run });
    } catch (err) {
      next(err);
    }
  };

  public runResearch = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const run = await this.service.runResearch(
        getWorkspaceContextId(req),
        req.body as ResearchAgentRequestInput,
        getAuditContext(req),
      );
      sendCreated(res, { run });
    } catch (err) {
      next(err);
    }
  };

  public runIdeas = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const run = await this.service.runIdeas(
        getWorkspaceContextId(req),
        req.body as IdeaAgentRequestInput,
        getAuditContext(req),
      );
      sendCreated(res, { run });
    } catch (err) {
      next(err);
    }
  };

  public runScript = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const run = await this.service.runScript(
        getWorkspaceContextId(req),
        req.body as ScriptAgentRequestInput,
        getAuditContext(req),
      );
      sendCreated(res, { run });
    } catch (err) {
      next(err);
    }
  };

  public runSeo = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const run = await this.service.runSeo(
        getWorkspaceContextId(req),
        req.body as SeoAgentRequestInput,
        getAuditContext(req),
      );
      sendCreated(res, { run });
    } catch (err) {
      next(err);
    }
  };

  public runThumbnailBrief = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const run = await this.service.runThumbnailBrief(
        getWorkspaceContextId(req),
        req.body as ThumbnailBriefRequestInput,
        getAuditContext(req),
      );
      sendCreated(res, { run });
    } catch (err) {
      next(err);
    }
  };

  public runContentCalendar = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const run = await this.service.runContentCalendar(
        getWorkspaceContextId(req),
        req.body as ContentCalendarRequestInput,
        getAuditContext(req),
      );
      sendCreated(res, { run });
    } catch (err) {
      next(err);
    }
  };

  public runModeration = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const run = await this.service.runModeration(
        getWorkspaceContextId(req),
        req.body as ModerationAgentRequestInput,
        getAuditContext(req),
      );
      sendCreated(res, { run });
    } catch (err) {
      next(err);
    }
  };

  public runReplyDraft = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const run = await this.service.runReplyDraft(
        getWorkspaceContextId(req),
        req.body as ReplyDraftRequestInput,
        getAuditContext(req),
      );
      sendCreated(res, { run });
    } catch (err) {
      next(err);
    }
  };

  public runAnalyticsInsight = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const run = await this.service.runAnalyticsInsight(
        getWorkspaceContextId(req),
        req.body as AnalyticsInsightRequestInput,
        getAuditContext(req),
      );
      sendCreated(res, { run });
    } catch (err) {
      next(err);
    }
  };

  public listRuns = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query =
        (req as ValidatedQueryRequest<ListAgentRunsQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 20,
        };
      const result = await this.service.listRuns(getWorkspaceContextId(req), query);
      sendSuccess(res, result.runs, 200, { pagination: result.pagination });
    } catch (err) {
      next(err);
    }
  };

  public getRun = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const run = await this.service.getRun(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'runId', 'Run ID'),
      );
      sendSuccess(res, { run });
    } catch (err) {
      next(err);
    }
  };

  public listPendingApprovals = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query =
        (req as ValidatedQueryRequest<ListPendingApprovalsQueryInput>).validatedQuery ?? {
          page: 1,
          limit: 20,
        };
      const result = await this.service.listPendingApprovals(
        getWorkspaceContextId(req),
        query,
      );
      sendSuccess(res, result.runs, 200, { pagination: result.pagination });
    } catch (err) {
      next(err);
    }
  };

  public submitApprovalDecision = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.service.submitApprovalDecision(
        getWorkspaceContextId(req),
        getRequiredParam(req, 'runId', 'Run ID'),
        req.body as SubmitAgentApprovalDecisionInput,
        getAuditContext(req),
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public checkGuardrails = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.service.checkGuardrails(
        getWorkspaceContextId(req),
        req.body as CheckGuardrailsRequestInput,
        getAuditContext(req),
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public runEvaluations = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.service.runEvaluations(
        getWorkspaceContextId(req),
        req.body as RunAgentEvaluationRequestInput,
        getAuditContext(req),
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public listIdeaInbox = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const query =
        (req as ValidatedQueryRequest<ListIdeaInboxQueryInput>).validatedQuery ?? {
          limit: 25,
        };
      const result = await this.service.listIdeaInbox(
        getWorkspaceContextId(req),
        query,
      );
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  };

  public promoteIdea = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await this.service.promoteIdeaCandidate(
        getWorkspaceContextId(req),
        req.body as PromoteIdeaCandidateInput,
        getAuditContext(req),
      );
      sendCreated(res, result);
    } catch (err) {
      next(err);
    }
  };
}

export const agentController = new AgentController();
