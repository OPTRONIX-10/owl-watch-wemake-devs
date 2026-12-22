# Owlwatch

An overnight incident watcher built with Omega agents and Tirion. See [docs/SPEC.md](docs/SPEC.md).

**Status:** the watched service, its traffic generator and the crew's parts exist. There is no command
to run a night yet, and no crash reconciler.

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

Settings are listed in [.env.example](.env.example).

## AI tools used

Tirion (main tool) and Claude Code (planning, driving Tirion headlessly, verification).

## Licence

[MIT](LICENSE)
