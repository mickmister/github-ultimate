import { extensionAPI } from './extension-api';
import { originPattern } from './hosted-protocol';
import { compileInstanceDescriptor, parseInstanceDescriptor } from './instance-config';
import { instanceApprovalKey, type InstanceApproval } from './instance-approvals';

const form = document.getElementById('instance-approval') as HTMLFormElement;
const input = document.getElementById('instance-descriptor') as HTMLTextAreaElement;
const status = document.getElementById('instance-status')!;
const list = document.getElementById('instance-approvals')!;
let records: InstanceApproval[] = [];

async function request<T>(value: unknown): Promise<T> {
  const response = await extensionAPI().runtime.sendMessage({ channel: 'github-ultimate-instance-settings-v1', request: value });

  if (!response?.ok) throw new Error(response?.error ?? 'Installation approval storage unavailable.');

  return response.result;
}

async function reload() {
  records = await request<InstanceApproval[]>({ operation: 'list' });
  list.replaceChildren();

  for (const record of records) {
    const article = document.createElement('article');
    const summary = document.createElement('p');
    const { descriptor } = record;

    summary.textContent = `${descriptor.instanceId} · ${descriptor.application.origin}${descriptor.application.basePath} · ${record.enabled ? 'Approved' : 'Revoked'} · generation ${record.generation}`;
    const details = document.createElement('pre');

    details.textContent = compileInstanceDescriptor(descriptor);
    const edit = document.createElement('button');

    edit.type = 'button'; edit.textContent = 'Load configuration for update';

    edit.onclick = () => { input.value = compileInstanceDescriptor(descriptor); input.focus(); };

    article.append(summary, details, edit);

    if (record.enabled) {
      const revoke = document.createElement('button');

      revoke.type = 'button'; revoke.textContent = 'Revoke installation approval';

      revoke.onclick = async () => {
        revoke.disabled = true;

        try {
          await request({ operation: 'revoke', descriptor, expectedGeneration: record.generation });
          await reload(); status.textContent = 'Approval revoked. Connection grants and stored resources are retained.';
        } catch { status.textContent = 'Could not revoke approval. Reload settings and retry.'; revoke.disabled = false; }
      };

      article.append(revoke);
    }

    list.append(article);
  }
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const button = form.querySelector('button')!;

  button.disabled = true;

  try {
    const descriptor = parseInstanceDescriptor(input.value);
    const current = records.find(record => instanceApprovalKey(record.descriptor) === instanceApprovalKey(descriptor));

    // Request browser permission directly from the settings-page user gesture.
    if (!await extensionAPI().permissions.request({ origins: [originPattern(descriptor.application.origin)] })) throw new Error('Browser host access declined.');

    await request({ operation: 'approve', descriptor, expectedGeneration: current?.generation ?? null });
    await reload(); status.textContent = 'Installation configuration approved. Connection grants are separate; private connection/routing support is still pending.';
  } catch { status.textContent = 'Could not approve configuration. Check descriptor, browser permission and current generation; reload settings if changed.'; }
  finally { button.disabled = false; }
});
void reload().catch(() => { status.textContent = 'Could not load installation approvals.'; });
