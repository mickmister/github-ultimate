/** Name-only readiness contract; no secret values or provider access. @module */
export type SecretContract = { schema_version: 1; required_names: string[] };
export function readiness(contract: SecretContract, available: string[]) {
  if (contract.schema_version !== 1 || !Array.isArray(contract.required_names) || !Array.isArray(available) ||
    [...contract.required_names, ...available].some(name => typeof name !== 'string' || !/^[A-Z_][A-Z0-9_]*$/.test(name))) {
    throw Error('Invalid secret-name contract');
  }
  const missing_names = [...new Set(contract.required_names)].filter(name => !available.includes(name)).sort();
  return { ready: missing_names.length === 0, missing_names };
}
