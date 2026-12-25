// Explicit production-browser conformance collection. Requires `pnpm run
// pi-web:install` and Playwright Chrome, not an adjacent runtime checkout.
import { test } from 'vitest';
import { productionWorkflowWitness } from './workflow-production.test';

test('rendered maintained workflow event retains intent through ambiguity, rotation, status and evidence', () => productionWorkflowWitness(true), 30000);
