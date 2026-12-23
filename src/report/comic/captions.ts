/** The Reporter agent writes the captions in one call. Code decides which of them are allowed to stay. */
import { agent, OmegaRuntime, ProviderRegistry } from '@future-agi/omega-core';
import { DATA_RULE, TirionModelProvider } from '../../adapters/model-provider.ts';
import type { TirionRunner } from '../../adapters/tirion.ts';
import { plain } from '../plain.ts';
import type { Panel } from './story.ts';

const MAX_CAPTION = 140;

export const reporterAgent = agent({
  id: 'reporter',
  name: 'Reporter',
  model: 'tirion',
  instructions: [
    'You write captions for a one-page comic about an owl that watched a web shop overnight.',
    DATA_RULE,
    'Answer with a JSON object that maps each panel key to one caption.',
    'Captions are short, warm and funny, in simple English. Never joke a problem away.',
    'Do not write numbers, links or statuses: the panel already shows them.',
  ].join(' '),
}).spec;

export type CaptionOptions = { runner: TirionRunner; cwd: string; timeoutMs: number; takeCall?: () => boolean };

export type Captioner = (panels: Panel[]) => Promise<Record<string, unknown>>;

export function tirionCaptioner({ runner, cwd, timeoutMs, takeCall }: CaptionOptions): Captioner {
  return async (panels) => {
    let calls = 0;
    const provider = new TirionModelProvider({
      runner,
      cwd,
      timeoutMs,
      // One call for the whole comic: no repair turn, the plain captions are good enough.
      takeCall: () => ++calls === 1 && (takeCall?.() ?? true),
      fallback: () => ({ content: '', toolCalls: [] }),
    });
    const runtime = new OmegaRuntime({ providers: new ProviderRegistry().register(provider) });
    const input = JSON.stringify(panels.map(({ key, facts }) => ({ key, facts })));
    const run = await runtime.run(reporterAgent, { input });
    const value: unknown = JSON.parse(String(run.content));
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  };
}

const WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, dozen: 12, twenty: 20, hundred: 100, twice: 2, both: 2, pair: 2, couple: 2,
};

const STATUSES = /\b(passed|rejected|failed|ready|crashed)\b/gi;
/** Claims Owlwatch can never make, or that would talk a problem away. */
const NEVER = [
  /\b(merg\w*|deployed|shipped|released|approved|live|safe|perfect)\b/i,
  /\b(fixed|solved|resolved|squashed|defeated|gone)\b/i,
  /\b(all (?:clear|good|done|well)|no (?:problems?|bugs?|worries)|nothing (?:broke|happened|wrong|to do))\b/i,
];
const NEGATED = /(?:\bnot|n't|\bnever)\s+(?:\w+\s+)?(?:passed|rejected|failed|ready|crashed)\b/i;
const LINK = /(?:https?:|www\.|\b[\w-]+\.(?:com|org|net|io|dev|ai)\b)\S*/gi;

function numbersIn(text: string): number[] {
  const digits = (text.match(/\d+/g) ?? []).map(Number);
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  return [...digits, ...words.filter((word) => Object.hasOwn(WORDS, word)).map((word) => WORDS[word]!)];
}

function honest(caption: string, { facts, statuses }: Panel): boolean {
  const known = facts.join('\n');
  const numbers = new Set(numbersIn(known));
  return (
    !NEVER.some((claim) => claim.test(caption)) &&
    !NEGATED.test(caption) &&
    numbersIn(caption).every((number) => numbers.has(number)) &&
    (caption.match(STATUSES) ?? []).every((word) => statuses.includes(word.toLowerCase())) &&
    (caption.match(LINK) ?? []).every((link) => facts.includes(link))
  );
}

/** The model's caption if it claims nothing the panel does not show, else the one code wrote. */
export function choose(offered: unknown, panel: Panel): string {
  if (typeof offered !== 'string') return panel.plain;
  const caption = plain(offered, MAX_CAPTION * 2);
  return caption && caption.length <= MAX_CAPTION && honest(caption, panel) ? caption : panel.plain;
}

export async function captionsFor(panels: Panel[], captioner: Captioner | undefined): Promise<Map<string, string>> {
  let offered: Record<string, unknown> = {};
  try {
    offered = (await captioner?.(panels)) ?? {};
  } catch {
    // No model, or no usable answer: the plain captions stand.
  }
  return new Map(panels.map((panel) => [panel.key, choose(Object.hasOwn(offered, panel.key) ? offered[panel.key] : undefined, panel)]));
}
