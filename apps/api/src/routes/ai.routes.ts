import { Router, type RequestHandler } from 'express';
import {
  ActivatePromptVersionRequestSchema,
  AiUsageSummaryQuerySchema,
  AnalyticsInsightRequestSchema,
  CheckGuardrailsRequestSchema,
  ContentCalendarRequestSchema,
  CreateAgentMemoryRequestSchema,
  CreatePromptTemplateRequestSchema,
  CreatePromptVersionRequestSchema,
  ExecuteAgentRunRequestSchema,
  IdeaAgentRequestSchema,
  ListAgentMemoriesQuerySchema,
  ListAgentRunsQuerySchema,
  ListAiAuditsQuerySchema,
  ListIdeaInboxQuerySchema,
  ListPendingApprovalsQuerySchema,
  ListPromptTemplatesQuerySchema,
  ModerationAgentRequestSchema,
  Permission,
  PromoteIdeaCandidateRequestSchema,
  RenderPromptRequestSchema,
  ReplyDraftRequestSchema,
  ResearchAgentRequestSchema,
  RunAgentEvaluationRequestSchema,
  ScriptAgentRequestSchema,
  SeedPromptsRequestSchema,
  SeoAgentRequestSchema,
  SubmitAgentApprovalDecisionSchema,
  ThumbnailBriefRequestSchema,
  UpsertChannelBrandVoiceSchema,
} from '@yt-studio/shared';
import {
  AgentMemoryController,
  agentMemoryController,
} from '../controllers/agent-memory.controller.js';
import { AgentController, agentController } from '../controllers/agent.controller.js';
import { AiController, aiController } from '../controllers/ai.controller.js';
import {
  PromptController,
  promptController,
} from '../controllers/prompt.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { requirePermission } from '../middlewares/rbac.middleware.js';
import { validateBody, validateQuery } from '../middlewares/validate.middleware.js';
import { requireWorkspaceMember } from '../middlewares/workspace.middleware.js';

export function createAiRouter(
  controller: AiController = aiController,
  workspaceMemberGuard: RequestHandler = requireWorkspaceMember,
  promptCtrl: PromptController = promptController,
  agentCtrl: AgentController = agentController,
  memoryCtrl: AgentMemoryController = agentMemoryController,
): Router {
  const router = Router();

  router.get(
    '/providers',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.ANALYTICS_READ),
    controller.getProviders,
  );

  router.get(
    '/usage',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.ANALYTICS_READ),
    validateQuery(AiUsageSummaryQuerySchema),
    controller.getUsage,
  );

  router.get(
    '/audits',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.ANALYTICS_READ),
    validateQuery(ListAiAuditsQuerySchema),
    controller.listAudits,
  );

  router.get(
    '/audits/:auditId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.ANALYTICS_READ),
    controller.getAudit,
  );

  // Prompt registry & versioning endpoints
  router.get(
    '/prompts',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    validateQuery(ListPromptTemplatesQuerySchema),
    promptCtrl.list,
  );

  router.post(
    '/prompts/seed-defaults',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(SeedPromptsRequestSchema),
    promptCtrl.seedDefaults,
  );

  router.get(
    '/prompts/:keyOrId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    promptCtrl.getOne,
  );

  router.post(
    '/prompts',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(CreatePromptTemplateRequestSchema),
    promptCtrl.create,
  );

  router.post(
    '/prompts/:keyOrId/versions',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(CreatePromptVersionRequestSchema),
    promptCtrl.addVersion,
  );

  router.post(
    '/prompts/:keyOrId/versions/:version/activate',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(ActivatePromptVersionRequestSchema),
    promptCtrl.activateVersion,
  );

  router.post(
    '/prompts/:keyOrId/render',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    validateBody(RenderPromptRequestSchema),
    promptCtrl.render,
  );

  router.delete(
    '/prompts/:keyOrId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    promptCtrl.remove,
  );

  // LangGraph Agent Framework & Run Orchestration endpoints
  router.get(
    '/agents',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    agentCtrl.listAgents,
  );

  router.get(
    '/runs',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    validateQuery(ListAgentRunsQuerySchema),
    agentCtrl.listRuns,
  );

  router.get(
    '/runs/:runId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    agentCtrl.getRun,
  );

  router.get(
    '/approvals/pending',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    validateQuery(ListPendingApprovalsQuerySchema),
    agentCtrl.listPendingApprovals,
  );

  router.post(
    '/runs/:runId/decision',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_PUBLISH),
    validateBody(SubmitAgentApprovalDecisionSchema),
    agentCtrl.submitApprovalDecision,
  );

  router.post(
    '/runs',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(ExecuteAgentRunRequestSchema),
    agentCtrl.executeRun,
  );

  router.post(
    '/research',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(ResearchAgentRequestSchema),
    agentCtrl.runResearch,
  );

  router.post(
    '/ideas',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(IdeaAgentRequestSchema),
    agentCtrl.runIdeas,
  );

  router.get(
    '/ideas/inbox',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_READ),
    validateQuery(ListIdeaInboxQuerySchema),
    agentCtrl.listIdeaInbox,
  );

  router.post(
    '/ideas/promote',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(PromoteIdeaCandidateRequestSchema),
    agentCtrl.promoteIdea,
  );

  router.post(
    '/scripts',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(ScriptAgentRequestSchema),
    agentCtrl.runScript,
  );

  router.post(
    '/seo',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(SeoAgentRequestSchema),
    agentCtrl.runSeo,
  );

  router.post(
    '/thumbnail-brief',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(ThumbnailBriefRequestSchema),
    agentCtrl.runThumbnailBrief,
  );

  router.post(
    '/calendar',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(ContentCalendarRequestSchema),
    agentCtrl.runContentCalendar,
  );

  router.post(
    '/moderation',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.COMMENT_MODERATE),
    validateBody(ModerationAgentRequestSchema),
    agentCtrl.runModeration,
  );

  router.post(
    '/replies',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.COMMENT_MODERATE),
    validateBody(ReplyDraftRequestSchema),
    agentCtrl.runReplyDraft,
  );

  router.post(
    '/analytics',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(AnalyticsInsightRequestSchema),
    agentCtrl.runAnalyticsInsight,
  );

  router.post(
    '/guardrails/check',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_READ),
    validateBody(CheckGuardrailsRequestSchema),
    agentCtrl.checkGuardrails,
  );

  router.post(
    '/evals/run',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.WORKFLOW_MANAGE),
    validateBody(RunAgentEvaluationRequestSchema),
    agentCtrl.runEvaluations,
  );

  // Channel Brand Voice Profile & Agent Long-Term Memory endpoints
  router.get(
    '/channels/:channelId/brand-voice',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_READ),
    memoryCtrl.getBrandVoice,
  );

  router.put(
    '/channels/:channelId/brand-voice',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(UpsertChannelBrandVoiceSchema),
    memoryCtrl.upsertBrandVoice,
  );

  router.delete(
    '/channels/:channelId/brand-voice',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    memoryCtrl.deleteBrandVoice,
  );

  router.get(
    '/memories',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_READ),
    validateQuery(ListAgentMemoriesQuerySchema),
    memoryCtrl.listMemories,
  );

  router.post(
    '/memories',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    validateBody(CreateAgentMemoryRequestSchema),
    memoryCtrl.createMemory,
  );

  router.delete(
    '/memories/:memoryId',
    authenticate,
    workspaceMemberGuard,
    requirePermission(Permission.VIDEO_WRITE),
    memoryCtrl.deleteMemory,
  );

  return router;
}

export default createAiRouter();
