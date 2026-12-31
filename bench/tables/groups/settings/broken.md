# Broken tests

| Scenario | Shape | Tests | Never `broken` | Records until `broken`: lowest, middle, highest | Verdicts in the first record of the break |
| --- | --- | --- | --- | --- | --- |
| `break-fixed` | b | 1200 | 0 | 3, 3, 3 | new: 1200 |
| `break-fixed` | a | 1200 | 0 | 3, 3, 3 | new: 1200 |
| `break-fixed` | c | 1200 | 0 | 5, 5, 5 | new: 1200 |
| `break-never` | b | 1200 | 0 | 3, 3, 3 | new: 1200 |
| `break-never` | a | 1200 | 0 | 3, 3, 3 | new: 1200 |
| `break-never` | c | 1200 | 0 | 5, 5, 5 | new: 1200 |
