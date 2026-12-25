import { z } from 'zod';

export const maxPiTelemetryBytes = 128 * 1024;
export const maxPiTelemetrySpans = 256;
export const maxPiTelemetryParquetBytes = 512 * 1024;
const traceId = z.string().regex(/^[a-f0-9]{32}$/);
const spanId = z.string().regex(/^[a-f0-9]{16}$/);
const attributes = z.array(z.object({
  key: z.enum(['service.name', 'service.version', 'host.transport', 'pi.conversation.id', 'pi.branch.id', 'gen_ai.tool.name', 'pi.tool.call_id', 'pi.capability.name', 'pi.phase.name', 'pi.outcome', 'pi.dropped_spans', 'mobile.batch.id', 'mobile.operation.name', 'mobile.platform', 'http.request.method', 'http.response.status_code', 'client.page.id', 'client.operation.name', 'extension.batch.id', 'extension.operation.name']),
  value: z.union([z.object({ stringValue: z.string().max(128) }).strict(), z.object({ intValue: z.string().regex(/^\d{1,10}$/) }).strict()]),
}).strict()).max(8);
const span = z.object({
  traceId, spanId, parentSpanId: spanId.optional(),
  name: z.enum(['pi.agent.invocation', 'pi.agent.tool', 'pi.agent.capability', 'pi.chat.save', 'pi.chat.catalog', 'pi.chat.sources', 'pi.chat.model', 'mobile.app.batch', 'mobile.http.request', 'mobile.webview.load', 'mobile.app.lifecycle', 'mobile.connection.test', 'client.page.batch', 'client.page.initialize', 'client.browser.navigation', 'client.browser.first_paint', 'client.browser.first_contentful_paint', 'client.runtime.load', 'client.connections.inference', 'client.connections.s3', 'client.preferences.restore', 'client.previews.load', 'client.conversations.list', 'client.conversation.restore', 'client.beads.initialize', 'client.workspace_ci.load', 'client.transport.queue', 'client.transport.request', 'client.navigation', 'client.new_conversation.ready', 'client.chat.save', 'client.chat.sources', 'client.chat.model']), kind: z.literal(1),
  startTimeUnixNano: z.string().regex(/^\d{1,20}$/), endTimeUnixNano: z.string().regex(/^\d{1,20}$/),
  attributes, status: z.object({ code: z.union([z.literal(1), z.literal(2)]) }).strict(),
}).strict();

/** OTLP/JSON ExportTraceServiceRequest, deliberately restricted to performance metadata. */
export const piTelemetrySchema = z.object({ resourceSpans: z.array(z.object({
  resource: z.object({ attributes }).strict(),
  scopeSpans: z.array(z.object({ scope: z.object({ name: z.enum(['pi-agent-performance', 'mobile-app-performance', 'pi-client-performance', 'extension-api-performance']), version: z.literal('1') }).strict(), spans: z.array(span.extend({ name: span.shape.name.or(z.enum(['extension.api.batch', 'extension.http.request'])) })).min(1).max(maxPiTelemetrySpans + 1) }).strict()).length(1),
  }).strict()).length(1) }).strict();
export type PiTelemetryData = z.infer<typeof piTelemetrySchema>;
