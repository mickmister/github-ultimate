import React from 'react';
import { useConnectionDiagnostics, type ConnectionDiagnosticsProps } from './ConnectionDiagnostics.hooks';
import { ConnectionDiagnosticsView } from './ConnectionDiagnostics.view';

export function ConnectionDiagnostics(props: ConnectionDiagnosticsProps) {
  return <ConnectionDiagnosticsView model={useConnectionDiagnostics(props)} />;
}
