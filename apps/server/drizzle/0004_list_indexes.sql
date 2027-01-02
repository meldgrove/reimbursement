-- The claims list read and sorted every claim, and every upload summed all earlier ones
-- (services/capacity.ts). Indexes only: earlier versions still run after a rollback.
CREATE INDEX "portal_claim_submitted_at_idx" ON "portal_claim" USING btree ("submitted_at","id");--> statement-breakpoint
CREATE INDEX "portal_upload_reserved_idx" ON "portal_upload" USING btree ("reserved_bytes") WHERE "portal_upload"."reserved_bytes" > 0;