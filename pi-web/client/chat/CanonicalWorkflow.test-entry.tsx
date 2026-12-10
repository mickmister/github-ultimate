import React from 'react';
import { createRoot } from 'react-dom/client';
import { useCanonicalWorkflow } from './CanonicalWorkflow.hooks';
import { CanonicalWorkflow } from './CanonicalWorkflow.view';
function App() { const model = useCanonicalWorkflow(); return <CanonicalWorkflow model={model} />; }
createRoot(document.getElementById('root')!).render(<App />);
