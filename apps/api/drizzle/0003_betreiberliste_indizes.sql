DROP INDEX "orders_status_created_at_idx";--> statement-breakpoint
CREATE INDEX "orders_status_created_at_id_idx" ON "orders" USING btree ("status","created_at","id");--> statement-breakpoint
CREATE INDEX "orders_open_created_at_id_idx" ON "orders" USING btree ("created_at","id") WHERE "orders"."status" <> 'DRAFT' AND "orders"."status" <> 'ARCHIVED';