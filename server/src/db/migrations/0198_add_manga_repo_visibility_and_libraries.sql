DROP INDEX "libraries_manga_owner_uidx";--> statement-breakpoint
ALTER TABLE "libraries" ADD COLUMN "manga_bucket_key" varchar(120) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "libraries" ADD COLUMN "hide_from_recents" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "manga_repositories" ADD COLUMN "admin_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "manga_repositories" ADD COLUMN "library_name" varchar(100);--> statement-breakpoint
ALTER TABLE "manga_repositories" ADD COLUMN "hide_from_recents" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "libraries_manga_owner_bucket_uidx" ON "libraries" USING btree ("manga_owner_id","manga_bucket_key") WHERE "libraries"."manga_owner_id" is not null;