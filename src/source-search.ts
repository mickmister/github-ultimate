import { RE2JS } from 're2js';

export type SourcePattern = { query: string; regex: boolean; ignoreCase: boolean; limit: number };
export type SourceMatch = { line: number; text: string };

export function validateSourcePattern(pattern: SourcePattern) {
  if (!pattern.query || pattern.query.length > 200 || !Number.isInteger(pattern.limit) || pattern.limit < 1 || pattern.limit > 100) throw Error('Invalid source search pattern or limit.');

  return pattern.regex ? RE2JS.compile(pattern.query, pattern.ignoreCase ? RE2JS.CASE_INSENSITIVE : 0) : undefined;
}

/** Line-oriented like the existing Pi tool. No JavaScript RegExp executes user patterns. */
export function searchSource(text: string, pattern: SourcePattern): { matches: SourceMatch[]; truncated: boolean } {
  const regex = validateSourcePattern(pattern);
  const query = pattern.ignoreCase ? pattern.query.toLowerCase() : pattern.query;
  const matches: SourceMatch[] = [];
  let start = 0, line = 1;

  // Avoid split() allocating a second entire file and an array for minified/generated source.
  while (start < text.length) {
    const end = text.indexOf('\n', start), raw = text.slice(start, end < 0 ? text.length : end);
    const value = raw.endsWith('\r') ? raw.slice(0, -1) : raw;

    if (regex ? regex.matcher(value).find() : (pattern.ignoreCase ? value.toLowerCase() : value).includes(query)) {
      if (matches.length === pattern.limit) return { matches, truncated: true };

      matches.push({ line, text: value.slice(0, 300) });
    }

    if (end < 0) break;

    start = end + 1; line++;
  }

  return { matches, truncated: false };
}
