import { z } from 'zod';
import type { MobileTelemetry } from './mobile-telemetry';

const schema = z.object({ enabled: z.boolean(), destinationId: z.string().uuid().optional() }).strict();

export type TelemetryPreferences = z.infer<typeof schema>;
export const telemetryPreferencesKey = 'alohak:diagnostics-preferences:v1';
type Storage = { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> };
type Destination = { id: string; name: string; allowUpload: boolean; allowOverwrite: boolean };

/** A host-local user preference, separate from page grants and connection lifetimes. */
export class TelemetrySettings {
  readonly ready: Promise<void>;
  private value: TelemetryPreferences = { enabled: true };
  private destinations: Destination[] = [];
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private storage: Storage, private telemetry: MobileTelemetry, migrateMobile = false) {
    telemetry.setEnabled(false);
    this.ready = this.load(migrateMobile);
  }
  private async load(migrateMobile: boolean) {
    try {
      const raw = await this.storage.getItem(telemetryPreferencesKey);

      if (raw !== null) this.value = schema.parse(JSON.parse(raw));
      else if (migrateMobile) {
        const previous = await this.storage.getItem('alohak:diagnostics-destination:v1');

        if (previous !== null) {
          const old = JSON.parse(previous);

          this.value = old === null ? { enabled: false } : schema.parse({ enabled: true, destinationId: old.id });
        }
      }

      await this.storage.setItem(telemetryPreferencesKey, JSON.stringify(this.value));
      this.apply();
    } catch {
      // Do not collect until a saved opt-out can be read or the user saves a setting.
      this.value = { enabled: false }; this.apply();
    }
  }
  snapshot() { return { ...this.value }; }
  async refresh(destinations: Destination[]) {
    await this.ready;
    this.destinations = destinations; this.apply();
  }
  update(change: Partial<TelemetryPreferences>) {
    const work = this.tail.catch(() => {}).then(async () => {
      await this.ready;
      const next = schema.parse({ ...this.value, ...change });

      await this.storage.setItem(telemetryPreferencesKey, JSON.stringify(next));
      this.value = next; this.apply();

      return this.snapshot();
    });

    this.tail = work;

    return work;
  }
  private apply() {
    const eligible = this.destinations.filter(item => item.allowUpload && !item.allowOverwrite);
    // An explicit selection never silently falls back to another bucket.
    const destination = this.value.destinationId ? eligible.find(item => item.id === this.value.destinationId) : eligible[0];

    this.telemetry.setDestination(destination && { id: destination.id, name: destination.name });
    this.telemetry.setEnabled(this.value.enabled);
  }
}
