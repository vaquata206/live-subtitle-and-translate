ALTER TABLE "usage_events" ADD COLUMN "source_event_key" text;--> statement-breakpoint
CREATE UNIQUE INDEX "usage_events_source_event_key_uidx" ON "usage_events" USING btree ("source_event_key");