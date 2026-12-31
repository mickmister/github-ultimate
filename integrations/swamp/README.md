# Name-only secret readiness (local extension starter)

Small reusable native TypeScript Swamp model: `@alohak/secret-readiness`.
No publishing, provider, vault, PAT storage, GitHub mutation or credential injection.
It declares readiness from **names supplied by the caller**, not secret values or
proof of access. A missing name returns `ready: false`; method execution itself succeeds.
The strict method schema rejects extra fields (including value fields).

## Contract

Deployment owns a JSON document with exactly this shape; this is an example,
not a product hardcoded requirement:

```json
{"schema_version":1,"required_names":["ALOHAK_AGENT_PAT"]}
```

Method `check` accepts `{contract, available_names}`. Returns a `readiness` resource
with `{ready, missing_names}` (sorted/deduplicated). Available names can come from
an operator's `gh secret list --repo OWNER/REPO --json name`; never send values.
The deployment `scripts/doctor.ts` consumes the same version-1 contract and produces
the same readiness result. Its repo-owned `secret-readiness.json` is authoritative.
Use `gh secret set ALOHAK_AGENT_PAT --repo OWNER/DEPLOYMENT_REPO` **interactively**
outside Swamp for initial setup; the deployment README documents PAT grants.

## Local smoke test

From this directory (Node 22.23.5, installed Swamp):

```sh
node --test secret-readiness.test.ts
mkdir -p .test-home
HOME="$PWD/.test-home" swamp init "$PWD/.test-repo" --tool none --no-telemetry --json
mkdir -p .test-repo/extensions/models
cp models/secret-readiness.ts .test-repo/extensions/models/
cp secret-readiness.ts .test-repo/extensions/
HOME="$PWD/.test-home" swamp model type search secret-readiness \
  --repo-dir "$PWD/.test-repo" --no-telemetry --json
HOME="$PWD/.test-home" swamp model method run @alohak/secret-readiness check readiness-absent \
  --repo-dir "$PWD/.test-repo" --no-telemetry --json \
  --input '{"contract":{"schema_version":1,"required_names":["ALOHAK_AGENT_PAT"]},"available_names":[]}'
HOME="$PWD/.test-home" swamp model method run @alohak/secret-readiness check readiness-present \
  --repo-dir "$PWD/.test-repo" --no-telemetry --json \
  --input '{"contract":{"schema_version":1,"required_names":["ALOHAK_AGENT_PAT"]},"available_names":["ALOHAK_AGENT_PAT"]}'
```

These exact registration and execution commands passed locally on Swamp
`20260830.034252.0-sha.43b19693`: resource attributes were respectively
`{"ready":false,"missing_names":["ALOHAK_AGENT_PAT"]}` and
`{"ready":true,"missing_names":[]}`. State contains synthetic names only and lives
in ignored isolated fixture directories. Remove those directories when finished.
No live GitHub secret list/set, PAT permissions test, publishing, deployment, or
Actions dispatch was performed. Readiness is not validation of token expiry,
permissions, repository eligibility, organization policy or actual value correctness.
No manifest/registry distribution is provided yet; copy the two runtime files into
a Swamp repo's `extensions/` tree preserving their relative locations.

Implementation follows installed `swamp --help`, `model type`, `model method run`
and version-matched official reference:
https://github.com/swamp-club/swamp/blob/43b19693/.claude/skills/swamp/references/extension/reference.md
(`export const model`, `npm:zod@4`, method arguments and `writeResource`).
