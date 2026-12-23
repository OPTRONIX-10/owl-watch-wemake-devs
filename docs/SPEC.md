# Owlwatch: overnight incident watcher

Planning document, written before the build. Tirion builds from this.

**In one line:** a crew of Omega agents watches a service's logs all night, writes up what broke,
has Tirion draft each fix, lets SonarQube judge it, and leaves a comic strip on your desk at 7 AM.
Nothing is merged without you.

## Honesty rules (these outrank every feature)

- Real clock only. No simulated time, no backfilled or edited logs in `runs/`.
- The watched service is a sample app with planted bugs and a traffic generator. The README says so.
- The local demo (`npm run demo:plug`) uses stand-ins for Tirion and SonarQube. Its output is
  labelled `DEMO` on every line and is never written to `runs/`.
- Failures are reported. The morning comic always has a "What went wrong" panel.
- The README lists every AI tool used: Tirion (main tool) and Claude Code (planning, driving Tirion
  headlessly, verification).

## The crew

| Agent | Kind | Job | Hands to |
| --- | --- | --- | --- |
| Watcher | code, no model | Tails the JSON logs from a saved cursor, groups errors by fingerprint, opens an incident when a new one appears | Triage |
| Triage | Omega agent | Reads the evidence, writes a short incident note (what, since when, impact, suspected file, confidence), picks severity, decides `fix` or `human` | Fixer, or Reporter |
| Fixer | Tirion, supervised by Omega | Works in a git worktree: writes a failing regression test first, then the smallest fix | Gatekeeper |
| Gatekeeper | code, no model | Runs the tests itself, pushes, opens a draft PR, waits for SonarQube's verdict on that PR, sends failing issues back to Fixer | Reporter |
| Reporter | code, plus an Omega agent for captions | Turns the night's record into `morning.txt` (plain text) and `morning.html` (the comic) | You |

The Watcher and Gatekeeper use no model on purpose: a verdict must not depend on a model's opinion.
Triage hands work on with Omega's handoff tool (cookbook 45). Fixer is run by Omega's
`SubagentSupervisor` with a `FileSubagentSessionStore` (cookbook 52).

## The rule that makes it trustworthy

A PR is marked `ready` only when all of these hold, each checked by code:

1. The new regression test fails on the base commit and passes on the fix commit.
2. The whole test suite passes in the worktree.
3. SonarQube's quality gate for that pull request is `OK`, for the exact commit that was pushed.
4. The diff touches only allowed paths and does not edit or delete existing tests or CI config.

If SonarQube is red, its issues go back to Tirion, at most twice. After that the incident is marked
`needs-human` with the reasons. `NONE`, a timeout or an API error counts as "not passed". Owlwatch has no code
path that merges.

## Surviving a crash

Tested on Windows with `@future-agi/omega-core` 1.9.0 before the build: after a hard kill, completed
steps do not repeat, but the step that was running does. With a tool journal, Omega refuses to
re-run that step ("its external effect is indeterminate"). Its docs say to check the real state,
then resume under a fresh run id. Owlwatch does exactly that.

One Omega workflow per incident, one checkpoint per step:
`triage -> reproduce -> fix -> verify -> publish -> gate -> record`.

- Checkpoints: written on `workflow.checkpointed` to a temp file, then renamed.
- Journal: `FileOmegaDurableTaskJournalStore`, one run id per incident attempt.
- On start, a **reconciler** looks at every unfinished incident and checks the real state of the
  interrupted step before resuming under run id `<incident>-r<n>`:

| Interrupted step | What the reconciler checks | Then |
| --- | --- | --- |
| triage | Is the note saved? | Reuse it, or ask again |
| reproduce / fix | Is there a commit with trailer `Owlwatch-Step: <incident>/<step>`? | Reuse the commit. Otherwise continue the same Tirion session with `--resume <session id>`; if that fails, reset the worktree and start the step again |
| publish | Does branch `owlwatch/<incident><suffix>` (the run suffix, empty on an ordinary night) exist on GitHub, and is there an open PR for it? | Reuse them, never open a second |
| gate | Nothing to undo | Poll again |

- Other saved state: log cursor (byte offset and file identity), incident ledger, model-call and Tirion-run counts.
  A restart must not reset the nightly budget.
- A lock file with the process id stops two copies running. A lock whose process is gone is taken over.
- Any orphaned Tirion process from the previous run is stopped before resuming, only if its saved
  pid and start time both match. On Windows a killed crew's Tirion does not survive, so there it is found already gone.

