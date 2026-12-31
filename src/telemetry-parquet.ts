import type { ColumnSource } from 'hyparquet-writer/src/index.js';
import { maxPiTelemetryParquetBytes, piTelemetrySchema, type PiTelemetryData } from './pi-telemetry-protocol';

function resourceString(attributes: PiTelemetryData['resourceSpans'][number]['resource']['attributes'], key: string) {
  const value = attributes.find(item => item.key === key)?.value;

  return value && 'stringValue' in value ? value.stringValue : '';
}

/** One OTel span per row; nanosecond times stay INT64, not lossy JS numbers. */
export async function telemetryParquet(input: PiTelemetryData): Promise<Uint8Array<ArrayBuffer>> {
  const data = piTelemetrySchema.parse(input);
  // Explicit browser entry: never pull Node filesystem APIs into Hermes/extension.
  const { parquetWriteBuffer } = await import('hyparquet-writer/src/index.js');
  const rows = data.resourceSpans.flatMap(resource => resource.scopeSpans.flatMap(scope => scope.spans.map(span => ({
    trace_id: span.traceId, span_id: span.spanId, parent_span_id: span.parentSpanId ?? null,
    name: span.name, kind: span.kind, start_time_ns: BigInt(span.startTimeUnixNano), end_time_ns: BigInt(span.endTimeUnixNano),
    duration_ms: Number(BigInt(span.endTimeUnixNano) - BigInt(span.startTimeUnixNano)) / 1e6,
    status_code: span.status.code, attributes_json: JSON.stringify(span.attributes),
    service_name: resourceString(resource.resource.attributes, 'service.name'),
    service_version: resourceString(resource.resource.attributes, 'service.version'),
    resource_attributes_json: JSON.stringify(resource.resource.attributes), scope_name: scope.scope.name, scope_version: scope.scope.version,
  }))));
  const columns: ColumnSource[] = Object.keys(rows[0]).map(name => ({ name, data: rows.map(row => row[name as keyof typeof row]) as ColumnSource['data'], type: name.endsWith('_time_ns') ? 'INT64' : ['kind', 'status_code'].includes(name) ? 'INT32' : name === 'duration_ms' ? 'DOUBLE' : 'STRING', nullable: name === 'parent_span_id' }));
  const bytes = new Uint8Array(parquetWriteBuffer({ columnData: columns, codec: 'SNAPPY', createdBy: 'github-ultimate-otel-v1', kvMetadata: [{ key: 'telemetry.schema', value: 'otel-spans-v1' }] }));

  if (bytes.length > maxPiTelemetryParquetBytes) throw Error('Telemetry Parquet exceeds its output limit.');

  return bytes;
}
