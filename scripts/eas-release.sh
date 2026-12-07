# Source from a release step. Commands/options belong in the workflow, not here.
# Raw EAS output can contain device identifiers on either stream, even on failure.
eas_output() {
  umask 077
  eas_tmp=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/eas.XXXXXXXX")
  trap 'if [[ -f "$eas_tmp/eas.json" ]]; then cp "$eas_tmp/eas.json" "$eas_config"; fi; rm -rf "$eas_tmp"' EXIT
}

eas_public_config() {
  eas_config="$1/eas.json"
  cp "$eas_config" "$eas_tmp/eas.json"
  node --input-type=module - "$eas_config" <<'JS'
import { readFileSync, writeFileSync } from 'node:fs';
const env = process.env;
const fail = () => { console.error('Configure a valid Expo token, public project UUID, owner and optional HTTPS entry URL.'); process.exit(1); };
if (!env.EXPO_TOKEN || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(env.EXPO_PROJECT_ID ?? '') || !/^[\w-]+$/.test(env.EXPO_OWNER ?? '')) fail();
const entry = process.argv[2] === 'mobile/eas.json' ? env.EXPO_PUBLIC_ALOHAK_URL : undefined;
if (entry) {
  try { const url = new URL(entry); if (url.protocol !== 'https:' || url.username || url.password) fail(); } catch { fail(); }
}
const path = process.argv[2];
const config = JSON.parse(readFileSync(path, 'utf8'));
Object.assign(config.build.base.env, { EXPO_PROJECT_ID: env.EXPO_PROJECT_ID, EXPO_OWNER: env.EXPO_OWNER });
if (entry) config.build.base.env.EXPO_PUBLIC_ALOHAK_URL = entry;
writeFileSync(path, JSON.stringify(config, null, 2) + '\n');
JS
}

eas_result() {
  local status="$1"
  if [[ "${OUTPUT_EAS_BUILD_TO_LOGS:-false}" == true ]]; then
    cat "$eas_tmp/stdout"
    cat "$eas_tmp/stderr" >&2
  fi
  if [[ "$status" != 0 ]]; then
    echo "EAS failed (exit $status). See the Expo dashboard; raw output is hidden unless explicitly enabled." >&2
    return "$status"
  fi
  node --input-type=module - "$eas_tmp/stdout" "$2" <<'JS'
import { readFileSync, appendFileSync } from 'node:fs';
let receipt;
try { receipt = JSON.parse(readFileSync(process.argv[2], 'utf8')); }
catch { console.error('Could not parse the EAS result. See the Expo dashboard.'); process.exit(1); }
const records = Array.isArray(receipt) ? receipt : [receipt];
const kind = process.argv[3];
// Never render arbitrary receipt text, signed URLs, device arrays or raw errors.
const safe = value => typeof value === 'string' && /^[\w.-]{1,128}$/.test(value) ? value : 'unavailable';
const owner = process.env.EXPO_OWNER ?? '';
const project = /^[\w-]+$/.test(owner) ? `https://expo.dev/accounts/${owner}/projects/alohak` : 'https://expo.dev';
const refs = records.filter(item => item && typeof item === 'object').map(item => {
  const id = safe(kind === 'update' ? item.group : item.id);
  const link = id === 'unavailable' ? 'https://expo.dev' : kind === 'update' ? `${project}/updates/${id}` : `https://expo.dev/builds/${id}`;
  return `- ${safe(item.platform)} · ${safe(item.status)} · [${kind === 'update' ? 'Update group' : 'Build / install'}](${link})`;
});
const summary = `## EAS ${kind}\n\nSource: ${safe(process.env.GITHUB_SHA)}\n\nPlatform: ${safe(process.env.PLATFORM)} · Profile/channel: ${safe(process.env.PROFILE)}\n\n${refs.join('\n')}\n`;
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
console.log(summary);
JS
}
