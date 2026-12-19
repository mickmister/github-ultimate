import React from 'react';
import { createRoot } from '../../../webapp/node_modules/react-dom/client';
import { PiConnections } from '../../../mobile/PiConnections';
import { changeAppState } from './native-ui';

window.__appState = changeAppState;

createRoot(document.getElementById('root')).render(<PiConnections grant={{ origin: 'https://agent.example', subpath: '/pi-web/' }} />);
