import readline from 'node:readline';
import { UserRole } from '@yt-studio/shared';
import { z } from 'zod';
import {
  authorizeMCPTool,
  extractApiKey,
  InMemoryMCPKeyStore,
  type MCPApiKeyVerifier,
  type MCPAuthContext,
} from './auth.js';
import {
  InitializeParamsSchema,
  JsonRpcRequestSchema,
  makeJsonRpcError,
  makeJsonRpcSuccess,
  MCP_JSONRPC_ERROR,
  MCP_PROTOCOL_VERSION,
  ToolsCallParamsSchema,
  type JsonRpcId,
  type JsonRpcResponse,
  type MCPToolDefinition,
} from './protocol.js';

export interface MCPAuditEvent {
  timestamp: string;
  method: string;
  toolName?: string;
  workspaceId?: string;
  keyId?: string;
  outcome: 'ALLOWED' | 'UNAUTHORIZED' | 'FORBIDDEN' | 'ERROR';
  detail?: string;
}

export interface MCPServerOptions {
  serverName?: string;
  serverVersion?: string;
  verifier?: MCPApiKeyVerifier;
  defaultApiKey?: string;
  requireAuth?: boolean;
  onAuditEvent?: (event: MCPAuditEvent) => Promise<void> | void;
}

export const REGISTERED_MCP_TOOLS: readonly string[] = [
  'workspace_whoami',
  'list_videos',
  'get_channel_analytics',
  'draft_video_script',
  'update_video_metadata',
  'schedule_publish',
] as const;

const SYSTEM_ANONYMOUS_CONTEXT: MCPAuthContext = {
  keyId: 'anonymous',
  keyPrefix: 'anon',
  workspaceId: 'unscoped',
  role: UserRole.VIEWER,
  scopes: ['mcp:read'],
};

export class MCPServer {
  private readonly serverName: string;
  private readonly serverVersion: string;
  private readonly verifier: MCPApiKeyVerifier;
  private readonly defaultApiKey?: string;
  private readonly requireAuth: boolean;
  private readonly onAuditEvent?: (event: MCPAuditEvent) => Promise<void> | void;
  private readonly tools = new Map<string, MCPToolDefinition<unknown>>();
  private sessionAuth: MCPAuthContext | null = null;

  constructor(options: MCPServerOptions = {}) {
    this.serverName = options.serverName ?? '@yt-studio/mcp-server';
    this.serverVersion = options.serverVersion ?? '1.0.0';
    this.verifier = options.verifier ?? new InMemoryMCPKeyStore();
    this.defaultApiKey = options.defaultApiKey;
    this.requireAuth = options.requireAuth ?? true;
    this.onAuditEvent = options.onAuditEvent;

    this.registerBuiltinTools();
  }

  private registerBuiltinTools(): void {
    this.registerTool({
      name: 'workspace_whoami',
      description:
        'Returns authenticated workspace scope, RBAC role, API key prefix, and granted MCP scopes.',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      zodSchema: z.object({}).strict(),
      requiredScopes: ['mcp:read'],
      minimumRole: UserRole.VIEWER,
      handler: (_input, ctx) => {
        const info = {
          workspaceId: ctx.auth.workspaceId,
          keyId: ctx.auth.keyId,
          keyPrefix: ctx.auth.keyPrefix,
          role: ctx.auth.role,
          scopes: ctx.auth.scopes,
          server: this.serverName,
          protocolVersion: MCP_PROTOCOL_VERSION,
        };
        return {
          content: [{ type: 'text', text: JSON.stringify(info, null, 2) }],
          structuredContent: info,
        };
      },
    });
  }

  public registerTool<TInput>(definition: MCPToolDefinition<TInput>): void {
    this.tools.set(
      definition.name,
      definition as unknown as MCPToolDefinition<unknown>,
    );
  }

  public listRegisteredToolNames(): string[] {
    return Array.from(this.tools.keys());
  }

  private async emitAudit(event: Omit<MCPAuditEvent, 'timestamp'>): Promise<void> {
    if (!this.onAuditEvent) return;
    await this.onAuditEvent({
      timestamp: new Date().toISOString(),
      ...event,
    });
  }

