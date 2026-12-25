CREATE TABLE "check_questions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "check_questions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"check_id" bigint NOT NULL,
	"place" integer NOT NULL,
	"type" text NOT NULL,
	"level" integer NOT NULL,
	"seed" bigint NOT NULL,
	"option_count" integer NOT NULL,
	"shown_at" timestamp with time zone,
	"times_shown" integer DEFAULT 0 NOT NULL,
	"choice" integer,
	"is_right" boolean,
	"time_taken_ms" bigint,
	"answered_at" timestamp with time zone,
	CONSTRAINT "check_questions_answer_whole" CHECK (num_nulls("check_questions"."choice", "check_questions"."is_right", "check_questions"."time_taken_ms", "check_questions"."answered_at") in (0, 4)),
	CONSTRAINT "check_questions_shown" CHECK (("check_questions"."times_shown" = 0) = ("check_questions"."shown_at" is null) and ("check_questions"."answered_at" is null or "check_questions"."shown_at" is not null)),
	CONSTRAINT "check_questions_ranges" CHECK ("check_questions"."place" >= 1 and "check_questions"."level" >= 1 and "check_questions"."seed" between 0 and 4294967295 and "check_questions"."option_count" >= 2 and "check_questions"."times_shown" >= 0 and "check_questions"."choice" between 0 and "check_questions"."option_count" - 1 and "check_questions"."time_taken_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "checks" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "checks_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" uuid NOT NULL,
	"week" integer NOT NULL,
	"is_long" boolean NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "checks_week" CHECK ("checks"."week" >= 0)
);
--> statement-breakpoint
ALTER TABLE "check_questions" ADD CONSTRAINT "check_questions_check_id_checks_id_fk" FOREIGN KEY ("check_id") REFERENCES "public"."checks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "checks" ADD CONSTRAINT "checks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "check_questions_by_place" ON "check_questions" USING btree ("check_id","place");--> statement-breakpoint
CREATE UNIQUE INDEX "checks_one_a_week" ON "checks" USING btree ("user_id","week");--> statement-breakpoint
CREATE UNIQUE INDEX "checks_one_open" ON "checks" USING btree ("user_id") WHERE "checks"."finished_at" is null;