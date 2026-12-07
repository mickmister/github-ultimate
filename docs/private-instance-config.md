# Private-instance configuration foundation

Owner: `task-h1i.64`. This is the compile/load foundation, not a deployed private
installation or a replacement for the deployment-owned workflow/catalog loader.

## Compile in the existing deployment build

With Node 22 and the repository dependencies installed:

```sh
pnpm instance:compile deployment/instance.source.json staging/instance.json
```

The input is a JSON `alohak-instance/v1` descriptor. The command validates the
entire input before creating the output and refuses to overwrite an existing
file. Use a fresh staging directory; publish the completed release through the
deployment's existing release mechanism. No GitHub, issuer or model call occurs.
The input and output are limited to 32 KiB. Failures do not print input values.

`src/instance-config.ts` is the shared schema and host loader. The descriptor has
these required sections (see `tests/instance-config.test.ts` for a complete,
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

## Remaining integration

The browser/native host does not yet call this loader. Persisted host approvals,
production build emission, artifact verification/compatibility and replacement
of the existing hardcoded workflow routing remain under `task-h1i.64` and related
runner/local-host tasks. The standalone identity authority remains under
`task-h1i.65`. Configuration/profile IDs confer no access, and resource-specific
membership grants must not be inferred from a workspace prefix. Sharing remains
deferred.
