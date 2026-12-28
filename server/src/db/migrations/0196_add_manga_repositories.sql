CREATE TABLE "manga_cached_pages" (
	"chapter_id" integer NOT NULL,
	"page_index" integer NOT NULL,
	"content_type" varchar(32) NOT NULL,
	"bytes" integer NOT NULL,
	"etag" varchar(64) NOT NULL,
	"accessed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "manga_cached_pages_chapter_id_page_index_pk" PRIMARY KEY("chapter_id","page_index")
);
--> statement-breakpoint
CREATE TABLE "manga_chapters" (
	"id" serial PRIMARY KEY NOT NULL,
	"book_id" integer NOT NULL,
	"remote_id" integer NOT NULL,
	"ordinal" integer NOT NULL,
	"name" text NOT NULL,
	"number" double precision NOT NULL,
	"scanlator" text,
	"page_count" integer,
	"start_page" integer,
	CONSTRAINT "manga_chapters_ordinal_chk" CHECK ("manga_chapters"."ordinal" >= 0),
	CONSTRAINT "manga_chapters_length_chk" CHECK ("manga_chapters"."page_count" is null or "manga_chapters"."page_count" > 0)
);
--> statement-breakpoint
CREATE TABLE "manga_repositories" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(100) NOT NULL,
	"base_url" text NOT NULL,
	"index_url" text NOT NULL,
	"authorization_enc" text,
	"allow_private_address" boolean DEFAULT false NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "manga_series" (
	"book_id" integer PRIMARY KEY NOT NULL,
	"file_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"repository_id" integer,
	"repository_name" varchar(100) NOT NULL,
	"source_id" varchar(24) NOT NULL,
	"source_name" text NOT NULL,
	"manga_id" integer NOT NULL,
	"chapter_count" integer NOT NULL,
	"refreshed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "manga_series_file_id_unique" UNIQUE("file_id"),
	CONSTRAINT "manga_series_chapter_count_chk" CHECK ("manga_series"."chapter_count" > 0)
);
--> statement-breakpoint
ALTER TABLE "libraries" ADD COLUMN "manga_owner_id" integer;--> statement-breakpoint
ALTER TABLE "manga_cached_pages" ADD CONSTRAINT "manga_cached_pages_chapter_id_manga_chapters_id_fk" FOREIGN KEY ("chapter_id") REFERENCES "public"."manga_chapters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manga_chapters" ADD CONSTRAINT "manga_chapters_book_id_manga_series_book_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."manga_series"("book_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manga_repositories" ADD CONSTRAINT "manga_repositories_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manga_series" ADD CONSTRAINT "manga_series_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manga_series" ADD CONSTRAINT "manga_series_file_id_book_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."book_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manga_series" ADD CONSTRAINT "manga_series_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manga_series" ADD CONSTRAINT "manga_series_repository_id_manga_repositories_id_fk" FOREIGN KEY ("repository_id") REFERENCES "public"."manga_repositories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "manga_cached_pages_access_idx" ON "manga_cached_pages" USING btree ("accessed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "manga_chapters_order_uidx" ON "manga_chapters" USING btree ("book_id","ordinal");--> statement-breakpoint
CREATE UNIQUE INDEX "manga_chapters_remote_uidx" ON "manga_chapters" USING btree ("book_id","remote_id");--> statement-breakpoint
CREATE INDEX "manga_chapters_page_idx" ON "manga_chapters" USING btree ("book_id","start_page");--> statement-breakpoint
CREATE UNIQUE INDEX "manga_repositories_location_uidx" ON "manga_repositories" USING btree ("base_url","index_url");--> statement-breakpoint
CREATE UNIQUE INDEX "manga_series_user_source_uidx" ON "manga_series" USING btree ("user_id","repository_id","source_id","manga_id");--> statement-breakpoint
CREATE INDEX "manga_series_repo_idx" ON "manga_series" USING btree ("repository_id");--> statement-breakpoint
ALTER TABLE "libraries" ADD CONSTRAINT "libraries_manga_owner_id_users_id_fk" FOREIGN KEY ("manga_owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "libraries_manga_owner_uidx" ON "libraries" USING btree ("manga_owner_id") WHERE "libraries"."manga_owner_id" is not null;