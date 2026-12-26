CREATE TABLE "outside_tests" (
	"user_id" uuid NOT NULL,
	"test" text NOT NULL,
	"taken_on" date NOT NULL,
	"score" integer NOT NULL,
	"saved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outside_tests_user_id_test_taken_on_pk" PRIMARY KEY("user_id","test","taken_on"),
	CONSTRAINT "outside_tests_test" CHECK ("outside_tests"."test" in ('wais-5', 'wais-iv', 'sb5', 'other')),
	CONSTRAINT "outside_tests_score" CHECK ("outside_tests"."score" between 40 and case when "outside_tests"."test" = 'other' then 200 else 160 end)
);
--> statement-breakpoint
ALTER TABLE "outside_tests" ADD CONSTRAINT "outside_tests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;