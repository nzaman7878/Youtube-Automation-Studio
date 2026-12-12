#!/usr/bin/env node
import { RemoteHttpMCPKeyVerifier } from './auth.js';
import { createMCPServer, StdioMCPTransport } from './server.js';

export function startStdioMcpCli(): StdioMCPTransport {
  const apiUrl = process.env['YT_STUDIO_API_URL'] ?? 'http://localhost:4000';
  const defaultApiKey = process.env['YT_STUDIO_API_KEY'];

  const server = createMCPServer({
    verifier: new RemoteHttpMCPKeyVerifier({ apiBaseUrl: apiUrl }),
    ...(defaultApiKey ? { defaultApiKey } : {}),
  });

  const transport = new StdioMCPTransport({ server });
  transport.start();
  return transport;
}

if (
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith('cli.js')
) {
  startStdioMcpCli();
}
