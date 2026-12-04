ALTER TABLE "meetings" ADD COLUMN "client_meeting_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "meetings_owner_client_id_uidx" ON "meetings" USING btree ("owner_id","client_meeting_id");