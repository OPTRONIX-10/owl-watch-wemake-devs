# Submission checklist

Deadline: **Wed 23 Dec 2026, 11:59 PM IST.**

## Only you can do these
- [ ] Register for Night Shift on WeMakeDevs (each team member)
- [ ] Sign in to a model provider in Tirion: ChatGPT plan, Claude plan, GitHub Copilot or an API key
- [ ] Sign up at SonarQube Cloud with GitHub, import the repo, turn off Automatic Analysis (we scan from CI)
- [ ] Put `SONAR_TOKEN` in `.env` and in the repo's GitHub Actions secrets
- [ ] Record the demo video
- [ ] Post on X (@SonarSource @FutureAGI_ @WeMakeDevs) and LinkedIn (Sonar, Future AGI, WeMakeDevs)
- [ ] Star Omega on GitHub (HomeView draw)
- [ ] Fill in the Tirion and Omega feedback form, then submit

## Needed to qualify
- [ ] Public repo, open-source licence, README, no secrets
- [ ] SonarQube project link, quality gate passing on `main`
- [ ] Log of 6+ hours unattended, checked with `npm run verify-run`
- [ ] Video of 3 minutes or less: Tirion building, agents working, pull-the-plug test
- [ ] README lists other AI tools used

## Timeline (IST)
| When | What |
| --- | --- |
| Tue 22 Dec, evening | Prompts 1 to 5, SonarQube connected on the first push |
| By 2 AM Wed | Start `npm run night`, then do not touch it. No commits to the running checkout |
| Wed, about 9 AM | Read the comic, run `verify-run`. If the run failed, restart by noon at the latest |
| Wed, midday | Record prompt 6 and the pull-the-plug test (after the 6 hours, never during) |
| Wed, 6 PM | Everything submitted, leaving hours to spare |

## Video plan (2:50)
| Time | Shot |
| --- | --- |
| 0:00 | The comic on screen: "This was waiting for me this morning" |
| 0:20 | Tirion building the reporter from prompt 6 |
| 0:55 | The crew at work: log, incident note, Tirion's fix, SonarQube rejecting then passing a PR (only if that really happened) |
| 1:40 | Kill the process during a Tirion fix, restart it, same incident continues, still one PR |
| 2:20 | `verify-run` output for the night, SonarQube gate on `main` |
| 2:40 | The "What went wrong" panel, then the one PR waiting for approval |
