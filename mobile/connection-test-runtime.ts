import { randomUUID } from 'expo-crypto';
import { github, vd } from './github';
import { pi } from './pi';
import { testMobileConnection, type ConnectionTestTarget } from '../src/mobile-connection-tests';
import type { MobileGrant } from '../src/mobile-protocol';

export function runConnectionTest(target: ConnectionTestTarget, grant: MobileGrant | undefined, write: boolean, current: () => boolean, documentURL?: string) {
  return testMobileConnection({ github, vd, pi, newId: randomUUID }, target, grant, write, current, documentURL);
}
