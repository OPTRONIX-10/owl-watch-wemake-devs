# Build prompts for Tirion

Run in order from the repo root. Each ends in a commit made from Tirion's work. Steps 1 to 5 must be
done before the night run starts.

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

## 6. The morning comic
Run after the real night ended, on 23 December 2026. The prompt as sent:

> TASK 6: the morning comic. Build the Reporter's comic exactly as the "The morning comic" section of docs/SPEC.md says, on top of the existing src/report code (facts.ts already separates facts from wording; morning.txt keeps working as it does).
>
> What to build
> - morning.html written beside morning.txt when a night ends, and an npm script `comic` (`npm run comic -- <date>`) that makes it for a finished night, e.g. runs/2026-12-22. That real night ended before this code existed, so its comic must say, in small print, that it was drawn after the run from the run's own record, and when. Never write to or change night-shift.log, events.jsonl or morning.txt of a finished night.
> - Take the facts from the run folder's files and, where they are missing there, the ledger in data/. If the ledger is absent the comic must still work from the run folder alone and say what it does not know. Validate the date argument strictly (YYYY-MM-DD); SonarQube reports path traversal from command-line arguments, so derive folders only from checked values.
> - One self-contained file: no external fonts, scripts, images or network. Content-Security-Policy meta tag. Escape all text from logs. Links only to https://github.com/ pull requests.
>
> Panels, in order
> 1. Title: masthead "OWLWATCH", date, hours watched, "While you were asleep...", and one plain sentence with the result a reader can get in five seconds.
> 2. One panel per incident (up to 4, then a "and N more" line): the bug as a drawn villain, different per incident, in plain words what a shopper would have hit, what Tirion did, the time from alarm to ready, SonarQube's stamp (PASSED or REJECTED, from the log), the PR link.
> 3. "KRAK!" only if the process really crashed or was recovered.
> 4. "What went wrong", always. Besides failures, gate rejections and budget: when two incidents point at the same function in the same file, code must say they look like the same bug found twice, that their pull requests overlap, and that the reader should merge one and close the other. That happened on the real night (inc-5cea1fa7606c and inc-a75d1dbb5f2b).
> 5. "The quiet hours": a small honest strip or timeline of the night built from the log, showing when incidents happened and that the rest was watching. Quiet is not work; do not dress it up.
> 6. "Needs you": pull requests to review, most urgent first, saying none has been merged by Owlwatch.
> Small print: PawMart is a sample app with planted bugs and made-up traffic; the log and incidents are real; times shown in India time (IST) with the log being in UTC.
>
> Look
> A real comic page, not a dashboard with a theme: uneven panel grid, thick ink borders, halftone dots, speech bubbles, sound-effect lettering, a limited print palette (night blue, warm yellow, red, cream paper, ink). One consistent owl character in a night-watch cap, inline SVG, with different poses or expressions across panels. Readable body text (at least 15px), strong contrast. At phone width (375px) panels stack in one column with nothing cut off or overlapping. Prints on one page. Each panel has alt text; honour prefers-reduced-motion if anything moves. Write captions short, warm and funny in simple English; no jokes that hide a problem.
>
> Captions
> The model writes only captions, one call for the whole comic, through the existing Tirion thinking adapter. A caption with a number, status or link not in that panel's facts is replaced by the plain one written by code. If the model call fails or is unavailable, the comic is written with the plain captions, which must already be good.
>
> Tests
> Invented number or status replaced; "What went wrong" always present; text from logs escaped (try a script tag and an attribute breakout); KRAK only on a real crash; the same bug found twice is called out; a bad date refused; finished-night files unchanged; works without the ledger; no external requests in the HTML. No test may call the real Tirion or write into this checkout's runs/ or data/.
> Finish by running `npm run comic -- 2026-12-22` once for real. Do not touch services/pawmart or any pull request.

### 6b. A bolder comic (recorded for the video)

> TASK 6b: make the morning comic look bolder. A small, focused change in src/report/comic only. The facts, wording rules, panel order and small print stay as they are.
> 1. Turn each incident panel into a drawn scene instead of a row of icons: a halftone burst behind the villain, a bigger villain, and the owl reacting to it. Give each villain a big sound-effect word (for example SNATCH!, POOF!, BOO!) in the existing lettering style, slightly tilted, never covering text.
> 2. When two incidents are the same bug found twice, draw the same villain both times, the second in an obvious disguise (hat and false moustache), so the picture tells the truth the words tell.
> 3. Give the title panel a night sky: moon, stars and the shop roof with the owl sitting on it.
> 4. Fix the SonarQube issue typescript:S8786 at src/report/comic/facts.ts line 13: the regular expression REPORT_LINE can backtrack more than linearly. Simplify it or parse the line in plain code. No suppression.
> Keep: one self-contained file, inline SVG only, alt text, readable text of 15px or more, no sideways scrolling at 375px, one printed page for the real night. Update or add tests for the disguise and the sound words.
> Do not run `npm run comic` for real and do not write into runs/; the person driving you will draw the new page. While working run only the comic tests; run the type check and the full suite once at the end.

