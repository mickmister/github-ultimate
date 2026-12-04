# Extension connections

## Connect to ChatGPT (browser inference)

The extension settings' **Inference connections → Connect to ChatGPT** form is
independent of the existing custom URL/model/HTTP-header form. Both methods can
coexist; adding, reconnecting or disconnecting ChatGPT does not replace custom
endpoint records.

1. Reload an extension build containing this feature, then open its connection
   settings. Enter a connection name and an explicit model ID available to your
   ChatGPT account; the suggested `gpt-6.1-sol` is not an entitlement check.
2. Click **Connect to ChatGPT** and approve browser access to `auth.openai.com`
   and `chatgpt.com`. Enable device-code login in ChatGPT security settings or
   workspace permissions if needed.
3. Open **ChatGPT verification**, enter the displayed one-time code, and approve
   the account. Leave settings open while it polls. Reloading settings resumes an
   unexpired pending attempt without creating a second code. Cancelling or an
   expired/interrupted exchange requires another explicit sign-in.
4. Once connected, grant the intended hosted origin and original directory path,
   just as for custom endpoints. Select this named connection in the updated
   Pi Web/workspace app. A website refresh alone cannot update the extension.
5. **Save ChatGPT model** changes the connection revision; reload the hosted app.
   Saved conversations still require their saved model. **Reconnect ChatGPT**
   starts explicit account authorization. **Disconnect ChatGPT** clears local
   credentials and pending sign-in; remote revocation is managed in ChatGPT
   security settings, not implied by local disconnect.

This implements the **Codex device protocol used by pinned Pi 1.5.2**, including
its public Codex client ID, device-code exchange and fixed
`https://chatgpt.com/backend-api/codex/responses` destination. It is distinct from
OpenAI's newer dynamic-agent registration with `chatgpt.tokens.use.direct` and
public `api.openai.com/v1/responses`. Those credentials/routes are not assumed
interchangeable. This implementation does not establish independent third-party
client registration approval, universal account eligibility or a provider
availability guarantee. If your account rejects this flow, it reports failure;
it never silently changes client, account, endpoint or billing path. Custom
API-key/proxy connections remain available by explicit selection.

The host owns all real tokens/account headers. The hosted SDK uses a public
placeholder and a synthetic URL, with SSE forced through the existing bounded
broker; it cannot open an authenticated page-owned WebSocket. The host pins model,
destination and `store:false`/`stream:true`. Existing byte/time/grant limits apply.
Subscription usage follows your ChatGPT entitlement and limits, not the custom
endpoint's billing. The displayed token counts are not a subscription price quote.

Device IDs, exchange verifiers and refresh/access tokens remain in
extension-origin IndexedDB, outside content-script and hosted-page storage.
This is browser-profile isolation, not an OS-backed or application-encrypted
vault. Refreshes serialize with settings writes and commit rotating credentials
before inference. A lost refresh response or failed credential commit requires
reconnect instead of reusing an uncertain old refresh token. Provider errors are
redacted, including SSE errors and reflected credentials split across chunks.
OAuth credentials never enter S3. Responses message/reasoning signatures needed
for continuation are transcript data and are saved alongside messages; old
Chat Completions checkpoints remain readable.

Automated coverage uses provider fixtures: device login/reload, pending/denial/
expiry, rotation/commit failures and races, private transport, tool loops and
save/restore through a packaged Chromium extension and the production Pi runtime.
Real-account login/inference/refresh, installed Safari and physical-device
acceptance remain separate. Native Alohak's settings have not gained this
ChatGPT connection type in this browser-only slice.

