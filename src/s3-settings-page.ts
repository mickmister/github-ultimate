import { extensionAPI } from './extension-api';
import { originPattern, trustedOrigin } from './hosted-protocol';
import { trustedSubpath, type HostedGrant } from './hosted-access';
import { s3BucketURL, s3SettingsSchema, type PublicS3Connection, type S3SettingsRequest } from './s3-protocol';
import type { MobileTelemetryStatus } from './mobile-telemetry';

const form = document.getElementById('s3-add') as HTMLFormElement;
const container = document.getElementById('s3-connections')!;
const status = document.getElementById('s3-status')!;
const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
let editing: string | undefined;

function credentialFields(isEditing: boolean) {
  for (const name of ['accessKeyId', 'secretAccessKey']) { field(name).required = !isEditing; field(name).placeholder = isEditing ? 'Leave blank to keep saved value' : ''; }

  field('sessionToken').placeholder = isEditing ? 'Leave blank to keep saved token' : '';
  field('clearSessionToken').checked = false;
  document.getElementById('s3-clear-session-token')!.hidden = !isEditing;
}

async function request<T>(request: S3SettingsRequest): Promise<T> {
  const response = await extensionAPI().runtime.sendMessage({ channel: 'github-ultimate-s3-settings-v1', request });

  if (!response?.ok) throw new Error(response?.error ?? 'S3 broker unavailable. Reload the extension.');

  return response.result;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) {
  const node = document.createElement(tag);

  if (text !== undefined) node.textContent = text;

  return node;
}

function button(parent: HTMLElement, text: string, action: () => Promise<void>) {
  const node = element('button', text);

  node.type = 'button'; parent.append(node);
  node.addEventListener('click', async () => {
    node.disabled = true; status.textContent = '';

    try { await action(); } catch (error) { status.textContent = error instanceof Error ? error.message : 'S3 settings failed.'; }
    finally { node.disabled = false; }
  });
}

async function reload() {
  const records = await request<PublicS3Connection[]>({ operation: 'list' });

  container.replaceChildren();
  await diagnostics(records);

  for (const record of records) {
    const card = element('article');

    card.setAttribute('aria-label', record.name);
    card.append(element('h3', record.name), element('p', `${record.endpoint} · ${record.bucket} · ${record.prefix || '(whole bucket)'} · ${record.region} · ${record.addressing} style`));
    card.append(element('p', `Read/list: ${record.allowRead ? 'enabled' : 'disabled'} · Upload: ${record.allowUpload ? 'enabled' : 'disabled'} · Replacement: ${record.allowOverwrite ? 'allowed' : 'not allowed'}`));
    button(card, 'Edit S3 connection', async () => {
      editing = record.id;
      for (const name of ['name', 'endpoint', 'bucket', 'region', 'prefix', 'addressing'] as const) field(name).value = record[name];
      for (const name of ['allowRead', 'allowUpload', 'allowOverwrite'] as const) field(name).checked = record[name];
      for (const name of ['accessKeyId', 'secretAccessKey', 'sessionToken']) field(name).value = '';
      credentialFields(true);
      field('name').focus(); status.textContent = 'Editing this connection. Blank credential fields keep saved values; enter replacements to rotate them. Hosted grants are retained.';
    });
    const originLabel = element('label', 'S3 hosted origin'), origin = element('input');

    origin.placeholder = 'https://your-app.example'; originLabel.append(origin);
    const pathLabel = element('label', 'S3 hosted subpath'), path = element('input');

    path.value = '/'; pathLabel.append(path);
    card.append(originLabel, pathLabel);
    let replacing: HostedGrant | undefined;

    button(card, 'Grant hosted S3 access', async () => {
      const source = trustedOrigin(origin.value.trim()), subpath = trustedSubpath(path.value);

      if (!await extensionAPI().permissions.request({ origins: [originPattern(source)] })) throw new Error('Browser host access was declined.');

      await request({ operation: 'grantOrigin', id: record.id, origin: source, subpath, replace: replacing });
      await reload(); status.textContent = 'S3 origin/subpath grant saved. Reload the hosted page after first approval.';
    });

    for (const grant of record.hostedGrants) {
      const row = element('p', `${grant.origin}${grant.subpath}`);

      button(row, `Edit S3 grant ${grant.origin}${grant.subpath}`, async () => { replacing = grant; origin.value = grant.origin; path.value = grant.subpath; origin.focus(); });
      button(row, `Revoke S3 grant ${grant.origin}${grant.subpath}`, async () => { await request({ operation: 'revokeOrigin', id: record.id, ...grant }); await reload(); status.textContent = 'S3 access revoked for this pair.'; });
      card.append(row);
    }

    button(card, 'Remove S3 connection', async () => { await request({ operation: 'remove', id: record.id }); await reload(); status.textContent = 'S3 connection and local credentials removed.'; });
    container.append(card);
  }

  if (!records.length) container.append(element('p', 'No S3 connections yet. Add your endpoint, bucket and credentials above.'));
}

