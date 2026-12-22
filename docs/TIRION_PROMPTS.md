# Build prompts for Tirion

Run in order from the repo root. Each ends in a commit made from Tirion's work. Steps 1 to 5 must be
done before the night run starts. Step 6 is recorded on screen for the demo video.

Every prompt starts with: *Read docs/SPEC.md first; its honesty rules outrank everything else. Plan,
then build. Run the tests and type check before you finish. Do not weaken or skip a test.*

## 1. Skeleton and the watched service
Create a Node.js 22.18+ TypeScript project (ES modules, run directly by Node). Install
@future-agi/omega-core, @future-agi/omega-sdk and @future-agi/omega-memory from npm (never install
anything from the @omega scope). Use github.com/future-agi/omega as the reference, especially
examples/cookbook/39-crash-safe-workflow, 41-nightly-scheduled-agent, 45-triage-handoff-desk and
52-supervise-cli-subagents. Add the MIT licence, .gitignore, .env.example and a GitHub Actions
workflow that runs type check, tests with lcov coverage, and the SonarQube Cloud scan. Build
services/pawmart and services/traffic as the spec describes, with tests for the behaviour that works. List the planted
bugs only in docs/PLANTED_BUGS.md, and keep hints about them out of code comments.

## 2. State that survives a crash
Build the ledger, log cursor, lock, budget counters, checkpoint saver, tool journal wiring and run
log. Every write goes to a temp file and is then renamed. Include log rotation, a half-written last line, and a stale lock in the tests.

## 3. The crew
Build Watcher, Triage, Fixer and Gatekeeper and the per-incident workflow. Put Tirion, GitHub and
SonarQube each behind a small interface so tests can use stand-ins. Enforce all four "ready"
conditions in code. There must be no merge call anywhere.

## 4. The reconciler
Build the reconciler from the "Surviving a crash" table. Add a test that starts the crew as a child
process, kills it with SIGKILL during each step in turn, restarts it, and asserts: finished steps ran
once, there is exactly one branch and one PR, and the budget was not reset. Add `npm run demo:plug`,
labelled DEMO, that shows the same thing without any account.

## 5. Ready for the night
Add `npm run night`, `npm run verify-run` and `npm run doctor`, which checks Node, Tirion, the
model, the SonarQube token, GitHub access and free disk space, without printing secrets. Then read the open SonarQube
issues on this project and fix them, one commit per kind of issue.

## 6. The morning comic (record this one)
Build the Reporter and morning.html exactly as the "morning comic" section says. Test that a caption
with an invented number is replaced, that the "What went wrong" panel is always present, and that
text from logs is escaped.

## 7. README
Write the README: what it does, the crew, a diagram, setup, running, the pull-the-plug test in three
commands, how SonarQube is used, known limits, that PawMart's bugs are planted, and the AI tools used.
