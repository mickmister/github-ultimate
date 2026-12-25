import type { MobileTelemetry } from './mobile-telemetry';

/** Instrument the privileged wire request, including OAuth, without retaining its URL or payload. */
export function githubTelemetryFetch(fetcher: typeof fetch, telemetry: MobileTelemetry, ready: () => Promise<void>): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));

    if (!['api.github.com', 'github.com'].includes(url.hostname)) return fetcher(input, init);

    try { await ready(); } catch { /* Telemetry setup must not fail GitHub requests. */ }

    const enabled = telemetry.snapshot().enabled, start = Date.now();
    let status: number | undefined;

    try {
      const response = await fetcher(input, init);

      status = response.status;

      return response;
    } finally {
      if (enabled) {
        try { telemetry.http({ operation: url.hostname === 'github.com' ? 'github.oauth' : 'github.api', method: init?.method ?? (input instanceof Request ? input.method : 'GET'), durationMs: Date.now() - start, status }); }
        catch { /* Diagnostics never change the operation result. */ }
      }
    }
  };
}
