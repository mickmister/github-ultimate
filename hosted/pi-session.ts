import type { ChatMessage } from './pi-chat-contract';
import { z } from 'zod';

const text = z.object({ type: z.literal('text'), text: z.string().max(2 * 1024 * 1024), textSignature: z.string().max(10000).optional() }).strict();
const toolCall = z.object({ type: z.literal('toolCall'), id: z.string().min(1).max(200), name: z.string().min(1).max(100), arguments: z.record(z.string(), z.json()) }).strict();
const thinking = z.object({ type: z.literal('thinking'), thinking: z.string().max(2 * 1024 * 1024), thinkingSignature: z.string().max(2 * 1024 * 1024).optional(), redacted: z.boolean().optional() }).strict();
const count = z.number().nonnegative();
const usage = z.object({ input: count, output: count, cacheRead: count, cacheWrite: count, totalTokens: count, cost: z.object({ input: count, output: count, cacheRead: count, cacheWrite: count, total: count }) });
// Parse only the supported text/tool transcript. Rebuild tools and the system prompt
// from the current application, never deserialize executable tools from S3.
const message = z.discriminatedUnion('role', [
  z.object({ role: z.literal('user'), content: z.union([z.string(), z.array(text)]), timestamp: count }),
  z.object({ role: z.literal('assistant'), content: z.array(z.union([text, thinking, toolCall])), api: z.enum(['openai-completions', 'openai-codex-responses']), provider: z.literal('extension'), model: z.string().max(200), providerThinkingLevel: z.string().max(1000).optional(), durationMs: count.optional(), rawStopReason: z.string().max(1000).optional(), thinkingLevel: z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh']).optional(), responseId: z.string().max(1000).optional(), responseModel: z.string().max(200).optional(), endTurn: z.boolean().optional(), usage, stopReason: z.enum(['stop', 'length', 'toolUse', 'error', 'aborted']), errorMessage: z.string().optional(), timestamp: count }),
  z.object({ role: z.literal('toolResult'), toolCallId: z.string().min(1), toolName: z.string(), content: z.array(text), details: z.json().optional(), usage: usage.optional(), durationMs: count.optional(), nestedCalls: z.object({ calls: z.array(z.object({ id: z.string(), name: z.string(), arguments: z.record(z.string(), z.json()).optional(), argumentsBytes: count.optional(), status: z.enum(['ok', 'error', 'unfinished']), durationMs: count.optional(), error: z.string().optional() })), complete: z.boolean() }).optional(), isError: z.boolean(), timestamp: count }),
]) satisfies z.ZodType<ChatMessage>;
export const messagesSchema = z.array(message).max(2000);
export function validateTranscript(messages: z.infer<typeof messagesSchema>) {
  const pending = new Map<string, string>(), seen = new Set<string>();
  for (const item of messages) {
    if (item.role === 'toolResult') {
      if (pending.get(item.toolCallId) !== item.toolName) throw new Error('Checkpoint has an unmatched tool result.');
      pending.delete(item.toolCallId);
    } else {
      if (pending.size) throw new Error('Checkpoint has unresolved tool calls; automatic replay is disabled.');
      if (item.role === 'assistant') for (const call of item.content) if (call.type === 'toolCall') {
        if (seen.has(call.id)) throw new Error('Checkpoint has duplicate tool call IDs.');
        seen.add(call.id); pending.set(call.id, call.name);
      }
    }
  }
  if (pending.size) throw new Error('Checkpoint has unresolved tool calls; automatic replay is disabled.');
}
