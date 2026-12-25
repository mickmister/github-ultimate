import git, { type HttpClient } from 'isomorphic-git';
import web from 'isomorphic-git/http/web';

type FileSystem = Parameters<typeof git.init>[0]['fs'];
export type Measurement = { method: string; status: number; milliseconds: number; received: number; sent: number };
export type PilotInput = { operationId: string; path: string; text: string; expected: string | null };
export type PilotReceipt = { status: 'published'; commit: string; version: string } | { status: 'conflict' | 'pending'; commit: string };
type Intent = { input: string; commit: string; version: string; result?: PilotReceipt };
const encoder = new TextEncoder();
const limit = 8 * 1024 * 1024;

/** The same fetch-based smart-HTTPS transport runs in Node and browsers. No CORS
 * proxy, native Git, account API credential, or credential-bearing URL is used. */
export function pilotHTTP(remote: string, token: string, measurements: Measurement[], localTest = false): HttpClient {
  const base = new URL(remote);

  if (base.username || base.password || base.search || base.hash || !base.pathname.endsWith('.git') ||
    !(base.protocol === 'https:' && /^[a-zA-Z0-9-]+\.artifacts\.cloudflare\.net$/.test(base.hostname) ||
      localTest && base.protocol === 'http:' && base.hostname === '127.0.0.1')) throw Error('Expected an Artifacts HTTPS remote without credentials.');

  if (!token || /[\r\n]/.test(token)) throw Error('A repository token is required.');

  return { async request(request) {
    const url = new URL(request.url);

    if (url.origin !== base.origin || ![`${base.pathname}/info/refs`, `${base.pathname}/git-upload-pack`, `${base.pathname}/git-receive-pack`].includes(url.pathname)) throw Error('Git request escaped its repository.');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    const started = performance.now();
    let received = 0, sent = 0, status = 0;

    const finish = () => { clearTimeout(timeout); measurements.push({ method: request.method ?? 'GET', status, milliseconds: performance.now() - started, received, sent }); };

    const body = request.body;

    async function* boundedUpload() {
      for await (const chunk of body!) {
        sent += chunk.byteLength;

        if (sent > limit) throw Error('Pilot push exceeds 8 MiB.');

        yield chunk;
      }
    }

    try {
      const response = await web.request({ ...request, body: body ? boundedUpload() : undefined, signal: controller.signal,
        headers: { ...request.headers, Authorization: `Bearer ${token}` },
        fetchOptions: { mode: 'cors', credentials: 'omit', redirect: 'error' } });

      status = response.statusCode;
      const source = response.body;

      return { ...response, body: (async function* () {
        try {
          if (source) for await (const chunk of source) {
            received += chunk.byteLength;

            if (received > limit) { controller.abort();

                  throw Error('Pilot read exceeds 8 MiB.'); }

            yield chunk;
          }
        } finally { controller.abort(); finish(); }
      })() };
    } catch {
      controller.abort(); finish();

      throw Error('Git HTTPS request failed; check access, network, CORS and repository limits.');
    }
  } };
}

/** Bounded transport experiment, not a replacement for review authorization.
 * Each instance is one isolated client. It keeps uncertain commit identity until
 * explicitly retried; it never rebases, merges, or force-pushes a response. */
