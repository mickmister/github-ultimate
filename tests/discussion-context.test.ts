import { describe, it, expect } from 'vitest';
import { DiscussionRegistry, unavailableDiscussionImages } from '../hosted/discussion-context';
import { messagesSchema } from '../hosted/pi-session';
import type { AgentMessage } from '@earendil-works/pi-agent-core';

const context = { boardId: 'board', objectId: 'object', objectRevision: '1', source: { imageId: 'image', revision: '1' }, region: { id: 'region', revision: '1', x: 0, y: 0, width: 1, height: 1 } };
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';

describe('reference-only discussion image results', () => {
  it('re-resolves before every model request, persists no pixels, denies replaced originals after wire restore', async () => {
    let available = true, reads = 0;
    const registry = new DiscussionRegistry({ scope: 'scope', contexts: [context] }, { scope: 'scope', current: () => true, read: async () => { reads++;

        if (!available) throw Error('Original missing');

        return { base64: png, mimeType: 'image/png' }; } });

    expect(registry.tools().map(tool => tool.name)).toEqual(['discussion_context', 'discussion_image']);
    const result = await registry.tools()[1].execute('call', { index: '0', variant: 'crop' });
    const messages: AgentMessage[] = [{ role: 'toolResult', toolCallId: 'call', toolName: 'discussion_image', content: result.content, isError: false, timestamp: 0 }];
    const wire = JSON.stringify(messages);

    expect(wire).not.toContain(png);
    const restored = messagesSchema.parse(JSON.parse(wire));

    expect((await registry.hydrate(restored))[0]).toMatchObject({ content: [{ type: 'image', data: png, mimeType: 'image/png' }] });
    available = false;
    expect((await registry.hydrate(restored))[0]).toMatchObject({ content: [{ type: 'text', text: expect.stringContaining('Original missing') }] });
    expect(reads).toBe(3); expect(JSON.stringify(restored)).toBe(wire);
    expect(JSON.stringify(unavailableDiscussionImages(restored))).toContain('unavailable until');
  });
  it('retains exact successive admissions independently of current tool indices, with bounded restore', async () => {
    const access = { scope: 'scope', current: () => true, read: async () => ({ base64: png, mimeType: 'image/png' as const }) };
    const first = new DiscussionRegistry({ scope: 'scope', contexts: [context] }, access);
    const result = await first.tools()[1].execute('old', { index: '0', variant: 'crop' });
    const messages: AgentMessage[] = [{ role: 'toolResult', toolCallId: 'old', toolName: 'discussion_image', content: result.content, isError: false, timestamp: 0 }];
    const next = { ...context, region: { ...context.region, id: 'fresh-region' } };
    const second = new DiscussionRegistry({ scope: 'scope', contexts: [next] }, access, first.history);
    const third = new DiscussionRegistry({ scope: 'scope', contexts: [{ ...context, objectId: 'different' }] }, access, JSON.parse(JSON.stringify(second.history)));

    expect(third.admission.contexts).toHaveLength(1);
    expect(third.history.contexts).toHaveLength(3);
    expect(JSON.stringify(await third.hydrate(messages))).toContain(png);
    expect(JSON.stringify(await new DiscussionRegistry(third.admission, access).hydrate(messages))).toContain('not admitted');
    const full = { scope: 'scope', contexts: Array.from({ length: 100 }, (_, i) => ({ ...context, objectId: String(i) })) };

    expect(() => new DiscussionRegistry(third.admission, access, full)).toThrow();
    expect(first.history.contexts).toHaveLength(1);
  });
  it('rejects unknown indices, scope mismatch, unadmitted history and lifecycle changes', async () => {
    let active = true;
    const access = { scope: 'scope', current: () => active, read: async () => { active = false;

        return { base64: png, mimeType: 'image/png' as const }; } };

    expect(() => new DiscussionRegistry({ scope: 'other', contexts: [context] }, access)).toThrow('authority');
    const registry = new DiscussionRegistry({ scope: 'scope', contexts: [context] }, access);

    await expect(registry.tools()[1].execute('call', { index: '99', variant: 'original' })).rejects.toThrow('unavailable');
    await expect(registry.tools()[1].execute('call', { index: '0', variant: 'original' })).rejects.toThrow('authority');
  });
});
