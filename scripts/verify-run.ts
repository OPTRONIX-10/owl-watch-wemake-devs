/** npm run verify-run <dir> */
import { verifyRun } from '../src/verify-run/verify.ts';

const [dir] = process.argv.slice(2);
if (dir) {
  const { passed, lines } = verifyRun(dir);
  console.log(lines.join('\n'));
  process.exitCode = passed ? 0 : 1;
} else {
  console.error('Usage: npm run verify-run <run folder>');
  process.exitCode = 2;
}
