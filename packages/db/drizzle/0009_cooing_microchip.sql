CREATE TYPE "public"."meeting_share_status" AS ENUM('active', 'paused');--> statement-breakpoint
ALTER TABLE "meeting_shares" ADD COLUMN "status" "meeting_share_status" DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_shares" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "meeting_shares" ADD COLUMN "paused_at" timestamp with time zone;