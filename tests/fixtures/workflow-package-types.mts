import { definitions } from '@mickmister/workflow-tools/definitions';
import { createPiTools } from '@mickmister/workflow-tools/pi';
import { receipt } from '@mickmister/workflow-tools/contracts';

const names: string[] = definitions.map(definition => definition.name);
const tools: ReturnType<typeof createPiTools> = createPiTools(async () => { throw Error('type-only fixture'); }, []);
const parsed: ReturnType<typeof receipt.parse> = receipt.parse({});

void names; void tools; void parsed;
