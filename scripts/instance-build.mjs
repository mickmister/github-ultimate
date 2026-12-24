import { open, writeFile } from 'node:fs/promises';
import { compileInstanceDescriptor, parseInstanceDescriptor, INSTANCE_CONFIG_MAX_BYTES } from '../src/instance-config.ts';

/** Validate before invoking Next or deleting any prior build output. */
export async function readInstanceBuild(path) {
  if (path === undefined) return undefined;

  if (!path.trim()) throw new Error('ALOHAK_INSTANCE_CONFIG must name a descriptor file.');

  const file = await open(path, 'r');
  let bytes;

  try {
    const buffer = Buffer.alloc(INSTANCE_CONFIG_MAX_BYTES + 1);
    let size = 0;

    while (size < buffer.length) {
      const { bytesRead } = await file.read(buffer, size, buffer.length - size, size);

      if (!bytesRead) break;

      size += bytesRead;
    }

    if (size > INSTANCE_CONFIG_MAX_BYTES) throw new Error('Private-instance descriptor exceeds size limit.');

    bytes = buffer.subarray(0, size);
  } finally { await file.close(); }

  const descriptor = parseInstanceDescriptor(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  const text = compileInstanceDescriptor(descriptor);

  return {
    descriptor, text,
    basePath: descriptor.application.basePath === '/' ? '' : descriptor.application.basePath.slice(0, -1),
  };
}

export async function emitInstanceBuild(output, instance) {
  if (instance) await writeFile(`${output}/instance.json`, instance.text, { flag: 'wx' });
}
