import type { MangaExtensionSettings, MangaSource, MangaSplitMode } from '@bookorbit/types';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';

import { users } from './auth';
import { bookFiles, books } from './books';
import { bookSeries } from './series';

export const mangaRepositories = pgTable(
  'manga_repositories',
  {
    id: serial('id').primaryKey(),
    name: varchar('name', { length: 100 }).notNull(),
    baseUrl: text('base_url').notNull(),
    indexUrl: text('index_url').notNull(),
    authorizationEnc: text('authorization_enc'),
    allowPrivateAddress: boolean('allow_private_address').notNull().default(false),
    enabled: boolean('enabled').notNull().default(true),
    adminOnly: boolean('admin_only').notNull().default(false),
    libraryName: varchar('library_name', { length: 100 }),
    hideFromRecents: boolean('hide_from_recents').notNull().default(false),
    extensionSettings: jsonb('extension_settings').$type<Record<string, MangaExtensionSettings>>().notNull().default({}),
    sources: jsonb('sources').$type<MangaSource[]>().notNull().default([]),
    createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdateFn(() => new Date()),
  },
  (t) => [uniqueIndex('manga_repositories_location_uidx').on(t.baseUrl, t.indexUrl)],
);

export type MangaRepositoryRow = typeof mangaRepositories.$inferSelect;

export const mangaSeries = pgTable(
  'manga_series',
  {
    bookId: integer('book_id')
      .primaryKey()
      .references(() => books.id, { onDelete: 'cascade' }),
    fileId: integer('file_id')
      .notNull()
      .unique()
      .references(() => bookFiles.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    repositoryId: integer('repository_id').references(() => mangaRepositories.id, { onDelete: 'set null' }),
    repositoryName: varchar('repository_name', { length: 100 }).notNull(),
    sourceId: varchar('source_id', { length: 24 }).notNull(),
    sourceName: text('source_name').notNull(),
    mangaId: integer('manga_id').notNull(),
    splitMode: varchar('split_mode', { length: 16 }).$type<MangaSplitMode>().notNull().default('single'),
    chaptersPerVolume: integer('chapters_per_volume'),
    volumeIndex: integer('volume_index').notNull().default(1),
    volumeLabel: varchar('volume_label', { length: 120 }),
    bookSeriesId: integer('book_series_id').references(() => bookSeries.id, { onDelete: 'set null' }),
    chapterCount: integer('chapter_count').notNull(),
    refreshedAt: timestamp('refreshed_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('manga_series_user_source_vol_uidx').on(t.userId, t.repositoryId, t.sourceId, t.mangaId, t.volumeIndex),
    index('manga_series_repo_idx').on(t.repositoryId),
    index('manga_series_user_manga_idx').on(t.userId, t.repositoryId, t.sourceId, t.mangaId),
    check('manga_series_chapter_count_chk', sql`${t.chapterCount} > 0`),
    check('manga_series_split_mode_chk', sql`${t.splitMode} in ('single', 'volumes')`),
    check('manga_series_volume_index_chk', sql`${t.volumeIndex} >= 1`),
    check(
      'manga_series_chapters_per_volume_chk',
      sql`${t.chaptersPerVolume} is null or (${t.chaptersPerVolume} >= 1 and ${t.chaptersPerVolume} <= 200)`,
    ),
  ],
);

export type MangaSeriesRow = typeof mangaSeries.$inferSelect;

export const mangaChapters = pgTable(
  'manga_chapters',
  {
    id: serial('id').primaryKey(),
    bookId: integer('book_id')
      .notNull()
      .references(() => mangaSeries.bookId, { onDelete: 'cascade' }),
    remoteId: integer('remote_id').notNull(),
    ordinal: integer('ordinal').notNull(),
    name: text('name').notNull(),
    number: doublePrecision('number').notNull(),
    scanlator: text('scanlator'),
    pageCount: integer('page_count'),
    startPage: integer('start_page'),
  },
  (t) => [
    uniqueIndex('manga_chapters_order_uidx').on(t.bookId, t.ordinal),
    uniqueIndex('manga_chapters_remote_uidx').on(t.bookId, t.remoteId),
    index('manga_chapters_page_idx').on(t.bookId, t.startPage),
    check('manga_chapters_ordinal_chk', sql`${t.ordinal} >= 0`),
    check('manga_chapters_length_chk', sql`${t.pageCount} is null or ${t.pageCount} > 0`),
  ],
);

export type MangaChapterRow = typeof mangaChapters.$inferSelect;

export const mangaCachedPages = pgTable(
  'manga_cached_pages',
  {
    chapterId: integer('chapter_id')
      .notNull()
      .references(() => mangaChapters.id, { onDelete: 'cascade' }),
    pageIndex: integer('page_index').notNull(),
    contentType: varchar('content_type', { length: 32 }).notNull(),
    bytes: integer('bytes').notNull(),
    etag: varchar('etag', { length: 64 }).notNull(),
    accessedAt: timestamp('accessed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.chapterId, t.pageIndex] }), index('manga_cached_pages_access_idx').on(t.accessedAt)],
);
