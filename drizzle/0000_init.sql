CREATE TABLE "walkthroughs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source" text NOT NULL,
	"owner" text NOT NULL,
	"repo" text NOT NULL,
	"pr_number" integer NOT NULL,
	"head_sha" text NOT NULL,
	"title" text NOT NULL,
	"status" text NOT NULL,
	"error" text,
	"installation_id" integer,
	"pr" jsonb,
	"walkthrough" jsonb,
	"duration_ms" integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX "walkthroughs_commit_idx" ON "walkthroughs" USING btree ("owner","repo","pr_number","head_sha");--> statement-breakpoint
CREATE INDEX "walkthroughs_recent_idx" ON "walkthroughs" USING btree ("created_at");