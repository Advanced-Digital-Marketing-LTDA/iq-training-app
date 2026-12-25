CREATE TABLE "practice_questions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "practice_questions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" uuid NOT NULL,
	"type" text NOT NULL,
	"step" integer NOT NULL,
	"level" integer NOT NULL,
	"seed" bigint NOT NULL,
	"asked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"shown_at" timestamp with time zone DEFAULT now() NOT NULL,
	"times_shown" integer DEFAULT 1 NOT NULL,
	"choice" integer,
	"is_right" boolean,
	"time_taken_ms" bigint,
	"answered_at" timestamp with time zone,
	CONSTRAINT "practice_questions_answer_whole" CHECK (num_nulls("practice_questions"."choice", "practice_questions"."is_right", "practice_questions"."time_taken_ms", "practice_questions"."answered_at") in (0, 4)),
	CONSTRAINT "practice_questions_ranges" CHECK ("practice_questions"."step" >= 0 and "practice_questions"."level" >= 1 and "practice_questions"."seed" between 0 and 4294967295 and "practice_questions"."times_shown" >= 1 and "practice_questions"."choice" >= 0 and "practice_questions"."time_taken_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "practice_questions" ADD CONSTRAINT "practice_questions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "practice_questions_one_open" ON "practice_questions" USING btree ("user_id") WHERE "practice_questions"."answered_at" is null;--> statement-breakpoint
CREATE INDEX "practice_questions_by_type" ON "practice_questions" USING btree ("user_id","type","id");