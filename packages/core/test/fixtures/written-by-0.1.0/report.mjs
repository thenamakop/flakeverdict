// A made-up shop suite: node report.mjs <report> <run number>. The run number decides what fails.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const [report, run] = process.argv.slice(2);
const n = Number(run);
const failure = (text) => `<failure type="Error" message="${text}">${text}</failure>`;
const test = (name, inside = '') => `<testcase classname="shop.Cart" name="${name}" time="0.2">${inside}</testcase>`;
const cases = [
  test('adds an item'),
  test('pays', n % 7 === 0 ? failure('the payment timed out') : ''),
  test('computes tax', n >= 200 || (n >= 7 && n <= 9) ? failure('expected 19, got 7') : ''),
  test('totals in €', n === 3 ? '<flakyFailure type="Error" message="rounded down">rounded down</flakyFailure>' : ''),
  test('empties the cart', n === 2 ? failure('the cart is not empty') : ''),
  test('sends a receipt', '<skipped/>'),
  test('lists offers'),
  test('lists offers', failure('no offers')),
];
mkdirSync(dirname(report), { recursive: true });
writeFileSync(report, `<testsuites><testsuite name="shop">${cases.join('')}</testsuite></testsuites>`);
