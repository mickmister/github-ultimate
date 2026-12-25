import { maxPiTelemetryBytes, type PiTelemetryData } from './pi-telemetry-protocol';
import { utf8Bytes } from './utf8';

type Span = PiTelemetryData['resourceSpans'][number]['scopeSpans'][number]['spans'][number];
type Attribute = Span['attributes'][number];
export type MobileTelemetryStatus = { enabled: boolean; destination?: { id: string; name: string }; buffered: number; dropped: number; state: 'disabled' | 'unconfigured' | 'ready' | 'uploading' | 'saved' | 'failed'; key?: string };
type Upload = (destination: string, batchId: string, data: PiTelemetryData) => Promise<{ key: string }>;
const attr = (key: Attribute['key'], value: string): Attribute => ({ key, value: { stringValue: value.slice(0, 128) } });
const ns = (time: number) => (BigInt(Math.floor(time * 1000)) * 1000n).toString();
const operations = ['active', 'inactive', 'background', 'loading', 'ready', 'error', 'github', 's3', 'inference', 'vd', 's3.list', 's3.read', 's3.write', 'inference.request', 'github.api', 'github.oauth', 'vd.api'] as const;

type Operation = typeof operations[number];

/** Bounded host performance metadata; never records URLs, text or errors.
 * The extension reuses the batcher with a separate scope and service identity. */
export class MobileTelemetry {
  private spans: Span[] = [];
  private dropped = 0;
  private reportedDropped = 0;
  private batchId: string;
  private traceId: string;
  private rootId: string;
  private started: number;
  private state: MobileTelemetryStatus['state'] = 'unconfigured';
  private destination?: { id: string; name: string };
  private key?: string;
  private uploading?: Promise<void>;
  private upload?: Upload;
  private timer?: ReturnType<typeof setTimeout>;
  private listeners = new Set<() => void>();
  private enabled = true;
  private generation = 0;
  constructor(private options: { newId(): string; version: string; platform: string; now?: () => number; delayMs?: number; extension?: boolean }) {
    this.batchId = options.newId(); this.traceId = this.batchId.replaceAll('-', ''); this.rootId = options.newId().replaceAll('-', '').slice(0, 16); this.started = this.now();
  }
  private now() { return this.options.now?.() ?? Date.now(); }
  configureUpload(upload: Upload) { this.upload = upload; this.schedule(); }
  setEnabled(enabled: boolean) {
    if (enabled === this.enabled) return;

    this.enabled = enabled;
    this.generation++;

    if (this.timer) clearTimeout(this.timer);

    this.timer = undefined;
    this.spans = []; this.dropped = 0; this.reportedDropped = 0; this.key = undefined;
    this.state = enabled ? this.destination ? 'ready' : 'unconfigured' : 'disabled';
    this.publish(); this.schedule();
  }
  setDestination(destination?: { id: string; name: string }) {
    if (destination?.id === this.destination?.id && destination?.name === this.destination?.name) return;

    if (this.timer) clearTimeout(this.timer);

    this.timer = undefined;
    this.destination = destination; this.state = !this.enabled ? 'disabled' : destination ? 'ready' : 'unconfigured'; this.key = undefined; this.publish(); this.schedule();
  }
  snapshot = (): MobileTelemetryStatus => ({ enabled: this.enabled, destination: this.destination, buffered: this.spans.length, dropped: this.dropped, state: this.state, key: this.key });
  subscribe = (listener: () => void) => { this.listeners.add(listener);

    return () => { this.listeners.delete(listener); }; };
  private publish() { for (const listener of this.listeners) listener(); }
  private schedule() {
    if (!this.enabled || !this.destination || !this.upload || this.uploading || this.timer || !this.spans.length) return;

    this.timer = setTimeout(() => { this.timer = undefined; void this.flush(); }, this.options.delayMs ?? 15000);
  }
  record(name: Extract<Span['name'], `mobile.${string}`>, operation: Operation, start: number, end: number, success = true, attributes: Attribute[] = []) {
    if (!this.enabled || name === 'mobile.app.batch' || !(operations as readonly string[]).includes(operation)) return;

    const span: Span = { traceId: this.traceId, spanId: this.options.newId().replaceAll('-', '').slice(0, 16), parentSpanId: this.rootId, name, kind: 1, startTimeUnixNano: ns(start), endTimeUnixNano: ns(Math.max(start, end)), attributes: [attr('mobile.operation.name', operation), attr('pi.outcome', success ? 'success' : 'error'), ...attributes], status: { code: success ? 1 : 2 } };

