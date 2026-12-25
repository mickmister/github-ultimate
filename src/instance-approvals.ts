import { compileInstanceDescriptor, loadInstanceDescriptor, validateInstanceDescriptor, type InstanceDescriptor } from './instance-config';

export type InstanceApproval = { descriptor: InstanceDescriptor; generation: number; enabled: boolean };
export interface InstanceApprovalStore {
  all(): Promise<InstanceApproval[]>;
  change(descriptor: InstanceDescriptor, expectedGeneration: number | null, enabled: boolean): Promise<InstanceApproval>;
}

export function instanceApprovalKey(descriptor: InstanceDescriptor): string {
  return JSON.stringify([descriptor.application.origin, descriptor.application.basePath]);
}

/** Shared by the durable adapter and tests; revoke retains a deny tombstone. */
export function nextInstanceApproval(records: InstanceApproval[], input: InstanceDescriptor, expectedGeneration: number | null, enabled: boolean): InstanceApproval {
  const descriptor = validateInstanceDescriptor(input);
  const key = instanceApprovalKey(descriptor);
  const current = records.find(record => instanceApprovalKey(record.descriptor) === key);

  if ((current?.generation ?? null) !== expectedGeneration) throw new Error('Installation approval changed. Reload settings.');

  if (!enabled && (!current || compileInstanceDescriptor(current.descriptor) !== compileInstanceDescriptor(descriptor))) {
    throw new Error('Cannot revoke a different installation configuration.');
  }

  for (const record of records) {
    const other = record.descriptor.application;

    if (instanceApprovalKey(record.descriptor) !== key && other.origin === descriptor.application.origin
      && (other.basePath.startsWith(descriptor.application.basePath) || descriptor.application.basePath.startsWith(other.basePath))) {
      throw new Error('Installation approval paths must not overlap.');
    }
  }

  if (current && !Number.isSafeInteger(current.generation + 1)) throw new Error('Installation approval generation exhausted.');

  return { descriptor, generation: (current?.generation ?? 0) + 1, enabled };
}

export class InstanceApprovals {
  constructor(private store: InstanceApprovalStore, private fetch: typeof globalThis.fetch = globalThis.fetch) {}
  all() { return this.store.all(); }
  approve(descriptor: InstanceDescriptor, expectedGeneration: number | null) { return this.store.change(validateInstanceDescriptor(descriptor), expectedGeneration, true); }
  revoke(descriptor: InstanceDescriptor, expectedGeneration: number) { return this.store.change(validateInstanceDescriptor(descriptor), expectedGeneration, false); }

  async authorizeRequest(pageUrl: string, operation: unknown): Promise<InstanceDescriptor | undefined> {
    const descriptor = await this.authorize(pageUrl, operation === 'instanceConfiguration');

    if (descriptor && operation !== 'instanceConfiguration') {
      // Do not accidentally reuse the legacy connection picker or central
      // workflow host. Explicit local connection/profile binding is the next seam.
      throw new Error('Private-instance connection and workflow bindings are not supported by this host yet.');
    }

    return descriptor;
  }

  /** Known origins cannot fall back to legacy grants on another path or after revoke. */
  async authorize(pageUrl: string, required = false): Promise<InstanceDescriptor | undefined> {
    const page = new URL(pageUrl);
    const records = (await this.store.all()).filter(record => record.descriptor.application.origin === page.origin);

    if (!records.length && !required) return undefined;

    const matches = records.filter(record => page.pathname.startsWith(record.descriptor.application.basePath));

    if (matches.length !== 1 || !matches[0].enabled) throw new Error('This installation is not approved in host settings.');

    const approval = matches[0];
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);

    try {
      const descriptor = await loadInstanceDescriptor({ approved: approval.descriptor, pageUrl, fetch: this.fetch, signal: controller.signal });
      const current = (await this.store.all()).find(record => instanceApprovalKey(record.descriptor) === instanceApprovalKey(descriptor));

      if (!current?.enabled || current.generation !== approval.generation) throw new Error('Installation approval changed during verification.');

      return descriptor;
    } finally { clearTimeout(timeout); }
  }
}
