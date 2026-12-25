import { useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { runConnectionTest } from './connection-test-runtime';
import type { ConnectionCheck, ConnectionTestTarget } from '../src/mobile-connection-tests';
import type { MobileGrant } from '../src/mobile-protocol';
import { ConnectionDiagnosticsDocument } from './ConnectionDiagnostics.context';

export type ConnectionDiagnosticsProps = { target: ConnectionTestTarget; grant?: MobileGrant };

export function useConnectionDiagnostics({ target, grant }: ConnectionDiagnosticsProps) {
  const documentURL = useContext(ConnectionDiagnosticsDocument);
  const [checks, setChecks] = useState<ConnectionCheck[]>([]), [busy, setBusy] = useState(false);
  const [active, setActive] = useState(AppState.currentState === 'active');
  const foreground = useRef(active);
  const generation = useRef(0), locked = useRef(false);
  const key = JSON.stringify([target, grant, documentURL]);

  useEffect(() => { generation.current++; setChecks([]);

    return () => { generation.current++; }; }, [key]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      foreground.current = state === 'active'; setActive(foreground.current);

      if (!foreground.current && locked.current) {
        generation.current++;
        setChecks([{ name: 'Test interrupted', status: 'SKIP', detail: 'The app left the foreground. Retry the connection test after returning.' }]);
      }
    });

    return () => subscription.remove();
  }, []);

  async function run(write = false) {
    if (locked.current || !foreground.current) return;

    locked.current = true; setBusy(true); setChecks([]);
    const token = generation.current;

    try {
      const result = await runConnectionTest(target, grant, write, () => generation.current === token && foreground.current, documentURL);

      if (generation.current === token) setChecks(result);
    } catch {
      if (generation.current === token) setChecks([{ name: 'Native test', status: 'FAIL', detail: 'Could not run the connection test. Unlock the device and retry.' }]);
    } finally { locked.current = false; setBusy(false); }
  }

  return { checks, busy, active, run, kind: target.kind };
}

export type ConnectionDiagnosticsModel = ReturnType<typeof useConnectionDiagnostics>;
