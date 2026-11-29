-- Skills no longer carry a turn-line reminder, and nothing writes one. Each stored version drops it
-- once. Versions are otherwise immutable, so the guard is lifted for this one update only.
DROP TRIGGER `skill_version_no_update`;
--> statement-breakpoint
UPDATE `skill_version` SET `metadata` = json_remove(`metadata`, '$.reminder')
WHERE json_type(`metadata`, '$.reminder') IS NOT NULL;
--> statement-breakpoint
CREATE TRIGGER `skill_version_no_update` BEFORE UPDATE ON `skill_version` BEGIN SELECT RAISE(ABORT, 'immutable skill version'); END;
