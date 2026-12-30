ALTER TABLE "banks" ALTER COLUMN "owner_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "banks" ADD CONSTRAINT "banks_official_public" CHECK ("banks"."owner_id" IS NOT NULL OR
    ("banks"."id" LIKE 'official-%' AND "banks"."visibility" = 'public' AND "banks"."review_status" = 'approved'));