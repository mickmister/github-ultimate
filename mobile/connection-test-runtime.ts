import { randomUUID } from 'expo-crypto';
import { github, vd } from './github';
import { pi } from './pi';
import { testMobileConnection, type ConnectionTestTarget } from '../src/mobile-connection-tests';
import type { MobileGrant } from '../src/mobile-protocol';
import { nativeTelemetry } from './telemetry';

export async function runConnectionTest(target: ConnectionTestTarget, grant: MobileGrant | undefined, write: boolean, current: () => boolean, documentURL?: string) {
  const start = Date.now();
  const checks = await testMobileConnection({ github, vd, pi, newId: randomUUID }, target, grant, write, current, documentURL);

  nativeTelemetry.record('mobile.connection.test', target.kind, start, Date.now(), !checks.some(check => check.status === 'FAIL'));

  return checks;
}
