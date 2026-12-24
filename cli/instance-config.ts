import { open, writeFile } from 'node:fs/promises';
import { parseInstanceDescriptor, compileInstanceDescriptor, INSTANCE_CONFIG_MAX_BYTES } from '../src/instance-config.ts';

// Existing deployment composition can invoke this locally or in CI. No forge,
// issuer or runtime is contacted and no release system is introduced here.
const [input, output, ...extra] = process.argv.slice(2);

if (!input || !output || extra.length) {
  console.error('Usage: pnpm instance:compile <input.json> <output.json>');
  process.exitCode = 1;
} else {
  try {
    // Bound reads even if a mistakenly selected input is a large secret/log file.
    const file = await open(input, 'r');
    let bytes: Buffer;

    try {
      const buffer = Buffer.alloc(INSTANCE_CONFIG_MAX_BYTES + 1);
      let length = 0;

      while (length < buffer.length) {
        const { bytesRead } = await file.read(buffer, length, buffer.length - length, length);

        if (!bytesRead) break;

        length += bytesRead;
      }

      if (length > INSTANCE_CONFIG_MAX_BYTES) throw new Error('size');

      bytes = buffer.subarray(0, length);
    } finally { await file.close(); }

    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const compiled = compileInstanceDescriptor(parseInstanceDescriptor(text));

    // Never overwrite another deployment's output or leave a partially replaced
    // live descriptor. Build into a fresh staging directory, then publish it.
    await writeFile(output, compiled, { flag: 'wx', mode: 0o644 });
  } catch {
    console.error('Instance compilation failed: check input schema, size and unused output path.');
    process.exitCode = 1;
  }
}
