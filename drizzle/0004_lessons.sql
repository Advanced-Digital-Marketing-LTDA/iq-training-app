DROP INDEX "practice_questions_one_open";--> statement-breakpoint
ALTER TABLE "practice_questions" ADD COLUMN "lesson" text;--> statement-breakpoint
CREATE UNIQUE INDEX "practice_questions_one_open_each" ON "practice_questions" USING btree ("user_id",coalesce("lesson", '')) WHERE "practice_questions"."answered_at" is null;