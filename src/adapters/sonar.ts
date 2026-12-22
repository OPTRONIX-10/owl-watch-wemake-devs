export type GateStatus = { status: string; failed: string[] };

export type Sonar = {
  /** The commit of the latest analysis of a pull request, or undefined before there is one. */
  analysedCommit(pr: number): Promise<string | undefined>;
  gate(pr: number): Promise<GateStatus>;
  issues(pr: number): Promise<string[]>;
};

export type SonarOptions = { token: string; projectKey: string; baseUrl?: string; fetch?: typeof fetch };

type PullRequestList = { pullRequests?: { key: string; commit?: { sha?: string } }[] };
type ProjectStatus = {
  projectStatus?: { status?: string; conditions?: { status: string; metricKey: string; actualValue?: string }[] };
};
type IssueList = { issues?: { rule: string; message: string; component: string; line?: number }[] };

export function createSonar({ token, projectKey, baseUrl = 'https://sonarcloud.io', fetch: send = fetch }: SonarOptions): Sonar {
  async function get<T>(path: string, query: Record<string, string>): Promise<T> {
    const response = await send(`${baseUrl}/api/${path}?${new URLSearchParams(query)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      throw Object.assign(new Error(`SonarQube ${path} answered ${response.status}`), { status: response.status });
    }
    return (await response.json()) as T;
  }

  return {
    async analysedCommit(pr) {
      const list = await get<PullRequestList>('project_pull_requests/list', { project: projectKey });
      return list.pullRequests?.find((entry) => entry.key === String(pr))?.commit?.sha;
    },
    async gate(pr) {
      const query = { projectKey, pullRequest: String(pr) };
      const { projectStatus } = await get<ProjectStatus>('qualitygates/project_status', query);
      const failed = (projectStatus?.conditions ?? [])
        .filter((condition) => condition.status === 'ERROR')
        .map((condition) => `${condition.metricKey} is ${condition.actualValue ?? 'failing'}`);
      return { status: projectStatus?.status ?? 'NONE', failed };
    },
    async issues(pr) {
      const query = { componentKeys: projectKey, pullRequest: String(pr), resolved: 'false', ps: '100' };
      const { issues = [] } = await get<IssueList>('issues/search', query);
      return issues.map(({ rule, message, component, line }) => {
        const file = component.slice(component.indexOf(':') + 1);
        return `${file}:${line ?? 0} ${rule} ${message}`;
      });
    },
  };
}
