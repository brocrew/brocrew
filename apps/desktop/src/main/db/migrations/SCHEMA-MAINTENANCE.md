# Schema maintenance

Some database objects are written by hand rather than generated from `schema.ts`:

- indexes and triggers in migrations that `schema.ts` does not declare.

**A generated rebuild of a table drops them.** A migration that rebuilds a table the generator's
way (create a new table, copy the rows, drop the old, rename) loses every index and trigger on it
that `schema.ts` does not declare.

**So:**

- **A new hand-written index or trigger** joins `HAND_WRITTEN_OBJECTS` in `../hand-written-objects.ts`.
  `hand-written-schema-survives-a-rebuild.test.ts` fails until it does.
- **A migration that rebuilds a table** recreates that table's hand-written objects in the same
  migration.
- **At open,** a missing hand-written index or trigger is named, and only a migration restores it.
