CREATE TYPE "public"."account_status" AS ENUM('active', 'locked', 'deleted');--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "account_status" "account_status" DEFAULT 'active' NOT NULL;