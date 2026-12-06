ALTER TYPE "public"."session_status" ADD VALUE 'paused' BEFORE 'evaluating';--> statement-breakpoint
ALTER TABLE "interview_sessions" ADD COLUMN "deadline_at" timestamp with time zone;--> statement-breakpoint
UPDATE "interview_sessions" SET "deadline_at" = "created_at" + interval '60 minutes';--> statement-breakpoint
ALTER TABLE "interview_sessions" ALTER COLUMN "deadline_at" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "interview_sessions" ADD COLUMN "paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "interview_sessions" ADD COLUMN "timed_out" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "interview_sessions" ADD CONSTRAINT "valid_session_pause_metadata" CHECK (("interview_sessions"."status"::text = 'paused') = ("interview_sessions"."paused_at" IS NOT NULL));
