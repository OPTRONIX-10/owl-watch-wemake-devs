import { safeText } from '../log/mask.ts';

/** Control, direction-changing and line-separating characters, which could rewrite what a terminal shows. */
const UNPRINTABLE = /[\p{Cc}\p{Cf}\u2028\u2029]+/gu;

/** Log text made fit for a plain-text page: secrets masked, one line, nothing invisible, cut to length. */
export function plain(text: string, max = 300): string {
  return safeText(text.replace(UNPRINTABLE, ' '), max).replace(/\s+/g, ' ').trim();
}
