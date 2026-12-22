/** `incomplete`: Tirion ended by itself but was not satisfied, for example because a test still fails. */
export type TirionStatus = 'completed' | 'incomplete' | 'quota' | 'connection-lost' | 'timeout' | 'failed';

export type TirionRequest = {
  /** `think` answers a question in ask mode and keeps no session; `fix` edits the worktree. */
  kind: 'think' | 'fix';
  prompt: string;
  cwd: string;
  timeoutMs: number;
  resume?: string;
  /** Called as soon as each is known, so that a crash mid-run leaves them saved. */
  onSpawn?: (pid: number) => void;
  onSession?: (sessionId: string) => void;
};

export type TirionResult = {
  status: TirionStatus;
  text: string;
  detail: string;
  sessionId?: string;
  /** For `quota`: how long until the reset, when Tirion said. */
  resetInMs?: number;
};

export type TirionRunner = { run(request: TirionRequest): Promise<TirionResult> };

export type RawRun = { exitCode: number; timedOut: boolean; stderr: string; resultJson: string };

type ResultJson = {
  session_id?: string;
  final_text?: string;
  outcome?: { status?: string; reason?: string };
  error?: unknown;
  exit_classification?: string;
};

const QUOTA = /(?:plan's (?:extra usage )?limit is reached|quota[ _](?:exhausted|exceeded)|usage[ _]limit[ _](?:is )?reached)/i;
const UNIT_MS = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1_000 } as const;
const MAX_MODEL_REQUESTS = { think: 4, fix: 60 } as const;

/** The amounts that follow one another from the start of the text. */
function durationAtStart(text: string): number | undefined {
  // Sticky and bounded, so that it cannot backtrack over a long text.
  const part = /,?\s{0,8}(?:and )?(\d{1,9})\s{0,8}(days?|hours?|hrs?|minutes?|mins?|seconds?|secs?|[dhms])\b/iy;
  let total: number | undefined;
  for (let found = part.exec(text); found; found = part.exec(text)) {
    const unit = found[2]![0]!.toLowerCase() as keyof typeof UNIT_MS;
    total = (total ?? 0) + Number(found[1]) * UNIT_MS[unit];
  }
  return total;
}

/** Reads "resets in 2h 15m" and the like. Undefined when no time is given. */
export function parseResetMs(text: string): number | undefined {
  for (const phrase of text.split(/resets in /i).slice(1)) {
    const total = durationAtStart(phrase);
    if (total !== undefined) return total;
  }
  return undefined;
}

function parseJson(text: string): ResultJson {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null ? value : {};
  } catch {
    return {};
  }
}

function statusOf({ exitCode, timedOut }: RawRun, result: ResultJson, errorText: string): TirionStatus {
  if (timedOut || exitCode === 143) return 'timeout';
  if (exitCode === 0 && result.outcome?.status === 'completed') return 'completed';
  if (QUOTA.test(errorText)) return 'quota';
  if (exitCode === 1 && result.exit_classification === 'incomplete') return 'incomplete';
  return exitCode === 75 ? 'connection-lost' : 'failed';
}

export function readResult(raw: RawRun): TirionResult {
  const result = parseJson(raw.resultJson);
  // The answer is left out: it can quote log text, which must not decide whether the quota is spent.
  const errorText = `${JSON.stringify([result.outcome, result.error])} ${raw.stderr}`;
  const status = statusOf(raw, result, errorText);
  const resetInMs = status === 'quota' ? parseResetMs(errorText) : undefined;
  return {
    status,
    text: result.final_text ?? '',
    detail: `exit ${raw.exitCode}, ${result.exit_classification ?? result.outcome?.status ?? 'no result'}`,
    ...(result.session_id && { sessionId: result.session_id }),
    ...(resetInMs !== undefined && { resetInMs }),
  };
}

export function tirionArgs(request: TirionRequest, resultFile: string): string[] {
  const think = request.kind === 'think';
  return [
    '--prompt', '-',
    '--cd', request.cwd,
    // A fix streams events, because only the stream names the session before the run ends.
    '--format', think ? 'result-json' : 'jsonl',
    '--result-file', resultFile,
    '--timeout', String(Math.ceil(request.timeoutMs / 1000)),
    '--prompt-permission-mode', 'fail-on-ask',
    '--max-model-requests', String(MAX_MODEL_REQUESTS[request.kind]),
    ...(think ? ['--mode', 'ask', '--ephemeral'] : []),
    ...(request.resume && !think ? ['--resume', request.resume] : []),
  ];
}
