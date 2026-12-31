import { MobilePiStore } from '../../../src/mobile-pi-store';
import { mobileInferenceRecordSchema, mobileInferenceSecretFields } from '../../../src/mobile-inference-record';
import { InferenceConnections } from '../../../src/inference-connections';
import { MobilePi } from '../../../src/mobile-pi';
import { S3Connections, type S3ConnectionRecord } from '../../../src/s3-connections';
import { mobileS3Sign } from '../../../src/mobile-s3-sign';

const metadata = new Map<string, string>(), vault = new Map<string, string>();
const store = new MobilePiStore('inference', { getItem: async key => metadata.get(key) ?? null, setItem: async (key, value) => { metadata.set(key, value); } }, { getItem: async key => vault.get(key) ?? null, setItem: async (key, value) => { vault.set(key, value); }, removeItem: async key => { vault.delete(key); } }, () => crypto.randomUUID(), mobileInferenceRecordSchema, mobileInferenceSecretFields);
const state = { approved: false, polls: 0, holdCode: false, s3Status: 0, s3Writes: 0, holdS3: false, s3Waiting: false };
let releaseCode: (() => void) | undefined;
let releaseS3: (() => void) | undefined;

const fetcher: typeof fetch = async url => {
  if (String(url).endsWith('/codex/responses')) return new Response('data: {"type":"response.output_text.delta","delta":"OK"}\n\n', { headers: { 'content-type': 'text/event-stream' } });

  if (String(url).endsWith('/usercode')) {
    if (state.holdCode) await new Promise<void>(resolve => { releaseCode = resolve; });

    return Response.json({ device_auth_id: 'fixture-device', user_code: 'NATIVE-1234', interval: 1 });
  }

  if (String(url).endsWith('/deviceauth/token')) { state.polls++;

    return state.approved ? Response.json({ authorization_code: 'fixture-code', code_verifier: 'fixture-verifier' }) : Response.json({}, { status: 403 }); }

  return Response.json({ access_token: `header.${btoa(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'fixture-account' } }))}.fixture-access`, refresh_token: 'fixture-refresh', expires_in: 3600 });
};

const s3: S3ConnectionRecord = { id: crypto.randomUUID(), revision: crypto.randomUUID(), name: 'Saved R2', endpoint: 'https://account.r2.cloudflarestorage.com/', bucket: 'chats', prefix: 'pilot/', region: 'auto', addressing: 'path', accessKeyId: 'PRIVATE_ACCESS', secretAccessKey: 'PRIVATE_SECRET', allowRead: true, allowUpload: true, allowOverwrite: false, hostedGrants: [{ origin: 'https://agent.example', subpath: '/pi-web/' }] };
const s3Records = new Map([[s3.id, s3]]), objects = new Map([['pilot/existing.json', '{}']]);

const s3Fetcher: typeof fetch = async input => {
  const request = input as Request, url = new URL(request.url);

  if (state.holdS3) await new Promise<void>(resolve => { state.s3Waiting = true;

    releaseS3 = () => { state.holdS3 = false; state.s3Waiting = false; resolve(); }; });

  if (state.s3Status) return new Response('<Error><Code>NotImplemented</Code><Message>PRIVATE_SECRET</Message></Error>', { status: state.s3Status });

  if (url.searchParams.has('list-type')) return new Response('<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>pilot/existing.json</Key><Size>2</Size></Contents></ListBucketResult>');

  const key = decodeURIComponent(url.pathname.slice('/chats/'.length));

  if (request.method === 'PUT') { state.s3Writes++; objects.set(key, await request.text());

    return new Response(null); }

  return new Response(objects.get(key) ?? '{}');
};

export const pi = new MobilePi(new S3Connections({ all: async () => [...s3Records.values()], get: async id => s3Records.get(id), put: async record => { s3Records.set(record.id, record); }, remove: async id => { s3Records.delete(id); } }, s3Fetcher, undefined, undefined, undefined, mobileS3Sign), new InferenceConnections(store, fetcher));
(window as any).__chatgptFixture = { state, releaseCode: () => releaseCode?.(), releaseS3: () => releaseS3?.(), list: () => pi.inference.handle({ operation: 'list' }) };