## Calling Tirion

`tirion --prompt - --cd <worktree> --format jsonl --result-file <file> --timeout <s> --prompt-permission-mode fail-on-ask --max-model-requests <n>`

- The task goes in on stdin. Read `outcome.status`, `session_id` and `usage` from the result.
- Exit 75 means the connection was lost: resume the session. Exit 143 means the timeout ran out.
- `inheritEnv: false`. Pass only `TIRION_HOME`, `PATH`, the Windows system variables it needs, and the one provider key
  variable if one is used. Tirion never receives `SONAR_TOKEN` or a GitHub token.
- Log lines are untrusted text. They are quoted as data in the prompt, cut to a fixed length, with
  secrets and emails masked.
- Default limits per night: 6 incidents to Tirion, 1 at a time, 2 gate retries each.

## The model behind the Omega agents

There is no separate model key. Triage and Reporter are real Omega agents whose model provider is a
small adapter, `TirionModelProvider`, that sends each turn to
`tirion --prompt - --mode ask --ephemeral --format result-json` and returns the text, including
Omega tool calls such as the handoff, as Omega expects it.

- The Claude plan does not support `--output-schema`. Ask for JSON in the prompt, validate it in
  code, allow one repair turn, then fall back to `needs-human`.
- Measured on the build machine: about 60 s of overhead per call. Default timeouts are 5 minutes for
  a thinking turn and 25 minutes for a fix.
- The plan has 5-hour and weekly limits. When Tirion reports quota exhausted, that is not a failed
  fix: log it, keep the incident open, wait until the reset time (or 30 minutes if none is given),
  and carry on. Heartbeats continue while waiting.

## Reading SonarQube

SonarQube Cloud Web API, token from `SONAR_TOKEN`:
`api/project_pull_requests/list` to match the analysed commit to the pushed commit,
`api/qualitygates/project_status?projectKey=&pullRequest=` for the verdict,
`api/issues/search?componentKeys=&pullRequest=` for what to fix.
Analysis runs in GitHub Actions with test coverage (`SonarSource/sonarqube-scan-action`).

## The service being watched

`services/pawmart/`: a small pet-shop HTTP API on `node:http`, with catalogue, cart, shipping quotes and
orders, in-memory storage and JSON-line logs. It has planted logic bugs that appear only with
particular requests, for example a coupon on an empty cart, a shipping quote for an unknown region, or two orders for the last item.
`services/traffic/` sends mostly good requests and, at random times, one that hits a bug. Which one and when is random, seeded
from the clock, and logged. The crew is never told what was planted.

The crew runs from its own checkout and works in worktrees, so fixing PawMart never changes the running crew.

## The log

`runs/<date>/night-shift.log`: `time | agent | incident | message`, one line per event, plus a heartbeat every 10 minutes.
`runs/<date>/events.jsonl` holds the same events for machines. Start, stop, crash recovery and every
handoff are logged. `npm run verify-run <dir>` reports the longest unattended stretch, any gap over
15 minutes, restarts and repeated steps, using only those files.

## The morning comic

`runs/<date>/morning.html`: one self-contained file, opens offline, prints on one page, has alt text for each panel. Halftone dots, thick
ink borders, speech bubbles, and an owl in a night-watch cap drawn as inline SVG.

1. **Title panel:** date, hours watched, "While you were asleep..."
2. **One panel per incident (up to 4):** the bug as a villain, what Tirion did, SonarQube's stamp (PASSED or REJECTED), link to the PR.
3. **"KRAK!" panel:** only if the process really crashed. Shows when, and the step it resumed from.
4. **"What went wrong" panel:** always there. Failed fixes, gate rejections, budget hit. If nothing: "Nothing I know of."
5. **"The quiet hours" panel:** a timeline of when alarms happened and when the crew was only watching.
6. **"Needs you" panel:** PRs to approve and questions, most urgent first.

Every number, link and status comes from the ledger. The model writes only the captions. A caption
that contains a number or status not in that panel's facts is replaced by a plain one written by code.

## Engineering bar

- Node 22.18+, TypeScript run directly by Node, ES modules, few dependencies.
- Only the `@future-agi/` packages for Omega; never the `@omega` scope.
- `node:test`, coverage above 80% on new code, including a test that really kills the process during **each** step.
- SonarQube gate green on `main`, never weakened, no broad exclusions, no `NOSONAR`.
- MIT licence, `.env.example`, no secrets in the repo.