  private async authenticateRequest(meta?: {
    apiKey?: string;
    authorization?: string;
  }): Promise<
    | { ok: true; context: MCPAuthContext }
    | { ok: false; error: { code: number; message: string; reason: string } }
  > {
    const providedKey = extractApiKey({
      apiKey: meta?.apiKey,
      authorization: meta?.authorization,
      envApiKey: meta?.apiKey || meta?.authorization ? undefined : this.defaultApiKey,
    });

    if (providedKey) {
      const verified = await this.verifier.verifyApiKey(providedKey);
      if (!verified.authenticated) {
        return {
          ok: false,
          error: {
            code: MCP_JSONRPC_ERROR.UNAUTHORIZED,
            message: verified.message,
            reason: verified.code,
          },
        };
      }
      return { ok: true, context: verified.context };
    }

    if (this.sessionAuth) {
      return { ok: true, context: this.sessionAuth };
    }

    if (!this.requireAuth) {
      return { ok: true, context: SYSTEM_ANONYMOUS_CONTEXT };
    }

    return {
      ok: false,
      error: {
        code: MCP_JSONRPC_ERROR.UNAUTHORIZED,
        message: 'Authentication required: provide a valid workspace API key',
        reason: 'MISSING_KEY',
      },
    };
  }

  public async handleMessage(rawMessage: unknown): Promise<JsonRpcResponse | null> {
    const parsedReq = JsonRpcRequestSchema.safeParse(rawMessage);
    if (!parsedReq.success) {
      const maybeId =
        rawMessage && typeof rawMessage === 'object' && 'id' in rawMessage
          ? (rawMessage as { id?: JsonRpcId }).id ?? null
          : null;
      return makeJsonRpcError(
        maybeId,
        MCP_JSONRPC_ERROR.INVALID_REQUEST,
        'Invalid JSON-RPC 2.0 request envelope',
        parsedReq.error.flatten(),
      );
    }

    const req = parsedReq.data;
    const isNotification = req.id === undefined;
    const id: JsonRpcId = req.id ?? null;

    if (req.method === 'notifications/initialized') {
      return null;
    }

    if (req.method === 'initialize') {
      const parsedInit = InitializeParamsSchema.safeParse(req.params ?? {});
      if (!parsedInit.success) {
        return isNotification
          ? null
          : makeJsonRpcError(
              id,
              MCP_JSONRPC_ERROR.INVALID_PARAMS,
              'Invalid initialize parameters',
              parsedInit.error.flatten(),
            );
      }

      const authRes = await this.authenticateRequest({
        apiKey: parsedInit.data.auth?.apiKey ?? parsedInit.data._meta?.apiKey,
        authorization: parsedInit.data._meta?.authorization,
      });

      if (!authRes.ok) {
        await this.emitAudit({
          method: 'initialize',
          outcome: 'UNAUTHORIZED',
          detail: authRes.error.reason,
        });
        return isNotification
          ? null
          : makeJsonRpcError(id, authRes.error.code, authRes.error.message, {
              code: authRes.error.reason,
            });
      }

      this.sessionAuth = authRes.context;
      await this.emitAudit({
        method: 'initialize',
        workspaceId: authRes.context.workspaceId,
        keyId: authRes.context.keyId,
        outcome: 'ALLOWED',
      });

      return isNotification
        ? null
        : makeJsonRpcSuccess(id, {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {
              tools: { listChanged: false },
            },
            serverInfo: {
              name: this.serverName,
              version: this.serverVersion,
            },
            workspaceContext: {
              workspaceId: authRes.context.workspaceId,
              role: authRes.context.role,
              scopes: authRes.context.scopes,
            },
          });
    }

    if (req.method === 'ping') {
      const authRes = await this.authenticateRequest();
      if (!authRes.ok) {
        return isNotification
          ? null
          : makeJsonRpcError(id, authRes.error.code, authRes.error.message);
      }
      return isNotification ? null : makeJsonRpcSuccess(id, {});
    }

    if (req.method === 'tools/list') {
      const meta =
        req.params && typeof req.params['_meta'] === 'object'
          ? (req.params['_meta'] as { apiKey?: string; authorization?: string })
          : undefined;
      const authRes = await this.authenticateRequest(meta);
      if (!authRes.ok) {
        await this.emitAudit({
          method: 'tools/list',
          outcome: 'UNAUTHORIZED',
          detail: authRes.error.reason,
        });
        return isNotification
          ? null
          : makeJsonRpcError(id, authRes.error.code, authRes.error.message);
      }

      const tools = Array.from(this.tools.values())
        .filter((tool) => authorizeMCPTool(authRes.context, tool).authorized)
        .map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
        }));

      await this.emitAudit({
        method: 'tools/list',
        workspaceId: authRes.context.workspaceId,
        keyId: authRes.context.keyId,
        outcome: 'ALLOWED',
      });

      return isNotification ? null : makeJsonRpcSuccess(id, { tools });
    }

    if (req.method === 'tools/call') {
      const parsedCall = ToolsCallParamsSchema.safeParse(req.params ?? {});
      if (!parsedCall.success) {
        return isNotification
          ? null
          : makeJsonRpcError(
              id,
              MCP_JSONRPC_ERROR.INVALID_PARAMS,
              'Invalid tools/call parameters',
              parsedCall.error.flatten(),
            );
      }

      const authRes = await this.authenticateRequest(parsedCall.data._meta);
      if (!authRes.ok) {
        await this.emitAudit({
          method: 'tools/call',
          toolName: parsedCall.data.name,
          outcome: 'UNAUTHORIZED',
          detail: authRes.error.reason,
        });
        return isNotification
          ? null
          : makeJsonRpcError(id, authRes.error.code, authRes.error.message);
      }

      const tool = this.tools.get(parsedCall.data.name);
      if (!tool) {
        return isNotification
          ? null
          : makeJsonRpcError(
              id,
              MCP_JSONRPC_ERROR.INVALID_PARAMS,
              `Unknown MCP tool: ${parsedCall.data.name}`,
            );
      }

      const authz = authorizeMCPTool(authRes.context, tool);
      if (!authz.authorized) {
        await this.emitAudit({
          method: 'tools/call',
          toolName: tool.name,
          workspaceId: authRes.context.workspaceId,
          keyId: authRes.context.keyId,
          outcome: 'FORBIDDEN',
          detail: authz.reason,
        });
        return isNotification
          ? null
          : makeJsonRpcError(id, MCP_JSONRPC_ERROR.FORBIDDEN, authz.reason);
      }

      const parsedArgs = tool.zodSchema.safeParse(parsedCall.data.arguments);
      if (!parsedArgs.success) {
        return isNotification
          ? null
          : makeJsonRpcError(
              id,
              MCP_JSONRPC_ERROR.INVALID_PARAMS,
              `Invalid arguments for tool ${tool.name}`,
              parsedArgs.error.flatten(),
            );
      }

      try {
        const result = await tool.handler(parsedArgs.data, {
          auth: authRes.context,
          requestId: id,
        });

        await this.emitAudit({
          method: 'tools/call',
          toolName: tool.name,
          workspaceId: authRes.context.workspaceId,
          keyId: authRes.context.keyId,
          outcome: 'ALLOWED',
        });

        return isNotification ? null : makeJsonRpcSuccess(id, result);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Tool execution error';
        await this.emitAudit({
          method: 'tools/call',
          toolName: tool.name,
          workspaceId: authRes.context.workspaceId,
          keyId: authRes.context.keyId,
          outcome: 'ERROR',
          detail: message,
        });
        return isNotification
          ? null
          : makeJsonRpcError(id, MCP_JSONRPC_ERROR.INTERNAL_ERROR, message);
      }
    }

    return isNotification
      ? null
      : makeJsonRpcError(
          id,
          MCP_JSONRPC_ERROR.METHOD_NOT_FOUND,
          `Method not found: ${req.method}`,
        );
  }
}

