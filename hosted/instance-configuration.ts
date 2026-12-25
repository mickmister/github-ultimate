import { compileInstanceDescriptor, parseInstanceDescriptor } from '../src/instance-config';
import type { HostedRequest } from '../src/hosted-protocol';

/** A build declaration is an expectation, never an authorization grant. */
export function instanceConfigurationGate(configured: string | undefined, request: <T>(value: HostedRequest) => Promise<T>) {
  return async () => {
    if (configured === undefined) return;

    const expected = compileInstanceDescriptor(parseInstanceDescriptor(configured));
    const approved = await request<unknown>({ operation: 'instanceConfiguration' });

    if (compileInstanceDescriptor(approved) !== expected) throw new Error('Host installation approval does not match this application build.');
  };
}
