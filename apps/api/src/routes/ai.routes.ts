import { Router, type RequestHandler } from 'express';
import {
  ActivatePromptVersionRequestSchema,
  AiUsageSummaryQuerySchema,
  CreatePromptTemplateRequestSchema,
  CreatePromptVersionRequestSchema,
  ListAiAuditsQuerySchema,
  ListPromptTemplatesQuerySchema,
  Permission,
  RenderPromptRequestSchema,
  SeedPromptsRequestSchema,
} from '@yt-studio/shared';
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

  return router;
}

export default createAiRouter();
