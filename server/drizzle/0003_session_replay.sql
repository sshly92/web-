CREATE TYPE "public"."session_mode" AS ENUM('full', 'replay');--> statement-breakpoint
ALTER TABLE "interview_sessions" ADD COLUMN "mode" "session_mode" DEFAULT 'full' NOT NULL;--> statement-breakpoint
ALTER TABLE "interview_sessions" ADD COLUMN "source_note_id" text;--> statement-breakpoint
ALTER TABLE "interview_sessions" ADD CONSTRAINT "interview_sessions_source_note_id_fk" FOREIGN KEY ("source_note_id") REFERENCES "public"."review_notes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_sessions_source_note" ON "interview_sessions" USING btree ("user_id","source_note_id");