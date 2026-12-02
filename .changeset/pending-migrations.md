---
'@latticecms/store-mongo': patch
---

Adds `pendingMigrations(store, migrations)`, which returns each listed migration with no record, as `{ id, name }`. It runs `migrate()`'s checks of the list and of the records, takes no lock and writes nothing, so a process can refuse to start until a deploy step has migrated.

`migrate()` now finds pending migrations by id rather than by count. A migration whose record was deleted runs again on the next run, after the later ones that already ran. Before, when the deleted record was not the last, the run started at the count of records, ran the migration at that position again and failed on its record.