References: [OpenAI device-code instructions](https://developers.openai.com/codex/auth#login-on-headless-devices),
[Pi's pinned device implementation](https://github.com/earendil-works/pi/blob/b4afdddf44e059c67ccf5097e5317d913521b470/packages/ai/src/auth/oauth/openai-codex.ts).

## GitHub App connections

The extension includes an opt-in **GitHub App connections** page, linked from the
toolbar popup and available through the browser's extension options. Existing
PR forms still work without authentication. The popup's **Enable PR workspace**
setting toggles the existing GitHub-page UI independently of App connections.

## Configure and test

The add-connection form starts empty. Enter a name and the App ID and public
Client ID from the GitHub App you want to use. These values are saved with each
connection in your browser profile; no account-specific App is built in.

Configure that App with:

- Device flow enabled; expiring user authorization tokens enabled.
- Contents read; Actions write; no Workflows permission. Additional read
  permissions may be configured. Do not use the writable CI App for this test.

Install the App on the desired accounts/repositories. Repository authorization
comes from GitHub, not an extension repository allowlist. Repository and hosted
origin inputs also start empty; enter your own values. Hosted navigation can
restore your previously saved repository selection; forgetting those selections
clears the repository field.

1. Build with `pnpm run build` and reload the unpacked extension from `dist/`.
   The new GitHub/API host permissions may need browser approval.
2. Open the popup's **GitHub App connections** link. Enter your App details and add
   the connection.
3. Click **Sign in with device code**, then open GitHub device authorization and
   enter the displayed code. Leave the connections tab open. It polls no faster
   than GitHub's interval and honors `slow_down`. If the tab closes, reopen it to
   resume the persisted unexpired device flow. No secret/private key is entered.
4. After sign-in, **Load installations** and choose **Use account** for your
   intended account. The page displays
   the approved permissions; selecting an installation with write permissions
   beyond Actions is rejected. This detects a mistakenly selected CI App.
5. **List repositories**, then enter an accessible `owner/repository` and choose
   **Read repository**. Success displays its private flag, default
   branch and immutable head Git object ID. This is an authenticated private
   default-branch ref read, not yet `refs/dolt/data` reconstruction.
6. **Refresh credentials**, then repeat the read. Device-flow refresh uses no
   client secret. Rotated credentials are persisted before further requests.
   Near-expiry credentials also refresh automatically before an API read.
   Refresh failures show recognized GitHub OAuth codes with guidance for signing
   in again, checking App configuration, or retrying a temporary provider failure.
   Invalid/revoked-token responses clear the saved credentials; other OAuth errors
   retain them. Raw provider descriptions and unknown error values are not shown.
7. Reload the extension and settings page. Enter the repository and repeat the
   read to test credential persistence.
8. Add another named connection (another client App if available). Select its
   installation explicitly. Disconnect one locally and verify the other still
   reads. Two entries for the same App are independent local records but may
   share a GitHub authorization; revoking that authorization can affect both.

**Disconnect locally** deletes local tokens and pending device codes, but does
not revoke the authorization on GitHub. Use GitHub's **Settings → Applications →
Authorized GitHub Apps** for upstream revocation. Removed/revoked access is not
silently replaced by credentials from another connection.

## Implementation boundary

OAuth requests and fixed read-only GitHub API calls run in the background
broker. Expiring tokens, refresh tokens and pending device codes live in
extension-origin IndexedDB, not the `chrome.storage.local` area available to
existing content scripts. They are local browser-profile data, not a hardware
vault. Only the exact top-level extension connections page can invoke settings
operations. Approved hosted content scripts may use the bounded read bridge;
external extensions cannot invoke it. Responses contain connection metadata and selected read
results, never tokens or device codes (the non-secret *user* code is displayed).

Each named connection records App ID/client ID, authenticated user and an
explicit selected installation. API operations take a connection ID; there is no
automatic cross-connection fallback. Reads check the installation's current
repository list, not a locally maintained repository allowlist. OAuth calls
omit cookies, reject redirects, time out, and do not log response bodies.

## Multiple Apps, installations and workspace routing

App ID and Client ID identify the **App registration**. Installation ID identifies
one installation of that App on a personal account or organization. Installing
the same App in two organizations does not create new App IDs or Client IDs.
Device flow issues a **user access token** for the App/user authorization. It is
not an installation access token. The broker lists the user's accessible
installations, filters them by App ID, and saves the installation selected with
**Use account**. Repository checks use that saved installation's endpoint.

Each connection currently has one selected installation. Add separate named
connections for multiple installations of the same App (same App ID/Client ID),
or for different Apps. They can coexist. The same App/user may share an upstream
authorization, so revoking it can affect more than one local connection.

Workspace access is implicit in the approved installation's access to the
storage repository. There is no **Bind workspace** setup step or workspace-to-App
assignment. The hosted page carries the selected connection and installation
from discovery into every Git request. Changing that connection's installation
invalidates an already-open route and requires reconnect/discovery; denied or
revoked access never silently switches to another App. If multiple connections
can access the same storage repository, the user's connection choice selects the
route rather than inventing exclusive ownership from overlapping permissions.
Old local workspace-binding metadata is ignored.

Workspace identity remains `(storage repository, namespace)`, with a required
`workspace/manifest.json` document in `refs/documents/<namespace>`. The hosted app
verifies it before opening documents or inspecting Beads storage. Source-repo
memberships are optional; standalone workspaces need a nonblank `purpose`.
Member source repositories do not have to be GitHub repositories, and their
presence does not authorize access to private workspace storage. Exact-origin
grants and GitHub storage-repository access remain the authorization boundaries.

The [hosted bridge demo](hosted-pages.md) exposes approved-connection discovery,
repository listing and a default-branch Git-ref read. Add/revoke exact origin
and directory-subpath grants in settings; multiple connections may approve the
same origin, and each may have several pairs. `/` explicitly covers all paths;
edit or revoke it to narrow an old origin approval. Grants follow the document's
original load-time location, never a pathname acquired through SPA history.
Disconnect
also clears that connection's grants. Browser host permission alone does not
grant a connection. Revocation blocks subsequent requests in already-open tabs.
Repository inputs and last-workspace resume links use saved user preferences,
not bundled account defaults. The modern hosted app remembers the last workspace
and document in the extension too, scoped to its original document entry path;
each automatic restoration still verifies the chosen connection and installation.
Workflow dispatch still requires a future separate grant and operation.
Actions write is broader than dispatch-only at GitHub's token layer;
no Workflows/Contents write is needed for dispatching existing definitions.

## API request budgets

S3-compatible endpoints have separate connections and operation grants; see
[S3-compatible object storage](s3-connections.md). They reuse original-document
path authorization but do not use GitHub credentials or repository discovery.

The broker serializes management, token rotation and authorization preparation.
Online immutable Dolt blob downloads use a separate FIFO lane: up to six active
calls and 144 MiB of reserved response limits, with 64 waiting calls. Ordinary
blob calls reserve 24 MiB and large-blob part calls reserve 96 MiB; this limits
response admission, not total browser memory. Network/body reads run concurrently;
state/cache changes and response authorization run on the serialized lane against
fresh records. Disconnect, removal, grant changes, installation changes and stale
documents suppress in-flight results. Other operations retain serialized behavior.

It observes `Retry-After`, `X-RateLimit-Remaining`
and `X-RateLimit-Reset`, including a successful response that consumes the last
request. Primary cooldowns are shared across connections for the same GitHub
user: these are **user access tokens**, not installation access tokens, so another
App or installation does not provide a fresh independent user budget.
Secondary limits conservatively pause all connections, for at least one minute
and exponentially longer after repeated throttles. Cooldowns persist in
extension-origin storage across background-worker restarts. No automatic retry
loop runs: errors report a retry time, and requests during the cooldown do not
contact GitHub. A normal permission-denied `403` is not treated as throttling.

Repository membership and workspace-ref lists use ETag conditional requests.
Unchanged authenticated `304` responses save primary quota. Immutable Git objects
are reused from an in-memory LRU cache capped at 96 MiB / 256 entries, scoped by
connection, installation and endpoint. Repository membership is still revalidated
before cached objects are served; origin grants are checked on every hosted call.
Disconnect/removal/installation changes clear the connection's cache. No private
object cache is written to disk or shared with the hosted page's browser storage.
Large native Dolt blobs use bounded 3 MiB `gitBlobPart` replies while the complete
upstream object is held only in the bounded transient API cache. The hosted reader
reassembles and verifies the complete Git blob hash before handing bytes to WASM.
Ordinary document blobs keep their 16 MiB limit. Each part rechecks grants,
installation and repository access. Part reads require online access.
Reads are user-initiated; a Dolt reader should reuse pinned object IDs rather than
refetch all tablefiles. External clients can consume the shared user budget, so
the returned headers remain authoritative rather than a hard-coded request count.

References: [GitHub API best practices](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api)
and [REST API rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api).

## Verification and platform status

Unit tests cover polling limits/slowdown/expiry, token rotation, concurrent
disconnect/refresh, independent connections, installation selection, safe
responses and fixed read-only endpoints. Packaged Chrome tests exercise the real
settings page/background/IndexedDB with simulated GitHub replies. They do not
claim a real GitHub login or private-read acceptance; the steps above require the
user's authorization.

`pnpm run build:safari` produces a Safari bundle using a non-persistent background
script. The page uses the Safari `browser` namespace when available. Real signed
iPhone testing remains required: device login, polling after foreground/resume,
credential persistence, refresh and private read. Safari build success is not
on-device acceptance. No Dolt engine or WASM runs in the extension. The native
WKWebView broker fallback remains a separate experiment if Safari blocks the
required behavior.

Sources: [GitHub App user/device tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app),
[device-flow refresh exception](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens),
[Actions permissions](https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps#repository-permissions-for-actions).
