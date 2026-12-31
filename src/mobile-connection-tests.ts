import { ConnectionError, type PublicConnection } from './connections';
import type { MobileGitHub } from './mobile-github';
import type { MobilePi } from './mobile-pi';
import type { PublicS3Connection, S3Listing, S3ReadResult } from './s3-protocol';
import type { InferenceHTTPChunk, InferenceHTTPResponse, PublicInferenceConnection } from './inference-protocol';
import type { PublicVdConnection } from './vd-protocol';
import type { VdConnections } from './vd-connections';
import { matchesMobileGrant, type MobileGrant } from './mobile-protocol';

export type ConnectionTestTarget = { kind: 'github'; connection: PublicConnection } | { kind: 's3'; connection: PublicS3Connection } | { kind: 'inference'; connection: PublicInferenceConnection } | { kind: 'vd'; connection: PublicVdConnection };
type Services = { github: Pick<MobileGitHub, 'settings' | 'hosted'>; pi: Pick<MobilePi, 'hosted' | 's3'>; vd: Pick<VdConnections, 'handle'>; newId(): string };
export type ConnectionCheck = { name: string; status: 'PASS' | 'FAIL' | 'SKIP'; detail: string };

/** Native-only orchestration; uses the same scoped brokers as the WebView. */
export async function testMobileConnection(services: Services, target: ConnectionTestTarget, grant: MobileGrant | undefined, write = false, current = () => true, documentURL?: string): Promise<ConnectionCheck[]> {
  const checks: ConnectionCheck[] = [], record = target.connection;

  async function check(name: string, work: () => Promise<string | { status: 'SKIP'; detail: string }>) {
    try { const value = await work();

      if (!current()) return false;

      checks.push(typeof value === 'string' ? { name, status: 'PASS', detail: value } : { name, ...value });

      return typeof value === 'string'; }
    catch (cause) {
      if (!current()) return false;

      checks.push({ name, status: 'FAIL', detail: cause instanceof Error && ['ConnectionError', 'VdError'].includes(cause.name) ? cause.message : 'Native storage, network or response unavailable. Unlock the device and retry.' });

      return false;
    }
  }

  const source = documentURL || (grant ? grant.origin + grant.subpath : '');
  const allowed = Boolean(grant && matchesMobileGrant(grant, source) && record.hostedGrants.some(item => matchesMobileGrant(item, source)));

  checks.push({ name: 'Deployment grant', status: allowed ? 'PASS' : 'FAIL', detail: allowed ? source : 'Grant this connection to the configured deployment scope. A bookmark alone does not grant connection access.' });

  if (target.kind === 'github') {
    const connection = target.connection;

    if (!await check('GitHub authorization', async () => {
      if (connection.authType === 'pat') {
        await services.github.settings({ operation: 'verifyPat', id: connection.id });

        return `PAT account ${connection.user?.login ?? ''} verified without OAuth refresh.`;
      }

      const installations = await services.github.settings({ operation: 'installations', id: connection.id }) as { id: number }[];

      return `${installations.length} installation(s) visible for this GitHub App.`;
    })) return checks;

    if (!connection.installation) { checks.push({ name: 'Repositories', status: 'FAIL', detail: 'No installation selected. Load installations and choose an account.' });

      return checks; }

    await check('Repositories', async () => {
      const repositories = await services.github.settings({ operation: 'repositories', id: connection.id }) as unknown[];

      return `${repositories.length} repository/repositories visible through the selected ${connection.authType === 'pat' ? 'PAT' : 'installation'}. Workspace discovery also requires the workspace storage repository to be accessible.`;
    });

    if (allowed) await check('WebView GitHub discovery', async () => {
      const values = await services.github.hosted(source, { operation: 'connections' }, current) as { id: string }[];

      if (!values.some(item => item.id === connection.id)) throw new ConnectionError('This connection is not available to the deployment. Check sign-in and installation selection.');

      return 'The deployment can discover this signed-in GitHub connection.';
    });

    if (allowed) await check('Workspace context', async () => {
      const context = await services.github.hosted(source, { operation: 'loadNavigation' }, current) as { repository: string; workspace: string } | null;

      return context ? `Remembered workspace: ${context.repository} / ${context.workspace}.` : { status: 'SKIP', detail: 'No remembered workspace for this page. If the workspace selector is empty, choose the default workspace store in Pi Web Settings → Runs, or open a URL containing repository and workspace.' };
    });

    return checks;
  }

  if (target.kind === 'vd') {
    await check('VD workspace API', async () => {
      const connection = target.connection;
      const result = await services.vd.handle({ operation: 'test', draft: { id: connection.id, name: connection.name, origin: connection.origin, headers: connection.headers.map(header => ({ name: header.name, mode: header.mode, ...(header.mode === 'plaintext' ? { value: header.value } : {}) })) } }) as { message: string };

      return result.message;
    });

    return checks;
  }

  if (!allowed) { checks.push({ name: 'Network test', status: 'SKIP', detail: 'The test uses the WebView’s actual authorization path; grant the scope, then test again.' });

    return checks; }

  const call = (request: object) => target.kind === 's3' ? services.pi.s3.handleHosted(source, request, current) : services.pi.hosted(source, request, current);

  if (target.kind === 's3') {
    const connection = target.connection, identity = { id: connection.id, revision: connection.revision };
    let listing: S3Listing | undefined;

    if (!connection.allowRead) { checks.push({ name: 'S3 list/read', status: 'FAIL', detail: 'Reads are disabled for this connection.' });

      return checks; }

    const listed = await check('S3 ListObjectsV2', async () => {
      listing = await call({ operation: 's3List', ...identity, prefix: connection.prefix }) as S3Listing;

      return `${listing.objects.length} object(s) on the first page. Endpoint, signature and bucket listing succeeded.`;
    });
    const sample = listing?.objects.find(item => item.size <= 8 * 1024 * 1024);

    if (listed && sample) await check('S3 object read', async () => { await call({ operation: 's3Read', ...identity, key: sample.key });

      return 'An existing object was read successfully; its contents are not displayed.'; });
    else if (listed) checks.push({ name: 'S3 object read', status: 'SKIP', detail: 'No object within the read limit was available. Use the save/readback test to verify a new object.' });

    if (write) {
      if (!connection.allowUpload) checks.push({ name: 'S3 save/readback', status: 'FAIL', detail: 'Uploads are disabled for this connection.' });
      else await check('S3 save/readback', async () => {
        const key = `${connection.prefix}.alohak-connection-tests/${services.newId()}.json`;
        const base64 = 'eyJhbG9oYWtDb25uZWN0aW9uVGVzdCI6dHJ1ZX0=';

        await call({ operation: 's3Upload', ...identity, key, base64, contentType: 'application/json' });
        const result = await call({ operation: 's3Read', ...identity, key }) as S3ReadResult;

        if ('missing' in result || result.base64 !== base64) throw new ConnectionError('S3 saved the test object but readback did not match.');

        return `Saved and verified ${key}. This small diagnostic object is retained; no existing object was replaced.`;
      });
    } else checks.push({ name: 'S3 save/readback', status: 'SKIP', detail: 'Use Test S3 save/readback to explicitly write a small diagnostic object.' });

    return checks;
  }

  const connection = target.connection, identity = { id: connection.id, revision: connection.revision, requestId: services.newId() };

  await check('Inference model request', async () => {
    try {
      const body = connection.provider === 'chatgpt' ? { input: [{ role: 'user', content: [{ type: 'input_text', text: 'Reply only OK.' }] }], instructions: 'This is a connection test. Reply only OK.' } : { messages: [{ role: 'user', content: 'Reply only OK.' }], max_tokens: 8 };
      const response = await call({ operation: 'inferenceOpen', ...identity, body: JSON.stringify(body) }) as InferenceHTTPResponse;

      if (response.status < 200 || response.status >= 300) throw new ConnectionError(`Inference returned HTTP ${response.status}. Check sign-in, endpoint, model and provider limits.`);

      let buffer = '';

      for (let sequence = 0; sequence < 16; sequence++) {
        const part = await call({ operation: 'inferenceRead', ...identity, sequence }) as InferenceHTTPChunk;

        buffer += part.text;

        if (buffer.length > 65536) break;

        const lines = buffer.split('\n');

        buffer = part.done ? '' : lines.pop() ?? '';

        for (const line of lines) {
          if (!line.startsWith('data:')) continue;

          const text = line.slice(5).trim();

          if (text === '[DONE]') continue;

          let event: any;

          try { event = JSON.parse(text); } catch { continue; }

          if (event?.error || ['error', 'response.failed', 'response.incomplete'].includes(event?.type)) throw new ConnectionError('The provider returned a streaming error. Check the selected model, authorization and usage limits.');

          if ((event?.type === 'response.output_text.delta' && typeof event.delta === 'string' && event.delta) || (Array.isArray(event?.choices) && event.choices.some((choice: any) => typeof choice?.delta?.content === 'string' && choice.delta.content))) return `Model ${connection.model} returned streamed text. The test request was cancelled after confirming output.`;
        }

        if (part.done) break;
      }

      throw new ConnectionError('The provider accepted the request but no model text was verified within the test limit.');
    } finally {
      // Cleanup may cancel this exact request even after the settings view closes.
      await services.pi.hosted(source, { operation: 'inferenceCancel', ...identity }, () => true).catch(() => {});
    }
  });

  return checks;
}
