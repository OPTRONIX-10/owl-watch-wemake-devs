import { createHash } from 'node:crypto';
import { safeText } from './mask.ts';

export type ErrorEvent = { time: string; type: string; message: string; stack: string };

export type Fingerprint = { id: string; type: string; message: string; frame: string };

const PLACEHOLDERS: [RegExp, string][] = [
  [/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>'],
  [/"[^"\r\n]*"|'[^'\r\n]*'/g, '<value>'],
  [/\b(?=[a-f]*\d)[0-9a-f]{8,}\b/gi, '<id>'],
  [/\d+(?:\.\d+)?/g, '<n>'],
];

export function normaliseMessage(message: string): string {
  const masked = safeText(message, 500);
  const replaced = PLACEHOLDERS.reduce((text, [pattern, name]) => text.replace(pattern, name), masked);
  return replaced.replace(/\s+/g, ' ').trim();
}

/** Only file URLs are percent-encoded. A badly encoded one is kept as written rather than thrown on. */
function decodeFileUrl(text: string): string {
  if (!text.startsWith('file:')) return text;
  const path = text.replace(/^file:\/{2,3}/, '');
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}

function toPath(text: string): string {
  return decodeFileUrl(text).replaceAll('\\', '/').replace(/^\//, '');
}

/** `function file` of one stack line when it lies in the repository. Line numbers move with every edit, so none. */
function repoFrame(line: string, root: string): string | undefined {
  const match = /^\s*at (?:(.+?) \()?(.+?):\d+:\d+\)?\s*$/.exec(line);
  if (!match) return undefined;
  const [, name = '<anonymous>', location = ''] = match;
  const path = toPath(location);
  if (!path.toLowerCase().startsWith(root.toLowerCase())) return undefined;
  const relative = path.slice(root.length);
  return relative.includes('node_modules/') ? undefined : `${name} ${relative}`;
}

export function topRepoFrame(stack: string, repoRoot: string): string {
  const root = `${toPath(repoRoot).replace(/\/$/, '')}/`;
  for (const line of stack.split('\n')) {
    const frame = repoFrame(line, root);
    if (frame !== undefined) return frame;
  }
  return '';
}

export function fingerprint(event: ErrorEvent, repoRoot: string): Fingerprint {
  const message = normaliseMessage(event.message);
  const frame = topRepoFrame(event.stack, repoRoot);
  const id = createHash('sha256').update(JSON.stringify([event.type, message, frame])).digest('hex').slice(0, 12);
  return { id, type: event.type, message, frame };
}

/** Reads one JSON log line. Anything that is not a well-formed error entry gives undefined. */
export function parseErrorLine(text: string): ErrorEvent | undefined {
  let entry: unknown;
  try {
    entry = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof entry !== 'object' || entry === null) return undefined;
  const { level, time, type, message, stack } = entry as Record<string, unknown>;
  if (level !== 'error' || typeof message !== 'string') return undefined;
  return {
    time: typeof time === 'string' ? time : '',
    type: typeof type === 'string' ? type : 'Error',
    message,
    stack: typeof stack === 'string' ? stack : '',
  };
}
