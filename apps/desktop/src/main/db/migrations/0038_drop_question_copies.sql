-- The derived copies of passed-up questions have no reader left, so their triggers, index and
-- tables go. A database that never had them has nothing to drop.
DROP TRIGGER IF EXISTS `question_copy_insert`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `question_copy_delete`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `question_copy_update`;
--> statement-breakpoint
DROP INDEX IF EXISTS `question_copy_key_idx`;
--> statement-breakpoint
DROP TABLE IF EXISTS `question_copy`;
--> statement-breakpoint
DROP TABLE IF EXISTS `question_copy_progress`;
