export type DocGroupName =
  | 'Getting Started'
  | 'Architecture'
  | 'Security'
  | 'Build'
  | 'Quality'
  | 'Launch';

export interface DocEntry {
  slug: string;
  filename: string;
  title: string;
  group: DocGroupName;
  description: string;
}

export const DOC_GROUPS: readonly DocGroupName[] = [
  'Getting Started',
  'Architecture',
  'Security',
  'Build',
  'Quality',
  'Launch',
] as const;

export const DOCS_REGISTRY: readonly DocEntry[] = [
  // Getting Started
  {
    slug: 'prd',
    filename: 'PRD.md',
    title: 'Product Requirements (PRD)',
    group: 'Getting Started',
    description: 'Product vision, personas, functional scope, quota constraints, and tiers.',
  },
  {
    slug: 'setup',
    filename: 'SETUP.md',
    title: 'Setup & Local Dev',
    group: 'Getting Started',
    description: 'Prerequisites, secret generation, Docker Compose, and dev commands.',
  },

  // Architecture
  {
    slug: 'architecture',
    filename: 'ARCHITECTURE.md',
    title: 'System Architecture',
    group: 'Architecture',
    description: 'Monorepo topology, backend layers, quota circuit breaker, and LangGraph.',
  },
  {
    slug: 'database',
    filename: 'DATABASE.md',
    title: 'Database & Schemas',
    group: 'Architecture',
    description: 'MongoDB collections, Mongoose plugins, indexes, and Redis key spaces.',
  },
  {
    slug: 'api',
    filename: 'API.md',
    title: 'REST API Reference',
    group: 'Architecture',
    description: 'Endpoints, Zod request/response envelopes, error codes, and pagination.',
  },
  {
    slug: 'integrations',
    filename: 'INTEGRATIONS.md',
    title: 'YouTube & n8n Integrations',
    group: 'Architecture',
    description: 'YouTube Data/Analytics/Reporting APIs, OAuth flows, and n8n webhooks.',
  },
  {
    slug: 'mcp',
    filename: 'MCP.md',
    title: 'MCP Server & Tools',
    group: 'Architecture',
    description: 'Model Context Protocol server tools, authentication, and client setup.',
  },

  // Security
  {
    slug: 'auth-security',
    filename: 'AUTH_SECURITY.md',
    title: 'Auth & Security',
    group: 'Security',
    description: 'JWT rotation, RBAC permissions, AES-256-GCM vault, CSRF, and rate limits.',
  },

  // Build
  {
    slug: 'implementation-plan',
    filename: 'IMPLEMENTATION_PLAN.md',
    title: 'Implementation Plan',
    group: 'Build',
    description: 'Live 110-phase roadmap tracker from Foundation to Go-Live.',
  },
  {
    slug: 'feature-development',
    filename: 'FEATURE_DEVELOPMENT.md',
    title: 'Feature Development Guide',
    group: 'Build',
    description: 'Conventions for adding endpoints, BullMQ jobs, agents, and Stitch UI.',
  },
  {
    slug: 'design',
    filename: 'DESIGN.md',
    title: 'Design System (Obsidian)',
    group: 'Build',
    description: 'Studio Obsidian design tokens, typography, glass layers, and WCAG AA rules.',
  },

  // Quality
  {
    slug: 'testing',
    filename: 'TESTING.md',
    title: 'Testing Strategy',
    group: 'Quality',
    description: 'Vitest unit/integration tests, Supertest, Playwright E2E, and MSW mocks.',
  },
  {
    slug: 'debugging',
    filename: 'DEBUGGING.md',
    title: 'Debugging & Observability',
    group: 'Quality',
    description: 'Pino log tracing, BullMQ DLQ inspection, and YouTube quota diagnostics.',
  },

  // Launch
  {
    slug: 'production-launch-roadmap',
    filename: 'PRODUCTION_LAUNCH_ROADMAP.md',
    title: 'Production Launch Roadmap',
    group: 'Launch',
    description: 'Infra hardening, YouTube API quota audit prep, and compliance rollout.',
  },
  {
    slug: 'production-go-live-signoff',
    filename: 'PRODUCTION_GO_LIVE_SIGNOFF.md',
    title: 'Go-Live Signoff Checklist',
    group: 'Launch',
    description: 'Final security, backup, monitoring, and policy compliance signoff gate.',
  },
] as const;

export function getDocBySlug(slug?: string): DocEntry | undefined {
  const normalized = (slug || 'prd').toLowerCase().trim();
  return DOCS_REGISTRY.find((entry) => entry.slug === normalized);
}

export function getDocsGrouped(): Array<{ group: DocGroupName; items: DocEntry[] }> {
  return DOC_GROUPS.map((group) => ({
    group,
    items: DOCS_REGISTRY.filter((entry) => entry.group === group),
  }));
}

export function getAdjacentDocs(slug: string): { prev: DocEntry | null; next: DocEntry | null } {
  const index = DOCS_REGISTRY.findIndex((entry) => entry.slug === slug);
  if (index === -1) {
    return { prev: null, next: null };
  }
  return {
    prev: index > 0 ? (DOCS_REGISTRY[index - 1] ?? null) : null,
    next: index < DOCS_REGISTRY.length - 1 ? (DOCS_REGISTRY[index + 1] ?? null) : null,
  };
}

export function getFirstDocInGroup(group: DocGroupName): DocEntry | undefined {
  return DOCS_REGISTRY.find((entry) => entry.group === group);
}
