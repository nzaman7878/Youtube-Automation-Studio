export function buildPublicApiOpenApiSpec(baseUrl = '/api/v1'): Record<string, unknown> {
  return {
    openapi: '3.0.3',
    info: {
      title: 'YT Automation Studio — Public REST API',
      version: '1.0.0',
      description:
        'Workspace-scoped Public REST API authenticated via ytk_live_* API keys with granular scopes, RBAC enforcement, and YouTube quota safeguards.',
    },
    servers: [{ url: baseUrl, description: 'API v1 Base' }],
    components: {
      securitySchemes: {
        BearerApiKey: {
          type: 'http',
          scheme: 'bearer',
          description: 'Authorization: Bearer ytk_live_...',
        },
        HeaderApiKey: {
          type: 'apiKey',
          in: 'header',
          name: 'x-api-key',
          description: 'Workspace API key header: x-api-key: ytk_live_...',
        },
      },
      schemas: {
        ErrorResponse: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: false },
            error: {
              type: 'object',
              properties: {
                code: { type: 'string' },
                message: { type: 'string' },
                requestId: { type: 'string' },
                timestamp: { type: 'string', format: 'date-time' },
              },
            },
          },
        },
      },
    },
    security: [{ BearerApiKey: [] }, { HeaderApiKey: [] }],
    paths: {
      '/public/openapi.json': {
        get: {
          summary: 'Get OpenAPI 3.0.3 specification for Public REST API',
          security: [],
          responses: { '200': { description: 'OpenAPI JSON document' } },
        },
      },
      '/public/docs': {
        get: {
          summary: 'Render interactive HTML or JSON summary of Public REST API',
          security: [],
          responses: { '200': { description: 'HTML/JSON API documentation' } },
        },
      },
      '/public/me': {
        get: {
          summary: 'Verify API key identity, workspace, RBAC role, and granted scopes',
          responses: { '200': { description: 'Authenticated API key metadata' } },
        },
      },
      '/public/channels': {
        get: {
          summary: 'List connected YouTube channels for the workspace (secrets scrubbed)',
          responses: { '200': { description: 'Sanitized connected channel list' } },
        },
      },
      '/public/videos': {
        get: {
          summary: 'List workspace videos with status, channel, privacy, and search filters',
          responses: { '200': { description: 'Paginated video list' } },
        },
      },
      '/public/videos/{videoId}/metadata': {
        patch: {
          summary: 'Update video metadata (<=100-char title, <=5000-char desc, <=500-char tags)',
          responses: { '200': { description: 'Updated video metadata' } },
        },
      },
      '/public/videos/{videoId}/schedule': {
        post: {
          summary: 'Schedule staged video for future YouTube publication',
          responses: { '200': { description: 'Scheduled publication details' } },
        },
      },
      '/public/analytics/channel': {
        get: {
          summary: 'Fetch workspace/channel analytics overview across 7D, 28D, or 90D',
          responses: { '200': { description: 'Channel analytics KPIs & top videos' } },
        },
      },
      '/mcp/auth/verify': {
        post: {
          summary: 'Verify a workspace API key for @yt-studio/mcp-server sessions',
          responses: { '200': { description: 'Verified MCP key context' } },
        },
      },
    },
  };
}
