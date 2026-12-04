ALTER TABLE "users" ADD COLUMN "timezone" text DEFAULT 'UTC' NOT NULL;--> statement-breakpoint
CREATE INDEX "meetings_started_status_idx" ON "meetings" USING btree ("started_at","status");--> statement-breakpoint
CREATE INDEX "usage_events_kind_at_idx" ON "usage_events" USING btree ("kind","at");