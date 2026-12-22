/**
 * Starts Tirion and reports its process id at once, which Omega's sandbox does not expose.
 * Usage: node tirion-launch.ts <tirion program> [arguments]
 */
import { spawn } from 'node:child_process';

const [bin = '', ...args] = process.argv.slice(2);
const isScript = /\.(?:ts|mjs|js)$/.test(bin);
const child = isScript
  ? spawn(process.execPath, [bin, ...args], { stdio: 'inherit' })
  : spawn(bin, args, { stdio: 'inherit' });

process.stderr.write(`owlwatch-pid:${child.pid}\n`);
child.on('error', (error) => {
  process.stderr.write(`cannot start Tirion: ${error.message}\n`);
  process.exit(1);
});
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 143 : 1)));
