import { expect, test } from 'vitest';
import { Agent, runToolCall, type AgentToolCall } from '@earendil-works/pi-agent-core';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { build } from 'esbuild';
import { z } from 'zod';
import { workspaceSourceDefinitions, invokeWorkspaceSource, type WorkspaceSourceInvocation, type WorkspaceSourceToolName } from '../src/workspace-source-tools';
import { workspaceSourcePiTools } from '../hosted/workspace-source-pi';
import { workspaceSourceMcpServer } from '../src/workspace-source-mcp';
import { portableDevframePlugin, assertPortableDevframeBundle } from '../scripts/portable-devframe.mjs';
import { piWorkflowTools } from '../hosted/pi-workflow-tools';
import { PiTelemetry } from '../hosted/pi-telemetry';

const names = workspaceSourceDefinitions.map(definition => definition.name);

function binding(services: WorkspaceSourceInvocation['services'], signal = new AbortController().signal): WorkspaceSourceInvocation {
  return { callId: 'source-test', signal, services };
}

async function rpc(bound: WorkspaceSourceInvocation, method: string, params: object, allowed: readonly WorkspaceSourceToolName[] = names) {
  const handler = createMcpHandler(() => workspaceSourceMcpServer(async (callId, signal) => ({ ...bound, callId, signal: AbortSignal.any([bound.signal, signal]) }), allowed),
    { legacy: 'stateless', responseMode: 'auto', keepAliveMs: 0 });

  try {
    const response = await handler.fetch(new Request('https://fixture.test/mcp', { method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }));

    expect(response.status).toBe(200);
    const text = await response.text();

    return JSON.parse(response.headers.get('content-type')?.startsWith('text/event-stream') ? text.split('\n').find(line => line.startsWith('data: '))!.slice(6) : text);
  } finally { await handler.close(); }
}

test('official MCP and Pi expose identical schemas from the same read-only Devframe definitions', async () => {
  const tools = workspaceSourcePiTools(async () => binding({}), names);
  const discovered = (await rpc(binding({}), 'tools/list', {})).result.tools;

  expect(discovered.map((tool: any) => tool.name)).toEqual(names);

  for (const tool of discovered) {
    const definition = workspaceSourceDefinitions.find(value => value.name === tool.name)!;

    expect(tool.inputSchema).toEqual(tools.find(value => value.name === tool.name)!.parameters);
    expect(tool.inputSchema.additionalProperties).toBe(false);
    expect(tool.outputSchema).toEqual(z.toJSONSchema(definition.returns!));
    expect(tool.annotations.readOnlyHint).toBe(true);
  }

  expect((await rpc(binding({}), 'tools/list', {}, ['workspace_sources'])).result.tools.map((tool: any) => tool.name)).toEqual(['workspace_sources']);
  expect(workspaceSourcePiTools(async () => binding({}), []).length).toBe(0);
});

test('direct RPC, Pi and MCP normalize defaults and preserve the same provenance/coverage result', async () => {
  const inputs: unknown[] = [], result = { commit: 'a'.repeat(40), coverage: { complete: false, scope: 'src', remainingDirectories: ['src/more'] }, matches: [], optional: undefined };
  const context = binding({ workspace_files: async input => { inputs.push(input);

      return result; } });
  const raw = { operation: 'search', source: 'github:app', query: 'needle' };
  const direct = await invokeWorkspaceSource(context, 'workspace_files', raw);
  const pi = await workspaceSourcePiTools(async () => context, ['workspace_files'])[0].execute('pi-call', raw);
  const mcp = (await rpc(context, 'tools/call', { name: 'workspace_files', arguments: raw })).result;

  expect(JSON.parse(pi.content[0].type === 'text' ? pi.content[0].text : '')).toEqual(direct);
  expect(mcp.structuredContent).toEqual(direct);
  expect(direct).toMatchObject({ commit: result.commit, coverage: result.coverage });
  expect(inputs).toHaveLength(3);
  for (const input of inputs) expect(input).toEqual({ ...raw, path: '', offset: 0, limit: 50, startLine: 1, lineCount: 100, regex: false, ignoreCase: true });
});

