export const DEFAULT_TEXT_LIMIT = 2_000;

type Rule = [pattern: RegExp, replacement: string];

// Every repetition is bounded or cannot backtrack, because log text is untrusted and may be huge.
const RULES: Rule[] = [
  [/-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]{0,30}PRIVATE KEY-----|$)/g, '[secret]'],
  [/\b(?:gh[pousr]_|github_pat_|sq[pau]_|sk-|xox[abprs]-)[A-Za-z0-9_-]{10,}/g, '[token]'],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, '[token]'],
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, '[token]'],
  [/\b(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{12,}/gi, '$1 [token]'],
  [/\b([a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/@:]{0,200}:[^\s/@]{1,200}@/gi, '$1[secret]@'],
  [
    /((?:password|passwd|pwd|secret|token|api[_-]?key|authorization|cookie)["']?\s{0,3}[:=]\s{0,3})(?!\[)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;&}"']+)/gi,
    '$1[secret]',
  ],
  [/[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,8}/g, '[email]'],
];

const SECRET_KEY = /password|passwd|pwd|secret|token$|api[_-]?key|authorization|cookie/i;

export function mask(text: string): string {
  return RULES.reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text);
}

export function limit(text: string, max: number = DEFAULT_TEXT_LIMIT): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}…[cut ${text.length - max} chars]`;
}

/** For any log text bound for a prompt or a report. Masks first, so a cut cannot split a secret. */
export function safeText(text: string, max: number = DEFAULT_TEXT_LIMIT): string {
  return limit(mask(text), max);
}

/** safeText over every string in a JSON value, hiding whole values that sit under a secret-looking key. */
export function safeValue(value: unknown, max: number = DEFAULT_TEXT_LIMIT): unknown {
  if (typeof value === 'string') return safeText(value, max);
  if (Array.isArray(value)) return value.map((item) => safeValue(item, max));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, SECRET_KEY.test(key) ? '[secret]' : safeValue(item, max)]),
  );
}