export class ArtifactsGitPilot {
  private intents = new Map<string, Intent>();
  private busy = false;
  private constructor(private fs: FileSystem, private dir: string, private url: string, private http: HttpClient, private branch: string) {}
  static async open(options: { fs: FileSystem; dir: string; url: string; http: HttpClient; branch?: string }) {
    const { fs, dir, url, http, branch = 'main' } = options;

    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,100}$/.test(branch)) throw Error('Invalid pilot branch.');

    const refs = await git.listServerRefs({ http, url });

    if (refs.length) await git.clone({ fs, http, dir, url, ref: branch, singleBranch: true, noCheckout: true });
    else await git.init({ fs, dir, defaultBranch: branch });

    return new ArtifactsGitPilot(fs, dir, url, http, branch);
  }
  private async head() {
    try { return await git.resolveRef({ fs: this.fs, dir: this.dir, ref: `refs/heads/${this.branch}` }); }
    catch (error) { if ((error as { code?: string }).code === 'NotFoundError') return null;

      throw error; }
  }
  async read(path: string, commit?: string) {
    const oid = commit ?? await this.head();

    if (!oid) return null;

    try {
      const value = await git.readBlob({ fs: this.fs, dir: this.dir, oid, filepath: path });

      return { version: value.oid, text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(value.blob) };
    } catch (error) { if ((error as { code?: string }).code === 'NotFoundError') return null;

      throw error; }
  }
  private async tree(parts: string[], blob: string, oid?: string): Promise<string> {
    const { fs, dir } = this;
    const entries = oid ? (await git.readTree({ fs, dir, oid })).tree : [];
    const [name, ...rest] = parts;
    const old = entries.find(entry => entry.path === name);

    if (old && old.type !== (rest.length ? 'tree' : 'blob')) throw Error('Path is not a regular document.');

    const next = rest.length ? await this.tree(rest, blob, old?.oid) : blob;

    return git.writeTree({ fs, dir, tree: [...entries.filter(entry => entry.path !== name), { path: name, mode: rest.length ? '040000' : '100644', type: rest.length ? 'tree' : 'blob', oid: next }] });
  }
  async save(input: PilotInput): Promise<PilotReceipt> {
    if (this.busy) throw Error('This pilot client already has an operation in progress.');

    if (!/^[A-Za-z0-9_-]{1,100}$/.test(input.operationId) || !/^documents\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(input.path) || input.path.split('/').some(part => part.toLowerCase() === '.git')) throw Error('Invalid operation or document path.');

    if (input.expected !== null && !/^[a-f0-9]{40}$/.test(input.expected)) throw Error('Expected a Git blob version or null.');

    const bytes = encoder.encode(input.text);

    if (bytes.length > 256_000 || new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) !== input.text) throw Error('Expected at most 256 KB of exact UTF-8 text.');

    this.busy = true;

    try {
      const serialized = JSON.stringify(input);
      let intent = this.intents.get(input.operationId);

      if (intent && intent.input !== serialized) throw Error('Operation identity cannot be reused with changed input.');

      if (intent?.result) return intent.result;

      if (!intent) {
        if (this.intents.size >= 16) throw Error('Pilot session operation limit reached.');

        if ([...this.intents.values()].some(item => !item.result)) throw Error('Reconcile the pending operation before starting another.');

        const parent = await this.head();

        if ((await this.read(input.path))?.version !== (input.expected ?? undefined)) return { status: 'conflict', commit: parent ?? '' };

        const version = await git.writeBlob({ fs: this.fs, dir: this.dir, blob: bytes });
        const base = parent ? (await git.readCommit({ fs: this.fs, dir: this.dir, oid: parent })).commit.tree : undefined;
        const tree = await this.tree(input.path.split('/'), version, base);
        const author = { name: 'Artifacts transport pilot', email: 'pilot@example.invalid', timestamp: Math.floor(Date.now() / 1000), timezoneOffset: 0 };
        const commit = await git.writeCommit({ fs: this.fs, dir: this.dir, commit: { tree, parent: parent ? [parent] : [], author, committer: author, message: `Pilot ${input.operationId}\n` } });

        intent = { input: serialized, commit, version };
        this.intents.set(input.operationId, intent);
        await git.writeRef({ fs: this.fs, dir: this.dir, ref: `refs/heads/${this.branch}`, value: commit, force: true });
      }

      // A previous attempt may already have published before its response was lost.
      const before = await this.reconcile(intent);

      if (before.status !== 'pending') { intent.result = before;

        return before; }

      try { await git.push({ fs: this.fs, dir: this.dir, http: this.http, url: this.url, ref: this.branch, remoteRef: this.branch, force: false }); }
      catch { /* An error does not establish whether receive-pack committed. */ }

      const result = await this.reconcile(intent);

      if (result.status !== 'pending') intent.result = result;

      return result;
    } finally { this.busy = false; }
  }
  private async reconcile(intent: Intent): Promise<PilotReceipt> {
    const { fs, dir, url, http, branch } = this;

    try {
      const fetched = await git.fetch({ fs, dir, http, url, ref: branch, singleBranch: true, tags: false });
      const remote = fetched.fetchHead;

      if (!remote) return { status: 'pending', commit: intent.commit };

      if (remote === intent.commit || await git.isDescendent({ fs, dir, oid: remote, ancestor: intent.commit })) {
        const input: PilotInput = JSON.parse(intent.input);
        const saved = await this.read(input.path, intent.commit);

        if (!saved || saved.version !== intent.version || saved.text !== input.text) throw Error('Readback mismatch.');

        return { status: 'published', commit: intent.commit, version: intent.version };
      }

      // If the remote is not an ancestor of our candidate, this candidate cannot
      // be fast-forward published. Leave it inspectable; never merge JSON.
      if (!await git.isDescendent({ fs, dir, oid: intent.commit, ancestor: remote })) return { status: 'conflict', commit: intent.commit };
    } catch { /* Includes empty branch, network uncertainty and failed verification. */ }

    return { status: 'pending', commit: intent.commit };
  }
}
