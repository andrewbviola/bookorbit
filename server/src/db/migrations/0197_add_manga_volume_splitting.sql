DROP INDEX "manga_series_user_source_uidx";--> statement-breakpoint
ALTER TABLE "manga_series" ADD COLUMN "split_mode" varchar(16) DEFAULT 'single' NOT NULL;--> statement-breakpoint
ALTER TABLE "manga_series" ADD COLUMN "chapters_per_volume" integer;--> statement-breakpoint
ALTER TABLE "manga_series" ADD COLUMN "volume_index" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "manga_series" ADD COLUMN "volume_label" varchar(120);--> statement-breakpoint
ALTER TABLE "manga_series" ADD COLUMN "book_series_id" integer;--> statement-breakpoint
ALTER TABLE "manga_series" ADD CONSTRAINT "manga_series_book_series_id_book_series_id_fk" FOREIGN KEY ("book_series_id") REFERENCES "public"."book_series"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "manga_series_user_source_vol_uidx" ON "manga_series" USING btree ("user_id","repository_id","source_id","manga_id","volume_index");--> statement-breakpoint
CREATE INDEX "manga_series_user_manga_idx" ON "manga_series" USING btree ("user_id","repository_id","source_id","manga_id");--> statement-breakpoint
ALTER TABLE "manga_series" ADD CONSTRAINT "manga_series_split_mode_chk" CHECK ("manga_series"."split_mode" in ('single', 'volumes'));--> statement-breakpoint
ALTER TABLE "manga_series" ADD CONSTRAINT "manga_series_volume_index_chk" CHECK ("manga_series"."volume_index" >= 1);--> statement-breakpoint
ALTER TABLE "manga_series" ADD CONSTRAINT "manga_series_chapters_per_volume_chk" CHECK ("manga_series"."chapters_per_volume" is null or ("manga_series"."chapters_per_volume" >= 1 and "manga_series"."chapters_per_volume" <= 200));