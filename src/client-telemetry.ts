import type { PiTelemetryData } from './pi-telemetry-protocol';

type Span = PiTelemetryData['resourceSpans'][number]['scopeSpans'][number]['spans'][number];
export type ClientSpanName = Exclude<Extract<Span['name'], `client.${string}`>, 'client.page.batch'>;
const id = (size: number) => [...crypto.getRandomValues(new Uint8Array(size))].map(byte => byte.toString(16).padStart(2, '0')).join('');
const nano = (time: number) => (BigInt(Math.round(time * 1000)) * BigInt(1000)).toString();
const attribute = (key: Span['attributes'][number]['key'], value: string) => ({ key, value: { stringValue: value } });
const limit = 128;

export type ClientTelemetryStats = { buffered: number; active: number; dropped: number };

/** Page-memory only. No inputs, URLs, resource names, exception text or credentials.
 * Shared by the early Next entry and the independently bundled runtime. */
export class ClientTelemetry {
  readonly pageId = crypto.randomUUID();
  readonly traceId = id(16);
  private rootId = id(8);
  private spans: Span[] = [];
  private pending = new Set<Span>();
  private dropped = 0;
  private generation = 0;
  private listeners = new Set<() => void>();
  private stats: ClientTelemetryStats = { buffered: 0, active: 0, dropped: 0 };
  private initialized = false;
  private finishInitialization?: () => void;
  constructor(private version = 'development', private transport = 'extension') {}
  snapshot = () => this.stats;
  subscribe = (listener: () => void) => { this.listeners.add(listener);

    return () => { this.listeners.delete(listener); }; };
  private publish() {
    this.stats = { buffered: this.spans.length, active: this.pending.size, dropped: this.dropped };
    for (const listener of this.listeners) listener();
  }
  start(name: ClientSpanName, start = performance.now(), operation?: 's3' | 'inference' | 'github') {
    const generation = this.generation;

    if (this.pending.size >= limit) { this.dropped++; this.publish();

      return (_failed = false) => {}; }

    const span: Span = { traceId: this.traceId, spanId: id(8), parentSpanId: this.rootId, name, kind: 1,
      startTimeUnixNano: nano(performance.timeOrigin + start), endTimeUnixNano: '0',
      attributes: operation ? [attribute('client.operation.name', operation)] : [], status: { code: 1 } };

    this.pending.add(span); this.publish();

    return (failed = false) => {
      if (generation !== this.generation || !this.pending.delete(span)) return;

      span.endTimeUnixNano = nano(performance.timeOrigin + performance.now());
      span.status.code = failed ? 2 : 1;
      span.attributes.push(attribute('pi.outcome', failed ? 'error' : 'success'));

      if (this.spans.length === limit) { this.spans.shift(); this.dropped++; }

      this.spans.push(span); this.publish();
    };
  }
  async measure<T>(name: ClientSpanName, work: () => Promise<T>): Promise<T> {
    const finish = this.start(name);

    try { const value = await work();

      finish();

      return value; }
    catch (error) { finish(true);

      throw error; }
  }
  clear() { this.generation++; this.spans = []; this.pending.clear(); this.dropped = 0; this.publish(); }
  ready() { this.finishInitialization?.(); this.finishInitialization = undefined; }
  bootstrap() {
    if (this.initialized) return;

    this.initialized = true;
    this.finishInitialization = this.start('client.page.initialize', 0);

    const navigation = () => {
      const entry = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;

      if (entry?.loadEventEnd) this.timing('client.browser.navigation', 0, entry.loadEventEnd);
    };

    if (document.readyState === 'complete') navigation();
    else window.addEventListener('load', () => setTimeout(navigation, 0), { once: true });

    if (typeof PerformanceObserver !== 'undefined') {
      try {
        const observer = new PerformanceObserver(list => {
          for (const entry of list.getEntries()) {
            if (entry.name === 'first-paint') this.timing('client.browser.first_paint', 0, entry.startTime);

            if (entry.name === 'first-contentful-paint') this.timing('client.browser.first_contentful_paint', 0, entry.startTime);
          }
        });

        observer.observe({ type: 'paint', buffered: true });
        window.addEventListener('pagehide', () => observer.disconnect(), { once: true });
      } catch { /* Paint entries are not supported by every WebView. */ }
    }
  }
  private timing(name: ClientSpanName, start: number, end: number) {
    const finish = this.start(name, start);

    finish();
    const span = this.spans.at(-1);

    if (span?.name === name) span.endTimeUnixNano = nano(performance.timeOrigin + end);
  }
  data(): PiTelemetryData {
    const end = nano(performance.timeOrigin + performance.now());
    const spans = structuredClone([...this.spans, ...this.pending]).slice(-limit);
    let dropped = this.dropped + Math.max(0, this.spans.length + this.pending.size - limit);

    for (const span of spans) if (span.endTimeUnixNano === '0') { span.endTimeUnixNano = end; span.attributes.push(attribute('pi.outcome', 'in_progress')); }

    const root: Span = { traceId: this.traceId, spanId: this.rootId, name: 'client.page.batch', kind: 1,
      startTimeUnixNano: nano(performance.timeOrigin), endTimeUnixNano: end,
      attributes: [attribute('client.page.id', this.pageId), { key: 'pi.dropped_spans', value: { intValue: String(dropped) } }], status: { code: 1 } };
    const data: PiTelemetryData = { resourceSpans: [{ resource: { attributes: [attribute('service.name', 'github-ultimate-pi-web-client'), attribute('service.version', this.version.slice(0, 128)), attribute('host.transport', this.transport)] }, scopeSpans: [{ scope: { name: 'pi-client-performance', version: '1' }, spans: [root, ...spans] }] }] };

    // Keep the input bounded even when every slot is occupied by a pending span.
    while (new TextEncoder().encode(JSON.stringify(data)).length > 128 * 1024 && spans.length) {
      spans.shift(); dropped++;
      data.resourceSpans[0].scopeSpans[0].spans = [root, ...spans];
      root.attributes[1] = { key: 'pi.dropped_spans', value: { intValue: String(dropped) } };
    }

    return data;
  }
}
declare global { interface Window { piClientTelemetry?: ClientTelemetry } }

export function clientTelemetry(version?: string) {
  return window.piClientTelemetry ??= new ClientTelemetry(version, window.alohakNative ? 'native' : 'extension');
}
