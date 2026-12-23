# Owlwatch

[![Quality gate](https://sonarcloud.io/api/project_badges/measure?project=OPTRONIX-10_owl-watch-wemake-devs&metric=alert_status)](https://sonarcloud.io/project/overview?id=OPTRONIX-10_owl-watch-wemake-devs)

Owlwatch is a crew of agents that watches a service's logs overnight, and when something new breaks it writes a test, fixes the bug and opens a pull request that SonarQube judges. In the morning you get a one-page comic of what happened, and you decide what to merge.

**The watched service, PawMart, is a sample pet shop with planted bugs and made-up traffic.** The crew is never told what was planted.

[![The morning comic for the night of 22 December: a title panel with the Owlwatch owl, one panel for each alarm with its bug drawn as a villain, then what went wrong, the quiet hours and what needs you](docs/images/morning-comic.png)](runs/2026-12-22/morning.html)

*The real morning comic. GitHub shows the HTML as source, so download [morning.html](runs/2026-12-22/morning.html) and open it in a browser.*

## The real night

- **7 h 0 min unattended**, 22:08 to 05:08 IST, 22 to 23 December 2026.
- **4 alarms, 4 fixes that passed SonarQube**, each on the first pass. Owlwatch merged nothing.
- **3 different bugs**, not 4: [PR 2](https://github.com/OPTRONIX-10/owl-watch-wemake-devs/pull/2) and [PR 4](https://github.com/OPTRONIX-10/owl-watch-wemake-devs/pull/4) are one bug found twice. The others are [PR 3](https://github.com/OPTRONIX-10/owl-watch-wemake-devs/pull/3) and [PR 5](https://github.com/OPTRONIX-10/owl-watch-wemake-devs/pull/5).
- About **20 minutes of fixing**. The rest was watching.
- The laptop slept for about one second at 02:01:37 IST by accident. The same processes carried on.
- The log was looked at, read-only, a few times during the night. Nobody answered or changed the agents.

The record: [night-shift.log](runs/2026-12-22/night-shift.log) and [events.jsonl](runs/2026-12-22/events.jsonl). Logs are in UTC, add 5:30 for IST.

| | Start | Alarm 1 | Alarm 2 | Alarm 3 | Alarm 4 | Stop |
| --- | --- | --- | --- | --- | --- | --- |
| UTC (22 Dec) | 16:38 | 17:22 | 20:23 | 21:07 | 21:30 | 23:38 |
| IST | 22:08 | 22:52 | 01:53 (23 Dec) | 02:37 | 03:00 | 05:08 |

## The crew

```mermaid
flowchart LR
  log[PawMart JSON log] --> watcher[Watcher<br/>code]
  watcher --> triage[Triage<br/>Omega agent]
  triage -->|fix| fixer[Fixer<br/>Tirion, supervised by Omega]
  triage -->|human| reporter[Reporter]
  fixer --> gate[Gatekeeper<br/>code]
  gate -->|push, draft PR| sonar[SonarQube Cloud]
  sonar -->|verdict| gate
  gate -->|red, at most twice| fixer
  gate -->|ready or needs a human| reporter
  reporter --> you[morning.txt and morning.html]
```

| Who | What it is | Job |
| --- | --- | --- |
| Watcher | code, no model | Reads new log lines and opens an incident for a new kind of error |
| Triage | Omega agent | Writes a short incident note and hands off to the Fixer or to you |
| Fixer | Tirion, supervised by Omega | In its own git worktree, writes a failing test, then the fix |
| Gatekeeper | code, no model | Runs the tests, pushes, opens the pull request, waits for SonarQube |
| Reporter | code, plus an Omega agent | Code writes the facts; the agent writes only the comic's captions |

- **Omega** runs the Triage and Reporter agents and the Triage handoff, runs one checkpointed workflow per incident with a tool journal, and supervises the Tirion processes. The agents' thinking goes through Tirion, so there is no separate model key.
- **Tirion** writes the tests and the fixes.
- **SonarQube** judges the exact commit that was pushed. If the gate is red, its issues go back to Tirion.

A pull request is marked **ready** only when code has checked all four:

1. The new regression test fails before the fix and passes after it.
2. The test suite passes.
3. SonarQube's quality gate for that pull request is `OK`, for that exact commit.
4. The change stays in the allowed paths and does not edit or delete existing tests or CI config.

## Pull the plug

On 23 December we killed the crew process during a fix, at 15:08:39 IST ([the record](runs/2026-12-23-plug/night-shift.log)). It was back about 4 seconds later. It reused the saved triage note and the test commit, ended with one branch and one pull request for that fix ([PR 6](https://github.com/OPTRONIX-10/owl-watch-wemake-devs/pull/6)), and passed SonarQube. A second incident was still unfinished when that 12-minute run ended.

**Try it with no accounts** (after `npm install`). Tirion, GitHub and SonarQube are stand-ins, and every line says `DEMO`:

```sh
npm run demo:plug
```

**Try it for real** (needs the setup below):

1. `npm run night:short`
2. Wait for `handoff to fixer` in `runs/<date>-plug/night-shift.log`. In this mode a planted bug is triggered about every couple of minutes.
3. In another terminal, kill the process named in `data/run-plug/lock.json`:

   ```powershell
   Stop-Process -Id (Get-Content data/run-plug/lock.json | ConvertFrom-Json).pid -Force
   ```

   ```bash
   kill -9 "$(node -p "require('./data/run-plug/lock.json').pid")"   # Linux or macOS, not tested there
   ```

4. Watch the log: the supervisor restarts the crew, and it says what it reused. Ctrl+C stops everything.

## Run it yourself

You need Node 22.18 or newer (we used Node 25 on Windows 11), git, [`gh`](https://cli.github.com), Tirion and a SonarQube Cloud account.

The crew pushes branches and opens pull requests, so **use your own fork**.

1. Fork this repository, clone your fork, and run `npm install`.
2. Install Tirion and sign in to a model provider in it.
3. Run `gh auth login`. In a fork, also run `gh repo set-default <you>/<your-fork>`.
4. On SonarQube Cloud, import your fork and turn off Automatic Analysis. Put your organization and project key in `sonar-project.properties`, and add `SONAR_TOKEN` to the repository's GitHub Actions secrets. Enable Actions, then commit and push to `main`.
5. Copy [.env.example](.env.example) to `.env`. Set `TIRION_BIN`, `TIRION_HOME`, `SONAR_TOKEN` and `OWLWATCH_WORKTREES` (a folder outside the checkout).
6. Check everything. This wants a clean checkout equal to `origin/main`:

   ```sh
   npm run doctor
   ```

7. Start a night. Without `--hours` it runs until Ctrl+C:

   ```sh
   npm run night -- --hours 7
   ```

8. Afterwards, check the record. The night draws the comic itself; `comic` draws it again. Use your own run's date:

   ```sh
   npm run verify-run runs/<date>
   npm run comic -- <date>
   ```

Tests and type check: `npm test` and `npm run typecheck`.

## SonarQube

- [The project on SonarQube Cloud](https://sonarcloud.io/project/overview?id=OPTRONIX-10_owl-watch-wemake-devs). The quality gate on `main` must stay green.
- The one open issue, in [services/pawmart/coupons.ts](services/pawmart/coupons.ts), is a planted bug left for the crew.
- A GitHub branch rule on `main` requires CI and SonarQube before a pull request can be merged. The owner can still override it, and pushes documents and builds directly.

## What it cannot do, and what is not proven

- SonarQube has not yet rejected a real fix, so the retry loop is proven only by tests.
- Running out of model quota is handled, but only tested with a stand-in.
- The same bug with a different product counts as a new incident.
- It watches one JSON log.
- Windows is where it was tested.
- The first practice run found 6 bugs and fixed 0 ([record](runs/2026-12-22-practice/morning.txt)). That led to a fix in how the crew treats an unfinished Tirion step.

## AI tools used

- **Tirion** is the main builder. It wrote the application code from the prompts in [docs/TIRION_PROMPTS.md](docs/TIRION_PROMPTS.md), and it writes the crew's fixes.
- **Claude Code** planned the project, wrote the spec and prompts, drove Tirion, checked results and prepared the demo video. It also made some direct edits: the retry of flaky suites and time limits in `src/crew/verify.ts` and `config.ts`, the "incomplete" result in `src/adapters/tirion.ts` and `src/crew/fixer.ts`, prompt wording in `src/crew/prompts.ts`, test cleanup on Windows, the doctor's GitHub check, and tests for these.

The design is in [docs/SPEC.md](docs/SPEC.md). The planted bugs are listed in [docs/PLANTED_BUGS.md](docs/PLANTED_BUGS.md) (spoilers).

## Licence

[MIT](LICENSE).