async function diagnostics(records: PublicS3Connection[]) {
  const panel = document.getElementById('diagnostics-settings')!;

  const send = async (request: Record<string, unknown>) => {
    const reply = await extensionAPI().runtime.sendMessage({ channel: 'github-ultimate-diagnostics-settings-v1', request });

    if (!reply?.ok) throw Error('Could not save diagnostics settings.');

    return reply.result as MobileTelemetryStatus & { destinationId?: string };
  };

  const value = await send({ operation: 'get' });
  const enabled = element('input'), label = element('label', 'Collect and upload GitHub API diagnostics');

  enabled.type = 'checkbox'; enabled.checked = value.enabled; label.prepend(enabled);
  const destination = element('select'), destinationLabel = element('label', 'Diagnostics S3/R2 destination');
  const automatic = element('option', 'Automatic — first upload-enabled, non-overwrite connection');

  automatic.value = ''; destination.append(automatic);

  for (const record of records.filter(record => record.allowUpload && !record.allowOverwrite)) {
    const option = element('option', record.name);

    option.value = record.id; destination.append(option);
  }

  if (value.destinationId && !records.some(record => record.id === value.destinationId && record.allowUpload && !record.allowOverwrite)) {
    const missing = element('option', 'Selected connection unavailable');

    missing.value = value.destinationId; destination.append(missing);
  }

  destination.value = value.destinationId ?? ''; destinationLabel.append(destination);
  panel.replaceChildren(label, destinationLabel, element('p', 'On by default. Saves request method, duration and status as OpenTelemetry-derived Parquet in your bucket. No URLs, request bodies, response text or credentials. This device remembers your choice.'), element('p', `Destination: ${value.destination?.name ?? 'No eligible connection'} · ${value.state} · ${value.buffered} buffered · ${value.dropped} dropped`));

  if (value.key) panel.append(element('p', `Last export: ${value.key}`));

  button(panel, 'Save diagnostics settings', async () => { await send({ operation: 'save', enabled: enabled.checked, destinationId: destination.value || null }); await diagnostics(records); status.textContent = 'Diagnostics preference saved.'; });
  button(panel, 'Upload diagnostics now', async () => { await send({ operation: 'flush' }); await diagnostics(records); });
}

form.addEventListener('submit', async event => {
  event.preventDefault(); const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;

  submit.disabled = true;

  try {
    const config: Record<string, unknown> = { ...Object.fromEntries(new FormData(form)), allowRead: field('allowRead').checked, allowUpload: field('allowUpload').checked, allowOverwrite: field('allowOverwrite').checked };

    delete config.clearSessionToken;

    if (editing) {
      for (const name of ['accessKeyId', 'secretAccessKey', 'sessionToken']) if (config[name] === '') delete config[name];

      if (field('clearSessionToken').checked) {
        if (field('sessionToken').value) throw new Error('Enter a replacement session token or remove the saved token, not both.');

        config.sessionToken = '';
      }
    }

    const settings = s3SettingsSchema.parse(editing ? { operation: 'update', id: editing, ...config } : { operation: 'add', ...config });

    if (settings.operation !== 'add' && settings.operation !== 'update') throw new Error('Invalid S3 settings operation.');

    const origin = s3BucketURL(settings).origin;

    if (!await extensionAPI().permissions.request({ origins: [originPattern(origin)] })) throw new Error('Browser host access to the S3 endpoint was declined.');

    await request(settings);
    editing = undefined; form.reset(); await reload(); status.textContent = 'S3 connection saved. Approve hosted origin/subpath pairs below.';
  } catch (error) { status.textContent = error instanceof Error ? error.message : 'S3 connection could not be saved.'; }
  finally { submit.disabled = false; }
});
form.addEventListener('reset', () => { editing = undefined; credentialFields(false); });
void reload().catch(() => { status.textContent = 'S3 broker unavailable. Update or reload the extension.'; });
