import React from 'react';
import { Text, Button, View } from './Theme';
import type { ConnectionDiagnosticsModel } from './ConnectionDiagnostics.hooks';

export function ConnectionDiagnosticsView({ model: m }: { model: ConnectionDiagnosticsModel }) {
  return <View>
    <Button title={m.busy ? 'Testing connection…' : `Test ${m.kind === 'inference' ? 'inference (small model request)' : m.kind.toUpperCase()} connection`} disabled={m.busy || !m.active} onPress={() => void m.run()} />
    {m.kind === 's3' && <><Button title="Test S3 save/readback" disabled={m.busy || !m.active} onPress={() => void m.run(true)} /><Text>The save test writes a small, uniquely named diagnostic object and retains it.</Text></>}
    {m.checks.map(check => <Text key={check.name} selectable accessibilityLiveRegion="polite">{check.status} · {check.name}: {check.detail}</Text>)}
  </View>;
}
