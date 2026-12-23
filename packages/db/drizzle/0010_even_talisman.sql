CREATE TABLE "publisher_event_identities" (
	"meeting_id" uuid NOT NULL,
	"seq" bigint NOT NULL,
	"digest" text NOT NULL,
	CONSTRAINT "publisher_event_identities_meeting_id_seq_pk" PRIMARY KEY("meeting_id","seq")
);
--> statement-breakpoint
CREATE TABLE "share_lifecycle_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"meeting_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"action" text NOT NULL,
	"after_seq" bigint NOT NULL,
	"at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "publisher_event_identities" ADD CONSTRAINT "publisher_event_identities_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_lifecycle_events" ADD CONSTRAINT "share_lifecycle_events_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "share_lifecycle_events_meeting_revision_uidx" ON "share_lifecycle_events" USING btree ("meeting_id","revision");--> statement-breakpoint
CREATE INDEX "share_lifecycle_events_meeting_order_idx" ON "share_lifecycle_events" USING btree ("meeting_id","after_seq","revision");