    if (this.spans.length >= 128) this.dropped++;
    else this.spans.push(span);

    this.publish(); this.schedule();
  }
  event(operation: 'active' | 'inactive' | 'background') { const time = this.now();

    this.record('mobile.app.lifecycle', operation, time, time); }
  http(value: { operation: string; method: string; durationMs: number; status?: number }) {
    if (!['s3.list', 's3.read', 's3.write', 'inference.request', 'github.api', 'github.oauth', 'vd.api'].includes(value.operation)) return;

    const end = this.now();

    this.record('mobile.http.request', value.operation as Operation, end - value.durationMs, end, value.status !== undefined && value.status < 400,
      [attr('http.request.method', value.method), ...(value.status !== undefined ? [attr('http.response.status_code', String(value.status))] : [])]);
  }
  async flush(): Promise<void> {
    if (this.uploading) return this.uploading;

    if (this.timer) clearTimeout(this.timer);

    this.timer = undefined;
    const destination = this.destination, upload = this.upload;

    if (!this.enabled || !destination || !upload || !this.spans.length) return;

    const spans = this.spans, dropped = this.dropped - this.reportedDropped, batchId = this.batchId, rootId = this.rootId, traceId = this.traceId, started = this.started;

    this.spans = []; this.batchId = this.options.newId(); this.traceId = this.batchId.replaceAll('-', ''); this.rootId = this.options.newId().replaceAll('-', '').slice(0, 16); this.started = this.now();
    const root: Span = { traceId, spanId: rootId, name: 'mobile.app.batch', kind: 1, startTimeUnixNano: ns(started), endTimeUnixNano: ns(this.now()), attributes: [attr('mobile.batch.id', batchId), { key: 'pi.dropped_spans', value: { intValue: String(dropped) } }], status: { code: 1 } };

    for (const span of spans) if (BigInt(span.startTimeUnixNano) < BigInt(root.startTimeUnixNano)) root.startTimeUnixNano = span.startTimeUnixNano;
    const data: PiTelemetryData = { resourceSpans: [{ resource: { attributes: [attr('service.name', 'github-ultimate-mobile'), attr('service.version', this.options.version), attr('mobile.platform', this.options.platform)] }, scopeSpans: [{ scope: { name: 'mobile-app-performance', version: '1' }, spans: [root, ...spans] }] }] };

    if (this.options.extension) {
      const resource = data.resourceSpans[0], scope = resource.scopeSpans[0];

      resource.resource.attributes = [attr('service.name', 'github-ultimate-extension'), attr('service.version', this.options.version), attr('host.transport', 'extension')];
      scope.scope.name = 'extension-api-performance';
      root.name = 'extension.api.batch';
      root.attributes[0] = attr('extension.batch.id', batchId);
      scope.spans.slice(1).forEach(span => {
        span.name = 'extension.http.request';
        for (const attribute of span.attributes) if (attribute.key === 'mobile.operation.name') attribute.key = 'extension.operation.name';
      });
    }

    let omitted = 0;

    while (utf8Bytes(JSON.stringify(data)) > maxPiTelemetryBytes && data.resourceSpans[0].scopeSpans[0].spans.length > 1) { data.resourceSpans[0].scopeSpans[0].spans.pop(); root.attributes[1].value = { intValue: String(++omitted + dropped) }; }

    this.dropped += omitted;
    const reportedThrough = this.dropped, generation = this.generation;

    this.state = 'uploading'; this.publish();
    this.uploading = Promise.resolve().then(async () => {
      try {
        if (!this.enabled || generation !== this.generation || this.destination?.id !== destination.id) return;

        const receipt = await upload(destination.id, batchId, data);

        if (generation !== this.generation) return;

        this.reportedDropped = Math.max(this.reportedDropped, reportedThrough);

        if (this.enabled && this.destination?.id === destination.id) { this.state = 'saved'; this.key = receipt.key; } }
      catch {
        if (generation !== this.generation) return;

        this.dropped += spans.length - omitted;

        if (this.enabled && this.destination?.id === destination.id) this.state = 'failed'; }
      finally { this.uploading = undefined; this.publish(); this.schedule(); }
    });

    return this.uploading;
  }
}
