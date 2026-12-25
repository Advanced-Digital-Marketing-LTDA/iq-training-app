CREATE TABLE "daily_logs" (
	"user_id" uuid NOT NULL,
	"day" date NOT NULL,
	"sleep_minutes" integer NOT NULL,
	"exercise_minutes" integer NOT NULL,
	"utc_offset_minutes" integer NOT NULL,
	"logged_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_logs_user_id_day_pk" PRIMARY KEY("user_id","day"),
	CONSTRAINT "daily_logs_ranges" CHECK ("daily_logs"."sleep_minutes" between 0 and 1440 and "daily_logs"."exercise_minutes" between 0 and 1440 and "daily_logs"."utc_offset_minutes" between -720 and 840)
);
--> statement-breakpoint
ALTER TABLE "daily_logs" ADD CONSTRAINT "daily_logs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;