CREATE TABLE "experimental_orders" (
	"place" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "experimental_orders_place_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" uuid NOT NULL,
	CONSTRAINT "experimental_orders_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "n_back_rounds" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "n_back_rounds_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" uuid NOT NULL,
	"level" integer NOT NULL,
	"seed" bigint NOT NULL,
	"asked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"shown_at" timestamp with time zone DEFAULT now() NOT NULL,
	"times_shown" integer DEFAULT 1 NOT NULL,
	"place_presses" integer[],
	"letter_presses" integer[],
	"place_mistakes" integer,
	"letter_mistakes" integer,
	"time_taken_ms" bigint,
	"answered_at" timestamp with time zone,
	CONSTRAINT "n_back_rounds_answer_whole" CHECK (num_nulls("n_back_rounds"."place_presses", "n_back_rounds"."letter_presses", "n_back_rounds"."place_mistakes", "n_back_rounds"."letter_mistakes", "n_back_rounds"."time_taken_ms", "n_back_rounds"."answered_at") in (0, 6)),
	CONSTRAINT "n_back_rounds_ranges" CHECK ("n_back_rounds"."level" between 1 and 17 and "n_back_rounds"."seed" between 0 and 4294967295 and "n_back_rounds"."times_shown" >= 1 and "n_back_rounds"."place_mistakes" >= 0 and "n_back_rounds"."letter_mistakes" >= 0 and "n_back_rounds"."time_taken_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "relational_questions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "relational_questions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" uuid NOT NULL,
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
	CONSTRAINT "relational_questions_answer_whole" CHECK (num_nulls("relational_questions"."choice", "relational_questions"."is_right", "relational_questions"."time_taken_ms", "relational_questions"."answered_at") in (0, 4)),
	CONSTRAINT "relational_questions_ranges" CHECK ("relational_questions"."step" between 0 and 39 and "relational_questions"."level" between 1 and 10 and "relational_questions"."seed" between 0 and 4294967295 and "relational_questions"."times_shown" >= 1 and "relational_questions"."choice" between 0 and 2 and "relational_questions"."time_taken_ms" >= 0)
);
--> statement-breakpoint
ALTER TABLE "training_sessions" ADD COLUMN "exercise" text;--> statement-breakpoint
ALTER TABLE "experimental_orders" ADD CONSTRAINT "experimental_orders_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "n_back_rounds" ADD CONSTRAINT "n_back_rounds_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relational_questions" ADD CONSTRAINT "relational_questions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "n_back_rounds_one_open" ON "n_back_rounds" USING btree ("user_id") WHERE "n_back_rounds"."answered_at" is null;--> statement-breakpoint
CREATE INDEX "n_back_rounds_by_user" ON "n_back_rounds" USING btree ("user_id","answered_at");--> statement-breakpoint
CREATE UNIQUE INDEX "relational_questions_one_open" ON "relational_questions" USING btree ("user_id") WHERE "relational_questions"."answered_at" is null;--> statement-breakpoint
CREATE INDEX "relational_questions_by_user" ON "relational_questions" USING btree ("user_id","answered_at");--> statement-breakpoint
ALTER TABLE "training_sessions" ADD CONSTRAINT "training_sessions_exercise" CHECK ("training_sessions"."exercise" in ('n-back', 'relational'));