## 7. README
The prompt as sent:

> TASK 7: write README.md, and a short runs/2026-12-22/README.md. Documents only: change no code, and never touch the logs or reports in runs/. Read the code, docs/ and runs/ to check every claim; leave out what you cannot confirm. Also correct docs/SPEC.md only where it is wrong about what exists (a branch is owlwatch/<incident><suffix>; the report is morning.txt plus morning.html; on Windows a killed crew's Tirion does not survive).
>
> Readers are hackathon judges with two minutes, then a developer who wants to run it. Plain, short, friendly English. Lead with what it does, then the picture docs/images/morning-comic.png (with alt text) linking to runs/2026-12-22/morning.html.
>
> Must contain
> 1. What it is in two sentences; PawMart is a sample app with planted bugs and made-up traffic, said near the top.
> 2. "The real night": 7 h 0 min unattended, 22:08 to 05:08 IST on 22-23 December 2026, 4 alarms, 4 fixes that passed SonarQube, first pass each, nothing merged. Two of them (PR 2 and PR 4) are one bug found twice, so 3 different bugs. About 20 minutes of fixing, the rest watching. Link the log and events.jsonl. Next to the link, a small table turning the log's UTC times into IST (start, four alarms, stop), and the sentence that logs are in UTC, add 5:30. The laptop slept for about one second at 02:01:37 IST by accident; the same processes carried on. The log was looked at, read-only, a few times during the night; nobody answered or changed the agents.
> 3. A Mermaid diagram of the crew and a short table: Watcher (code), Triage (Omega agent), Fixer (Tirion supervised by Omega), Gatekeeper (code), Reporter. What Omega does here, what Tirion does, what SonarQube does, and the four conditions for "ready".
> 4. "Pull the plug": the real test on 23 December (runs/2026-12-23-plug): crew process killed during a fix at 15:08:39 IST, back about 4 seconds later, saved triage note and test commit reused, one branch, one pull request (PR 6), passed SonarQube. Say honestly that a second incident was still unfinished when that 12-minute run ended. Then how a judge can do it: `npm run night:short`, wait for "handoff to fixer" in runs/<date>-plug/night-shift.log, kill the pid in data/run-plug/lock.json (give the PowerShell and the bash line), watch the log. And `npm run demo:plug`, which needs no accounts and uses stand-ins.
> 5. Setup from a fresh clone: Node version, npm install, Tirion sign-in, gh, SonarQube Cloud, .env from .env.example, doctor, night, verify-run, comic.
> 6. SonarQube: gate on main must stay green, link https://sonarcloud.io/project/overview?id=OPTRONIX-10_owl-watch-wemake-devs ; a gate badge from SonarQube Cloud; the one open issue in services/pawmart/coupons.ts is a planted bug left for the crew. A GitHub branch rule on main requires CI and SonarQube before a pull request can be merged; the owner can still override it, and pushes documents and builds directly.
> 7. "What it cannot do / what is not proven": SonarQube has not yet rejected a real fix, so the retry loop is proven only by tests; running out of model quota is handled but only tested with a stand-in; the same bug with a different product counts as a new incident; it watches one JSON log; Windows is where it was tested; the first practice run found 6 bugs and fixed 0 (runs/2026-12-22-practice), which led to a fix in how the crew treats an unfinished Tirion step.
> 8. "AI tools used": Tirion is the main builder: it wrote the application code from the prompts in docs/TIRION_PROMPTS.md, and it writes the crew's fixes. Claude Code planned the project, wrote the spec and prompts, drove Tirion, checked results, prepared the demo video, and made some direct edits: the retry of flaky suites and time limits in src/crew/verify.ts and config.ts, the "incomplete" result in src/adapters/tirion.ts and src/crew/fixer.ts, prompt wording in src/crew/prompts.ts, test cleanup on Windows, the doctor's GitHub check, and tests for these.
> 9. Licence MIT.
>
> runs/2026-12-22/README.md: five to ten lines: what the files are, times in UTC and the same IST table, that the logs are untouched, that morning.html was drawn after the run, and `npm run verify-run runs/2026-12-22`.
> No tests need running for this. Check that every relative link points at a file that exists.
