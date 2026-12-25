import React from 'react';
import { createRoot } from '../../../webapp/node_modules/react-dom/client';
import { PiConnections } from '../../../mobile/PiConnections';
import { changeAppState } from './native-ui';

window.__appState = changeAppState;

const root = createRoot(document.getElementById('root'));

window.__settingsVisible = visible => root.render(visible ? <PiConnections grant={{ origin: 'https://agent.example', subpath: '/pi-web/' }} /> : null);
window.__settingsVisible(true);