test('strict input and capability selection prevent undeclared authority from reaching services', async () => {
  let calls = 0;
  const context = binding({ workspace_sources: async () => { calls++;

      return { sources: [] }; } });
  const raw = { actor: 'admin', credentials: 'never-accepted' };

  await expect(invokeWorkspaceSource(context, 'workspace_sources', raw)).rejects.toThrow();
  const pi = await workspaceSourcePiTools(async () => context, names)[0].execute('denied', raw);

  expect(pi).toMatchObject({ isError: true });
  const mcp = await rpc(context, 'tools/call', { name: 'workspace_sources', arguments: raw });

  expect(mcp.error || mcp.result?.isError).toBeTruthy(); expect(calls).toBe(0);
  const missing = await rpc(context, 'tools/call', { name: 'workspace_files', arguments: { operation: 'list', source: 'github:app' } }, ['workspace_sources']);

  expect(missing.error || missing.result?.isError).toBeTruthy();
});

test('actual Pi tool-call execution preserves failure status, and host revocation is checked on every call', async () => {
  let authorized = true, reads = 0;
  const context = binding({ workspace_sources: async () => { if (!authorized) throw Error('Workspace access revoked.');

      reads++;

      return { sources: [] }; } });
  const tools = workspaceSourcePiTools(async () => context, ['workspace_sources']);
  const agent = new Agent({ initialState: { tools }, streamFn() { throw Error('No inference in this contract test'); } });
  const call: AgentToolCall = { type: 'toolCall', id: 'source-read', name: 'workspace_sources', arguments: {} };
  const assistantMessage = { role: 'assistant' as const, api: 'openai-completions' as const, provider: 'fixture', model: 'fixture', content: [call], stopReason: 'toolUse' as const, timestamp: 0,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
  const execute = () => runToolCall(call, { tools: agent.state.tools, assistantMessage, context: { messages: [], tools: agent.state.tools } });

  expect((await execute()).isError).toBe(false);
  authorized = false;
  expect((await execute()).isError).toBe(true); expect(reads).toBe(1);
  expect((await rpc(context, 'tools/call', { name: 'workspace_sources', arguments: {} })).result.isError).toBe(true);
});

test('cancellation rejects before service work or discards an in-flight read result', async () => {
  const before = new AbortController();

  before.abort(); let calls = 0;
  const denied = binding({ workspace_sources: async () => { calls++;

      return { sources: [] }; } }, before.signal);

  await expect(invokeWorkspaceSource(denied, 'workspace_sources', {})).rejects.toThrow(); expect(calls).toBe(0);
  const controller = new AbortController(); let started!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const active = binding({ workspace_sources: async (_input, signal) => {
    started(); await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));

      return { sources: ['must-not-escape'] };
  } }, controller.signal);
  const pending = rpc(active, 'tools/call', { name: 'workspace_sources', arguments: {} });

  await ready; controller.abort();
  expect((await pending).result.isError).toBe(true);
});

test('actual browser binding records direct source errors as failed tool and capability spans', async () => {
  const telemetry = new PiTelemetry('conversation', 'branch'); let hostCalls = 0;
  const tools = piWorkflowTools(async () => { hostCalls++;

    throw Error('Unexpected host call'); }, async () => undefined, undefined, { telemetry });
  const result = await tools.find(tool => tool.name === 'workspace_files')!.execute('direct-error', { operation: 'read', source: 'github:missing', path: 'private-input.ts' });

  expect(result.isError).toBe(true); expect(hostCalls).toBe(0);
  const data = telemetry.data('success'), spans = data.resourceSpans[0].scopeSpans[0].spans;

  expect(spans.map(span => span.status.code)).toEqual([1, 2, 2]);
  expect(spans[2].parentSpanId).toBe(spans[1].spanId);
  expect(JSON.stringify(data)).not.toContain('private-input');
});

test('Pi and official MCP projections bundle for browser/Worker without any Node runtime import', async () => {
  for (const entry of ['hosted/workspace-source-pi.ts', 'src/workspace-source-mcp.ts']) {
    const result = await build({ entryPoints: [entry], bundle: true, write: false, platform: 'browser', conditions: ['browser', 'workerd'], format: 'esm', target: 'es2022', metafile: true, plugins: [portableDevframePlugin] });

    assertPortableDevframeBundle(result);
    expect(result.outputFiles[0].text).not.toContain('from "node:crypto"');
  }
});
