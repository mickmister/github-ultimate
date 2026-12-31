/** Declarative name-only readiness, never a vault or credential injector. @module */
import { z } from "npm:zod@4";
import { readiness } from "../secret-readiness.ts";

const Names = z.array(z.string().regex(/^[A-Z_][A-Z0-9_]*$/));
const Arguments = z.object({
  contract: z.object({ schema_version: z.literal(1), required_names: Names }).strict(),
  available_names: Names,
}).strict();

export const model = {
  type: "@alohak/secret-readiness",
  version: "2026.12.31.1",
  globalArguments: z.object({}).strict(),
  resources: {
    readiness: {
      description: "Required secret names absent from supplied metadata",
      schema: z.object({ ready: z.boolean(), missing_names: Names }),
      lifetime: "ephemeral",
      garbageCollection: 1,
    },
  },
  methods: {
    check: {
      description: "Compare declared names with operator-supplied metadata; no network or values",
      arguments: Arguments,
      execute: async (input: unknown, context: {
        writeResource: (spec: string, name: string, data: unknown) => Promise<unknown>;
      }) => {
        const args = Arguments.parse(input);
        const result = readiness(args.contract, args.available_names);
        const handle = await context.writeResource("readiness", "main", result);
        return { dataHandles: [handle] };
      },
    },
  },
};
