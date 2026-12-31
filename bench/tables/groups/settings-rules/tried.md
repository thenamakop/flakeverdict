# Each tried value, one at a time

Shape (b), seeds 1 to 20, the scenarios `repeat-small`, `once-large`, `mixed-large`, `across-runs`, `flaky-large`, `flaky-large-outage`, `flaky-bursts`, `break-fixed`, `quiet`, `group-15-5`, `group-40-5`, `fuzzy-40-5`. All other settings are at their defaults. The criteria are counted over these scenarios only, so a pass here is not a pass of the whole benchmark; recall is that of the new rules, and criterion 3 holds it against 0.1.1.

| Value | Criterion 1 | Outage tests `flaky` at any record, `suspect` at record 200 | Criterion 3 | Recall `flaky`, `flaky-large` | `flaky-large-outage` | `flaky-bursts` | Criterion 4 | Criterion 8 | Groups found | Group tests named nowhere | Unmatched items |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| defaults | pass 5/5 | 0, 0.00% | pass 3/3 | 74.33% | 74.15% | 73.22% | pass 1/1 | pass 1/1 | 59/60 | 26 | 51 |
| `surgeMinFailures` 5 | pass 5/5 | 0, 0.00% | pass 3/3 | 74.33% | 74.15% | 73.22% | pass 1/1 | pass 1/1 | 59/60 | 26 | 51 |
| `surgeMinFailures` 20 | pass 5/5 | 0, 0.00% | pass 3/3 | 74.33% | 74.15% | 73.22% | pass 1/1 | pass 1/1 | 59/60 | 26 | 51 |
| `surgeFactor` 2 | pass 5/5 | 0, 0.00% | FAIL 0/3 | 73.20% | 73.30% | 72.30% | pass 1/1 | pass 1/1 | 59/60 | 26 | 29 |
| `surgeFactor` 5 | pass 5/5 | 0, 0.00% | pass 3/3 | 74.33% | 74.15% | 73.22% | pass 1/1 | pass 1/1 | 59/60 | 26 | 51 |
| `surgeKnownRuns` 10 | pass 5/5 | 0, 0.00% | pass 3/3 | 74.33% | 74.15% | 73.22% | pass 1/1 | pass 1/1 | 59/60 | 26 | 51 |
| `surgeKnownRuns` 20 | FAIL 3/5 | 438, 0.00% | pass 3/3 | 74.33% | 74.15% | 73.22% | pass 1/1 | pass 1/1 | 59/60 | 26 | 51 |
| `recurringRuns` 2 | pass 5/5 | 0, 0.00% | pass 3/3 | 74.33% | 74.15% | 73.22% | pass 1/1 | pass 1/1 | 59/60 | 26 | 93 |
| `recurringRuns` 4 | pass 5/5 | 0, 0.00% | pass 3/3 | 74.33% | 74.15% | 73.22% | pass 1/1 | pass 1/1 | 59/60 | 33 | 13 |
| `recurringRuns` 5 | pass 5/5 | 0, 0.00% | pass 3/3 | 74.33% | 74.15% | 73.22% | pass 1/1 | pass 1/1 | 58/60 | 63 | 2 |
| `massMinFailures` 3 | pass 5/5 | 0, 0.00% | pass 3/3 | 74.33% | 74.15% | 73.22% | pass 1/1 | pass 1/1 | 59/60 | 23 | 167 |
| `massMinFailures` 10 | pass 5/5 | 0, 0.00% | pass 3/3 | 74.33% | 74.15% | 73.22% | pass 1/1 | pass 1/1 | 59/60 | 35 | 3 |
| `massMinFailures` 20 | pass 5/5 | 0, 0.00% | pass 3/3 | 74.33% | 74.15% | 73.22% | pass 1/1 | pass 1/1 | 39/60 | 335 | 0 |
| `massMinFailures` 150 | pass 5/5 | 0, 0.00% | pass 3/3 | 74.33% | 74.15% | 73.22% | pass 1/1 | pass 1/1 | 0/60 | 1900 | 0 |
| `massShare` 0.05 | pass 5/5 | 0, 0.00% | pass 3/3 | 74.33% | 74.15% | 73.22% | pass 1/1 | FAIL 0/1 | 59/60 | 26 | 51 |
| `massShare` 0.1 | pass 5/5 | 0, 0.00% | pass 3/3 | 74.33% | 74.15% | 73.22% | pass 1/1 | FAIL 0/1 | 59/60 | 26 | 51 |
| `massShare` 0.3 | pass 5/5 | 0, 0.00% | pass 3/3 | 74.33% | 74.15% | 73.22% | pass 1/1 | pass 1/1 | 59/60 | 26 | 51 |
