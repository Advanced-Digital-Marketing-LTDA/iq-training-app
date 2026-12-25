CREATE TABLE "vocabulary_cards" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "vocabulary_cards_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" uuid NOT NULL,
	"word" text NOT NULL,
	"direction" text NOT NULL,
	"options" text[] NOT NULL,
	"asked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"shown_at" timestamp with time zone DEFAULT now() NOT NULL,
	"times_shown" integer DEFAULT 1 NOT NULL,
	"choice" integer,
	"is_right" boolean,
	"time_taken_ms" bigint,
	"answered_at" timestamp with time zone,
	CONSTRAINT "vocabulary_cards_answer_whole" CHECK (num_nulls("vocabulary_cards"."choice", "vocabulary_cards"."is_right", "vocabulary_cards"."time_taken_ms", "vocabulary_cards"."answered_at") in (0, 4)),
	CONSTRAINT "vocabulary_cards_options" CHECK (cardinality("vocabulary_cards"."options") = 4 and "vocabulary_cards"."word" = any("vocabulary_cards"."options") and "vocabulary_cards"."direction" in ('meaning', 'word')),
	CONSTRAINT "vocabulary_cards_ranges" CHECK ("vocabulary_cards"."times_shown" >= 1 and "vocabulary_cards"."choice" between 0 and 4 and "vocabulary_cards"."time_taken_ms" >= 0)
);
--> statement-breakpoint
ALTER TABLE "vocabulary_cards" ADD CONSTRAINT "vocabulary_cards_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "vocabulary_cards_one_open_each" ON "vocabulary_cards" USING btree ("user_id","word") WHERE "vocabulary_cards"."answered_at" is null;--> statement-breakpoint
CREATE INDEX "vocabulary_cards_by_user" ON "vocabulary_cards" USING btree ("user_id","answered_at");