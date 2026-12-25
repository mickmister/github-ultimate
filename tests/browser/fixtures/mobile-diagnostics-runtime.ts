import { testMobileConnection, type ConnectionTestTarget } from '../../../src/mobile-connection-tests';
import type { MobileGrant } from '../../../src/mobile-protocol';
import { pi } from './mobile-chatgpt-pi';

export function runConnectionTest(target: ConnectionTestTarget, grant: MobileGrant | undefined, write: boolean, current: () => boolean, documentURL?: string) {
  const unused = async (): Promise<never> => { throw Error('Unexpected non-inference test in this fixture'); };

  return testMobileConnection({ pi, github: { settings: unused, hosted: unused }, vd: { handle: unused }, newId: () => crypto.randomUUID() }, target, grant, write, current, documentURL);
}
