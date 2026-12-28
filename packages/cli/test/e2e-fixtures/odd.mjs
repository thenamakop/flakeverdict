// Test commands that behave badly: node odd.mjs <linger|slow|stuck|shout|split> <report>
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const [what, report] = process.argv.slice(2);
const passes = () => {
  mkdirSync(dirname(report), { recursive: true });
  const test = '<testcase classname="c" name="a"/>';
  writeFileSync(report, `<testsuites><testsuite name="s">${test}</testsuite></testsuites>`);
};

if (what === 'slow') {
  setTimeout(passes, 3000);
} else if (what === 'stuck') {
  // The report is written, and the command then never ends.
  passes();
  setInterval(() => {}, 1000);
} else if (what === 'linger') {
  passes();
  // Left behind with the folder of the run as its working folder.
  spawn(process.execPath, ['-e', 'setTimeout(() => {}, 8000)'], {
    cwd: dirname(report),
    detached: true,
    stdio: 'ignore',
  }).unref();
} else if (what === 'split') {
  // The two bytes of one character, sent apart.
  process.stdout.write(Buffer.from('caf\u00e9').subarray(0, 4));
  setTimeout(() => process.stdout.write(Buffer.from('caf\u00e9').subarray(4)), 200);
} else {
  // More than is kept, with the cut inside a secret that holds a space.
  process.stdout.write(`k SECRET-abc TOKEN${'y'.repeat(4085)}\nend`);
}
