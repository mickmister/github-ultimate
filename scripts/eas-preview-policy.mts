import { spawnSync } from 'node:child_process';

export const ref = 'refs/heads/vk/46e5-vd-multi-instanc';
export class ReleaseError extends Error {
  code: number;
  constructor(message: string, code = 1) { super(message); this.code = code; }
}
export function run(command: string, args: string[]): string {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (result.error || result.status !== 0) {
    throw new ReleaseError('Release subprocess failed; raw output withheld. Consult Expo dashboard.', result.status || 1);
  }
  return result.stdout;
}
export function eas(target: 'ui' | 'mobile', args: string[]): any {
  const output = run('pnpm', ['--dir', target, 'exec', 'eas', ...args]);
  try { return JSON.parse(output); }
  catch { throw new ReleaseError('Invalid release response; raw output withheld.'); }
}
export function sourceGuard(manualAllowed = false): string {
  if (process.env.GITHUB_REF !== ref || !(process.env.GITHUB_EVENT_NAME === 'push'
    || (manualAllowed && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch'))) {
    throw new ReleaseError('Only approved workspace branch sources may publish preview.');
  }
  const sha = process.env.GITHUB_SHA ?? '';
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new ReleaseError('Invalid source SHA.');
  return sha;
}
export function fresh(sha: string): boolean {
  const current = run('git', ['rev-parse', 'HEAD']).trim() === sha
    && run('git', ['ls-remote', '--exit-code', 'origin', ref]).trim().split(/\s+/)[0] === sha;
  if (!current && process.env.PREVIEW_REQUIRED === '1') throw new ReleaseError('Required preview target superseded before publication; operation incomplete.');
  return current;
}
export function previewDestination(target: 'ui' | 'mobile'): string {
  const channelName = target === 'ui' ? 'v3-preview' : 'preview';
  const expected = (target === 'ui' ? process.env.EAS_V3_PREVIEW_BRANCH : process.env.EAS_PREVIEW_BRANCH) ?? '';
  if (!/^[\w.-]{1,128}$/.test(expected) || /^(production|development)$/i.test(expected)) {
    throw new ReleaseError('Configure EAS_PREVIEW_BRANCH to the explicitly approved preview-only EAS branch.');
  }
  // eas-cli 27.7.2 channel:view returns {currentPage: {...channel, updateBranches}}.
  const channel = eas(target, ['channel:view', channelName, '--non-interactive', '--json']).currentPage;
  const parseMapping = (value: unknown): { version: number; data: { branchId: string; branchMappingLogic: unknown }[] } => {
    try {
      const mapping = JSON.parse(String(value));
      if (mapping.version !== 0 || !Array.isArray(mapping.data)
        || mapping.data.some((entry: any) => typeof entry.branchId !== 'string')) throw new Error();
      return mapping;
    } catch { throw new ReleaseError('Invalid channel routing; refusing publication.'); }
  };
  const mapping = parseMapping(channel?.branchMapping);
  if (channel?.name !== channelName || channel.isPaused !== false || mapping.data.length !== 1
    || mapping.data[0].branchMappingLogic !== 'true' || !Array.isArray(channel.updateBranches)
    || channel.updateBranches.length !== 1 || channel.updateBranches[0].name !== expected
    || channel.updateBranches[0].id !== mapping.data[0].branchId) {
    throw new ReleaseError('Preview must route exclusively to the approved EAS branch without rollout.');
  }
  // Inspect every channel, not just production: a shared branch can affect other audiences.
  // channel:list emits {currentPage: Channel[]}; paginate to an empty page, fail closed on errors.
  const branchId = mapping.data[0].branchId;
  let seenPreview = false;
  for (let offset = 0; offset < 10000; offset += 25) {
    const page = eas(target, ['channel:list', '--limit', '25', '--offset', String(offset), '--non-interactive', '--json']).currentPage;
    if (!Array.isArray(page)) throw new ReleaseError('Invalid channel inventory; refusing publication.');
    if (page.length === 0) {
      if (!seenPreview) throw new ReleaseError('Preview missing from channel inventory.');
      return expected;
    }
    for (const other of page) {
      const routes = parseMapping(other.branchMapping);
      if (other.name === channelName) {
        if (other.id !== channel.id || other.branchMapping !== channel.branchMapping) {
          throw new ReleaseError('Preview routing changed during verification.');
        }
        seenPreview = true;
      } else if (routes.data.some(entry => entry.branchId === branchId)) {
        throw new ReleaseError('Approved preview branch is shared with another channel; refusing publication.');
      }
    }
  }
  throw new ReleaseError('Channel inventory exceeds verification bound; refusing publication.');
}
