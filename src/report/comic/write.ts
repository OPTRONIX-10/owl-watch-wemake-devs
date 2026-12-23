import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tirionEnv } from '../../adapters/env.ts';
import { createRealTirion } from '../../adapters/tirion-real.ts';
import { DEFAULT_TIMEOUTS } from '../../crew/config.ts';
import { atomicWrite } from '../../state/atomic.ts';
import { captionsFor, tirionCaptioner, type Captioner } from './captions.ts';
import { comicFacts } from './facts.ts';
import { renderPage } from './page.ts';
import { panelsOf, tellStory } from './story.ts';

export type ComicOptions = { runDir: string; dataDir: string; after: boolean; captioner?: Captioner };

/** Writes morning.html into the run folder, and nothing else there, and returns its path. */
export async function writeComic({ runDir, dataDir, after, captioner }: ComicOptions): Promise<string> {
  const facts = comicFacts(runDir, dataDir);
  const story = tellStory(facts);
  const captions = await captionsFor(panelsOf(story), captioner);
  const file = join(runDir, 'morning.html');
  atomicWrite(file, renderPage(facts, story, captions, { at: Date.now(), after }));
  return file;
}

type Env = Record<string, string | undefined>;

/** The real Tirion, in a temporary folder so that it touches neither the checkout nor the night's state. */
export function realCaptioner(env: Env, takeCall?: () => boolean): Captioner | undefined {
  const bin = env.TIRION_BIN;
  if (!bin) return undefined;
  return async (panels) => {
    const cwd = mkdtempSync(join(tmpdir(), 'owlwatch-comic-'));
    try {
      const runner = createRealTirion({ bin, dataDir: cwd, env: tirionEnv(env) });
      return await tirionCaptioner({ runner, cwd, timeoutMs: DEFAULT_TIMEOUTS.thinkTimeoutMs, takeCall })(panels);
    } finally {
      rmSync(cwd, { recursive: true, force: true, maxRetries: 5 });
    }
  };
}
