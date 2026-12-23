# Owlwatch

An overnight incident watcher built with Omega agents and Tirion. See [docs/SPEC.md](docs/SPEC.md).

**Status:** the watched service, its traffic generator, the crew's parts, the doctor, the night
launcher, the run check and the plain-text morning report exist. `npm run night` needs
`scripts/supervise.ts` and the crash reconciler, which are not in place yet.

The watched service, PawMart, is a sample app with planted bugs, and it comes with a traffic
generator that exercises it.

## Run

Needs Node 22.18 or newer.

```sh
npm install
npm run pawmart    # the shop API, on http://127.0.0.1:3000
npm run traffic    # in a second terminal
npm test
npm run typecheck
```

A night, once `.env` is filled in:

```sh
npm run doctor                      # checks everything a night needs
npm run night -- --hours 8          # doctor, then PawMart, traffic and the crew; Ctrl+C stops all
npm run night:short                 # suffix -plug, a bug-triggering visit about every 2 minutes
npm run verify-run runs/<date>      # how long it ran unattended, from the run log alone
npm run comic -- <YYYY-MM-DD>       # draws runs/<date>/morning.html for a finished night
```

A night also writes `morning.html`, a one-page comic of the same facts. Tirion writes only its captions.

A night keeps its state in `data/`. With `--run-suffix <text>` it uses `data/run<text>` instead, and
`night:short` uses `data/run-plug`.

Settings are listed in [.env.example](.env.example).

## AI tools used

Tirion (main tool) and Claude Code (planning, driving Tirion headlessly, verification).

## Licence

[MIT](LICENSE)
