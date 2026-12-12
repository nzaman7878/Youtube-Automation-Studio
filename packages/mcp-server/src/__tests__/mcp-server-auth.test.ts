import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { UserRole } from '@yt-studio/shared';
import {
  createMCPServer,
  InMemoryMCPKeyStore,
  MCP_JSONRPC_ERROR,
  MCP_PROTOCOL_VERSION,
  RemoteHttpMCPKeyVerifier,
  StdioMCPTransport,
  type MCPAuditEvent,
} from '../index.js';

describe('Phase 95: MCP Server Skeleton, API Key Auth & Stdio Transport', () => {
  it('authenticates initialize handshake via workspace API key and lists authorized tools', async () => {
    const keyStore = new InMemoryMCPKeyStore();
    keyStore.registerPlaintextKey({
      keyId: 'key-reader-1',
      plaintextKey: 'ytk_live_reader_secret_token_001',
      workspaceId: 'ws-alpha',
      role: UserRole.VIEWER,
      scopes: ['mcp:read', 'videos:read'],
    });

    const auditEvents: MCPAuditEvent[] = [];
    const server = createMCPServer({
      verifier: keyStore,
      onAuditEvent: (ev) => {
        auditEvents.push(ev);
      },
    });

    server.registerTool({
      name: 'update_video_metadata',
      description: 'Write tool requiring videos:write and EDITOR role',
      inputSchema: {
        type: 'object',
        properties: { title: { type: 'string' } },
        required: ['title'],
      },
      zodSchema: z.object({ title: z.string().min(1) }),
      requiredScopes: ['videos:write'],
      minimumRole: UserRole.EDITOR,
      handler: (input) => ({
        content: [{ type: 'text', text: `Updated ${input.title}` }],
      }),
    });

    // Unauthenticated ping fails before initialize
    const unauthPing = await server.handleMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'ping',
    });
    expect(unauthPing).toMatchObject({
      id: 1,
      error: { code: MCP_JSONRPC_ERROR.UNAUTHORIZED },
    });

    // Initialize with valid key
    const initRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 2,
      method: 'initialize',
      params: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        clientInfo: { name: 'antigravity-client', version: '1.0.0' },
        auth: { apiKey: 'ytk_live_reader_secret_token_001' },
      },
    });
    expect(initRes).toMatchObject({
      jsonrpc: '2.0',
      id: 2,
      result: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        serverInfo: { name: '@yt-studio/mcp-server' },
        workspaceContext: {
          workspaceId: 'ws-alpha',
          role: UserRole.VIEWER,
        },
      },
    });

    // Notification returns null
    const notifRes = await server.handleMessage({
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    });
    expect(notifRes).toBeNull();

    // tools/list hides write tool from VIEWER without videos:write scope
    const listRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/list',
    });
    expect(listRes).toMatchObject({
      id: 3,
      result: {
        tools: [{ name: 'workspace_whoami' }],
      },
    });

    // Calling workspace_whoami succeeds
    const whoamiRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'workspace_whoami', arguments: {} },
    });
    expect(whoamiRes).toMatchObject({
      id: 4,
      result: {
        structuredContent: {
          workspaceId: 'ws-alpha',
          role: UserRole.VIEWER,
          scopes: ['mcp:read', 'videos:read'],
        },
      },
    });

    // Calling write tool directly is blocked with FORBIDDEN (-32003) and audited
    const forbiddenCall = await server.handleMessage({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'update_video_metadata',
        arguments: { title: 'Blocked Edit' },
      },
    });
    expect(forbiddenCall).toMatchObject({
      id: 5,
      error: { code: MCP_JSONRPC_ERROR.FORBIDDEN },
    });
    expect(auditEvents.some((e) => e.outcome === 'FORBIDDEN')).toBe(true);
  });

  it('rejects revoked, expired, and unknown keys and validates tool schemas with Zod', async () => {
    const now = new Date('2026-12-12T12:00:00Z');
    const keyStore = new InMemoryMCPKeyStore(() => now);
    keyStore.registerPlaintextKey({
      keyId: 'key-revoked',
      plaintextKey: 'ytk_live_revoked_001',
      workspaceId: 'ws-1',
      role: UserRole.ADMIN,
      scopes: ['mcp:read', 'videos:write'],
    });
    keyStore.revokeKey('key-revoked');

    keyStore.registerPlaintextKey({
      keyId: 'key-expired',
      plaintextKey: 'ytk_live_expired_001',
      workspaceId: 'ws-1',
      role: UserRole.ADMIN,
      scopes: ['mcp:read'],
      expiresAt: new Date('2026-12-11T00:00:00Z'),
    });

    keyStore.registerPlaintextKey({
      keyId: 'key-editor',
      plaintextKey: 'ytk_live_editor_001',
      workspaceId: 'ws-1',
      role: UserRole.EDITOR,
      scopes: ['mcp:read', 'videos:write'],
    });

    const server = createMCPServer({ verifier: keyStore });
    server.registerTool({
      name: 'update_video_metadata',
      description: 'Updates title safely',
      inputSchema: { type: 'object' },
      zodSchema: z.object({ title: z.string().min(3).max(100) }),
      requiredScopes: ['videos:write'],
      minimumRole: UserRole.EDITOR,
      handler: (input) => ({
        content: [{ type: 'text', text: input.title }],
      }),
    });

    const revokedRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 10,
      method: 'initialize',
      params: { auth: { apiKey: 'ytk_live_revoked_001' } },
    });
    expect(revokedRes).toMatchObject({
      error: {
        code: MCP_JSONRPC_ERROR.UNAUTHORIZED,
        data: { code: 'REVOKED_KEY' },
      },
    });

    const expiredRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 11,
      method: 'initialize',
      params: { _meta: { authorization: 'Bearer ytk_live_expired_001' } },
    });
    expect(expiredRes).toMatchObject({
      error: {
        code: MCP_JSONRPC_ERROR.UNAUTHORIZED,
        data: { code: 'EXPIRED_KEY' },
      },
    });

    // Authenticate editor via _meta bearer per-call & test Zod validation + success
    const badArgsRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: {
        name: 'update_video_metadata',
        arguments: { title: 'Hi' },
        _meta: { authorization: 'Bearer ytk_live_editor_001' },
      },
    });
    expect(badArgsRes).toMatchObject({
      id: 12,
      error: { code: MCP_JSONRPC_ERROR.INVALID_PARAMS },
    });

    const validWriteRes = await server.handleMessage({
      jsonrpc: '2.0',
      id: 13,
      method: 'tools/call',
      params: {
        name: 'update_video_metadata',
        arguments: { title: 'Production Quota Guide' },
        _meta: { authorization: 'Bearer ytk_live_editor_001' },
      },
    });
    expect(validWriteRes).toMatchObject({
      id: 13,
      result: {
        content: [{ type: 'text', text: 'Production Quota Guide' }],
      },
    });
  });

  it('handles newline-delimited stdio JSON-RPC framing, parse errors, and remote HTTP verifier', async () => {
    const keyStore = new InMemoryMCPKeyStore();
    keyStore.registerPlaintextKey({
      keyId: 'key-stdio',
      plaintextKey: 'ytk_live_stdio_001',
      workspaceId: 'ws-stdio',
      role: UserRole.OWNER,
      scopes: ['mcp:read'],
    });

    const server = createMCPServer({
      verifier: keyStore,
      defaultApiKey: 'ytk_live_stdio_001',
    });

    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const writtenLines: string[] = [];
    stdout.on('data', (chunk: Buffer) => {
      writtenLines.push(chunk.toString('utf8'));
    });

    const transport = new StdioMCPTransport({ server, stdin, stdout });
    await transport.handleLine('{bad json');
    await transport.handleLine(
      JSON.stringify({ jsonrpc: '2.0', id: 20, method: 'ping' }),
    );
    await transport.handleLine(
      JSON.stringify({ jsonrpc: '2.0', id: 21, method: 'unknown/method' }),
    );
    transport.close();

    const parsed0 = JSON.parse(writtenLines[0]!) as { error: { code: number } };
    expect(parsed0.error.code).toBe(MCP_JSONRPC_ERROR.PARSE_ERROR);

    const parsed1 = JSON.parse(writtenLines[1]!) as { id: number; result: object };
    expect(parsed1).toEqual({ jsonrpc: '2.0', id: 20, result: {} });

    const parsed2 = JSON.parse(writtenLines[2]!) as { error: { code: number } };
    expect(parsed2.error.code).toBe(MCP_JSONRPC_ERROR.METHOD_NOT_FOUND);

    // RemoteHttpMCPKeyVerifier check
    const mockFetch = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({
          success: true,
          data: {
            keyId: 'remote-1',
            keyPrefix: 'ytk_live_remot...',
            workspaceId: 'ws-remote',
            role: UserRole.ADMIN,
            scopes: ['mcp:read', 'videos:read'],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    const remoteVerifier = new RemoteHttpMCPKeyVerifier({
      apiBaseUrl: 'http://localhost:4000/',
      fetchImpl: mockFetch,
    });
    const remoteAuth = await remoteVerifier.verifyApiKey('ytk_live_remote_key');
    expect(remoteAuth).toMatchObject({
      authenticated: true,
      context: { workspaceId: 'ws-remote', role: UserRole.ADMIN },
    });
  });
});
