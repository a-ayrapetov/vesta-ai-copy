CREATE TABLE IF NOT EXISTS "body_profiles" (
	"id" serial PRIMARY KEY NOT NULL,
	"session_id" text NOT NULL,
	"user_id" integer,
	"audience" text DEFAULT 'any' NOT NULL,
	"shape" text,
	"height_cm" integer,
	"measurements" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"vertical_proportion" text,
	"fit_preference" text,
	"source" text DEFAULT 'manual' NOT NULL,
	"confidence" text,
	"observation" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "body_profiles" ADD CONSTRAINT "body_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "body_profiles_session_idx" ON "body_profiles" USING btree ("session_id");
