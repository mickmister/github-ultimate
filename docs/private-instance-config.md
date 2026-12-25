# Private-instance configuration foundation

Owner: `task-h1i.64`. This is the compile/load foundation, not a deployed private
installation or a replacement for the deployment-owned workflow/catalog loader.

## Compile in the existing deployment build

With Node 22.18+ and the repository dependencies installed:

```sh
pnpm instance:compile deployment/instance.source.json staging/instance.json
```

The input is a JSON `alohak-instance/v1` descriptor. The command validates the
entire input before creating the output and refuses to overwrite an existing
file. Use a fresh staging directory; publish the completed release through the
deployment's existing release mechanism. No GitHub, issuer or model call occurs.
The input and output are limited to 32 KiB. Failures do not print input values.

`src/instance-config.ts` is the shared schema and host loader. The descriptor has
these required sections (see `tests/fixtures/instance-config.ts` for a complete,
synthetic standalone example):

| Section | Required fields |
|---|---|
| Root | `schema`, `instanceId`, `configurationRevision` |
| `application` | `origin`, `basePath`, `release`, `composition` |
| `authority` | `issuer`, `audience`, `profile` |
| `forge` | `kind`, `webOrigin`, `apiBase` |
| `workspaceStore` | `id`, `adapter`, `endpoint`, `region`, `bucket`, `prefix`, `addressing` |
| `execution` | `repository`, `entry`, `runtimeRelease`, `catalog` |
| `inference` | `connectionProfile`, `requiredCapability` |

Unknown properties fail, including nested credential properties. There are no
default installations, issuers, repositories or stores. Origins are canonical
HTTPS origins without a trailing slash; URL endpoints use canonical absolute
HTTPS URLs. URLs cannot contain credentials, queries or fragments. Application
base paths begin and end with `/`. Store prefixes are nonempty relative paths
ending in `/`. Paths reject traversal, encoded segments and backslashes.

`configurationRevision`, `release`, `composition`, `runtimeRelease` and `catalog`
are immutable `sha256:<64 lowercase hex digits>` identities, not branch names or
tags. Configuration revision identifies the deployment composition externally;
it is not a self-hash of the descriptor. This layer validates identity syntax;
it does **not** fetch artifacts, prove their digests, or establish release
compatibility. Those checks belong to deployment/compiler integration.

Forge kinds are `github` and `gitea`. API and web origins must match, except the
explicit public GitHub pairing `https://github.com` and `https://api.github.com/`.
Storage addressing is `path` or `virtual-hosted`. An adapter name is configuration,
not evidence that the adapter is installed or qualified.

## Load using an independently approved binding

```ts
const instance = await loadInstanceDescriptor({
  approved: hostApprovedDescriptor,
  pageUrl: currentPageUrl,
  signal,
});
```

The trusted host supplies an independently approved full descriptor. Do not
bootstrap approval by trusting the page's own fetched descriptor. The loader:

- Checks that the page belongs to the approved origin and base path.
- Fetches `<approved origin><approved basePath>instance.json`, independent of
  the current document/review route.
- Omits cookies, rejects redirects and bypasses the HTTP cache.
- Bounds the streamed response and validates UTF-8, JSON and schema.
- Requires an exact semantic match with the approved configuration, including
  issuer, workspace, profiles, destinations, revision and artifact pins.

A deliberate update or rollback supplies a newly approved descriptor. This
function does not persist approvals, mutate grants, acquire credentials or roll
back resource data. It does not fall back to a hosted installation on failure.

## Build a configured Pi Web distribution

```sh
ALOHAK_INSTANCE_CONFIG=deployment/instance.source.json \
PI_WEB_OUTDIR=staging/pi-web pnpm run pi-web:build
```

The existing Pi Web build validates the explicit input before invoking Next or
clearing output. It derives the frontend asset base from `application.basePath`,
including `/` for root installs, and emits the exact compiled `instance.json`
beside the application. The runtime embeds the same nonsecret expectation and
requires an `instanceConfiguration` handshake from the trusted host. The embedded
copy does not approve itself. Deploy the output subtree at the declared HTTPS
origin/base path using the existing publisher; this command does not deploy it.

Without `ALOHAK_INSTANCE_CONFIG`, builds retain the existing branch-preview mode.
An explicitly empty, missing or invalid configuration is an error, not permission
to build a legacy fallback. `PI_WEB_OUTDIR` is optional; the existing default is
`hosted-dist/pi-web`.

**Configured mode currently qualifies configuration only.** The updated extension
can verify metadata, but private connection/profile selection and workflow
routing are not integrated. Ordinary connection/storage/inference/workflow calls
from an approved private installation fail explicitly instead of using legacy
connections or the central runner. Native/local hosts without this handshake
cannot operate a configured build yet.

## Persist independent approval in the extension host

In extension **Connections → Private installation configuration**, import the
operator-supplied descriptor and choose **Approve installation configuration**.
Obtain the descriptor independently; do not approve an untrusted page's own JSON.
The full configuration is shown in settings for inspection. Approval does not
create or broaden a GitHub/S3/inference/page-storage grant.

Approvals live in extension-origin IndexedDB, separate from page KV and content
script settings. Updates and revocations require the observed generation; stale
settings cannot overwrite a concurrent change. An update or rollback requires
explicitly approving the target descriptor. Revocation retains a deny tombstone
and does not delete connections, resources or provider credentials.

On each hosted request, the broker checks the original document identity against
the approved base path and fetches/validates the exact descriptor (10-second
timeout). It rechecks the persisted approval generation after that fetch. Missing,
changed, revoked, redirected or unavailable configuration denies the request.
Known installation origins cannot fall back to legacy access on another path;
approval scopes on an origin must not overlap. Configure separate origins where
legacy and private hosts require independent behavior. Same-origin code is still
deployment-trusted code, not a third-party sandbox.

The runtime handshake is performed once per runtime load; broker authorization is
checked on each operation. The `instanceConfiguration` page request is read-only;
only the privileged extension settings page can mutate approval records. An older
host's unsupported-operation error is propagated without a legacy retry.

## Remaining integration and evidence

Explicit device-local connection/profile bindings, artifact verification and
release compatibility, private forge/runner routing, native approval persistence
and the standalone authority remain under `task-h1i.64`, `.61`, `.62` and `.65`.
Configuration/profile IDs confer no access, and resource-specific membership
grants must not be inferred from a workspace prefix. Sharing remains deferred.

Verification includes unit tests for bounded build inputs, exact output, atomic
approval conflicts, deliberate rollback, revocation during fetch, denied fallback
and runtime expectations. A packaged Chromium test exercises settings import,
nested-route handshake, independent browser restart, denied out-of-scope requests
and revocation. A synthetic standalone build passed the production static-export
and payload checks with `/team/pi-web/` assets and its emitted descriptor. These
prove configuration transport/persistence, not live OAuth, storage or deployment
acceptance; synthetic artifact pins have not been qualified as released artifacts.