export function createMCPServer(options?: MCPServerOptions): MCPServer {
  return new MCPServer(options);
}

/**
 * Attaches an MCPServer instance to newline-delimited JSON-RPC over stdin/stdout streams.
 */
export class StdioMCPTransport {
  private readonly server: MCPServer;
  private readonly stdin: NodeJS.ReadableStream;
  private readonly stdout: NodeJS.WritableStream;
  private rl: readline.Interface | null = null;

  constructor(params: {
    server: MCPServer;
    stdin?: NodeJS.ReadableStream;
    stdout?: NodeJS.WritableStream;
  }) {
    this.server = params.server;
    this.stdin = params.stdin ?? process.stdin;
    this.stdout = params.stdout ?? process.stdout;
  }

  public start(): void {
    if (this.rl) return;
    this.rl = readline.createInterface({
      input: this.stdin,
      crlfDelay: Infinity,
    });

    this.rl.on('line', (line) => {
      void this.handleLine(line);
    });
  }

  public async handleLine(line: string): Promise<void> {
    const trimmed = line.trim();
    if (!trimmed) return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      const errResp = makeJsonRpcError(
        null,
        MCP_JSONRPC_ERROR.PARSE_ERROR,
        'Parse error: invalid JSON payload',
      );
      this.stdout.write(`${JSON.stringify(errResp)}\n`);
      return;
    }

    const response = await this.server.handleMessage(parsed);
    if (response) {
      this.stdout.write(`${JSON.stringify(response)}\n`);
    }
  }

  public close(): void {
    this.rl?.close();
    this.rl = null;
  }
}
