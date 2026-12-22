/** What a Windows program needs to run and to find its saved sign-in. */
const SYSTEM_VARIABLES = [
  'PATH',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'SystemRoot',
  'ComSpec',
  'PATHEXT',
];

type Env = Record<string, string | undefined>;

export function pickEnv(source: Env, names: string[]): Record<string, string> {
  const picked: Record<string, string> = {};
  for (const name of names) {
    const value = source[name];
    if (value !== undefined) picked[name] = value;
  }
  return picked;
}

/**
 * Everything Tirion is given: TIRION_HOME, PATH, the Windows variables and at most one provider key,
 * named by OWLWATCH_PROVIDER_KEY_VAR. SonarQube and GitHub tokens are refused as that key.
 */
export function tirionEnv(source: Env = process.env): Record<string, string> {
  const key = source.OWLWATCH_PROVIDER_KEY_VAR;
  if (key && /sonar|^gh_|github/i.test(key)) throw new Error(`${key} must never be passed to Tirion`);
  return pickEnv(source, ['TIRION_HOME', ...SYSTEM_VARIABLES, ...(key ? [key] : [])]);
}

/** For running a worktree's tests, which is running code a model wrote: no tokens and no Tirion home. */
export function testEnv(source: Env = process.env): Record<string, string> {
  return pickEnv(source, [...SYSTEM_VARIABLES, 'HOME', 'TEMP', 'TMP', 'TMPDIR']);
}
