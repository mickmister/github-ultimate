import type { InstanceDescriptor } from '../../src/instance-config';

export const instancePin = (n = 'a') => `sha256:${n.repeat(64)}`;

export function instanceDescriptor(): InstanceDescriptor {
  return {
    schema: 'alohak-instance/v1', instanceId: 'private-team', configurationRevision: instancePin(),
    application: { origin: 'https://app.example.test', basePath: '/team/pi-web/', release: instancePin(), composition: instancePin() },
    authority: { issuer: 'https://identity.example.test', audience: 'private-team', profile: 'personal' },
    forge: { kind: 'gitea', webOrigin: 'https://git.example.test', apiBase: 'https://git.example.test/api/v1' },
    workspaceStore: { id: 'workspace-one', adapter: 'nugs-s3', endpoint: 'https://objects.example.test/', region: 'local', bucket: 'private', prefix: 'workspaces/one/', addressing: 'path' },
    execution: { repository: 'team/workflows', entry: '.github/workflows/workflow-process.yml', runtimeRelease: instancePin(), catalog: instancePin() },
    inference: { connectionProfile: 'chatgpt', requiredCapability: 'chatgpt-plan-responses' },
  };
}
