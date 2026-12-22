CREATE TYPE "public"."revision_status" AS ENUM('awaiting_revision', 'submitted', 'reviewed');--> statement-breakpoint
CREATE TABLE "revision_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"camp_id" text NOT NULL,
	"assignment_id" text,
	"source_session_id" text NOT NULL,
	"student_id" text NOT NULL,
	"coach_id" text NOT NULL,
	"instruction" text NOT NULL,
	"status" "revision_status" DEFAULT 'awaiting_revision' NOT NULL,
	"revision_session_id" text,
	"created_at" timestamp with time zone NOT NULL,
	"submitted_at" timestamp with time zone,
	"reviewed_at" timestamp with time zone,
	CONSTRAINT "uq_revision_source_session" UNIQUE("source_session_id")
);
--> statement-breakpoint
ALTER TABLE "revision_requests" ADD CONSTRAINT "revision_requests_camp_id_camps_id_fk" FOREIGN KEY ("camp_id") REFERENCES "public"."camps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revision_requests" ADD CONSTRAINT "revision_requests_assignment_id_assignments_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."assignments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revision_requests" ADD CONSTRAINT "revision_requests_source_session_id_interview_sessions_id_fk" FOREIGN KEY ("source_session_id") REFERENCES "public"."interview_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revision_requests" ADD CONSTRAINT "revision_requests_student_id_users_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revision_requests" ADD CONSTRAINT "revision_requests_coach_id_users_id_fk" FOREIGN KEY ("coach_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revision_requests" ADD CONSTRAINT "revision_requests_revision_session_id_interview_sessions_id_fk" FOREIGN KEY ("revision_session_id") REFERENCES "public"."interview_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_revision_student_status" ON "revision_requests" USING btree ("student_id","status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_revision_camp" ON "revision_requests" USING btree ("camp_id","created_at" DESC NULLS LAST);