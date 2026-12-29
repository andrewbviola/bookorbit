import type { AddMangaTitleOptions, MangaBook, MangaSource, MangaSplitMode } from '@bookorbit/types';
import { ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { randomUUID } from 'node:crypto';
import { relative } from 'node:path';
import type { RequestUser } from '../../common/types/request-user';
import { normalizeMetadataText, normalizeMetadataTextKey } from '../../common/utils/metadata-text-normalize.utils';
import { DB } from '../../db';
import { deleteBooksWithHashInvalidation, recordBookFileHashHistory } from '../../db/book-file-hash-history';
import { refreshSeriesSortNames, refreshSortTitlesForBooks } from '../../db/book-sort-title';
import * as schema from '../../db/schema';
import {
  bookFiles,
  bookMetadata,
  books,
  bookSeries,
  bookSeriesMemberships,
  libraries,
  libraryFolders,
  mangaChapters,
  mangaRepositories,
  mangaSeries,
  users,
} from '../../db/schema';
import { MetadataService } from '../metadata/metadata.service';
import type { MangaSourceParamsDto, MangaTitleParamsDto } from './dto/manga.dto';
import { canAccessAdminMangaRepositories } from './manga-access';
import { resolveEffectiveSourceSettings } from './manga-extension-settings';
import { MangaStorage } from './manga-storage';
import { groupChaptersIntoVolumes, normalizeChaptersPerVolume, planVolumeAdditions } from './manga-volumes';
import type { SuwayomiChapter, SuwayomiDetails } from './suwayomi.client';

type Db = NodePgDatabase<typeof schema>;
type Transaction = Parameters<Parameters<Db['transaction']>[0]>[0];
type MangaAddData = SuwayomiDetails & { repositoryName: string; source: MangaSource };

export interface MangaLookupEntry {
  bookId: number;
  seriesId: number | null;
}

export interface MangaAddResult {
  bookId: number;
  createdBookIds: number[];
}

export interface MangaRefreshRepositoryResult {
  addedChapters: number;
  addedVolumes: number;
  invalidatedBookIds: number[];
  createdBookIds: number[];
}

@Injectable()
export class MangaLibraryRepository {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly storage: MangaStorage,
    private readonly metadata: MetadataService,
  ) {}

  async lookup(userId: number, { repositoryId, sourceId }: MangaSourceParamsDto, mangaIds: number[]): Promise<Map<number, MangaLookupEntry>> {
    if (!mangaIds.length) return new Map();
    const rows = await this.db
      .select({ mangaId: mangaSeries.mangaId, bookId: mangaSeries.bookId, seriesId: mangaSeries.bookSeriesId })
      .from(mangaSeries)
      .where(
        and(
          eq(mangaSeries.userId, userId),
          eq(mangaSeries.repositoryId, repositoryId),
          eq(mangaSeries.sourceId, sourceId),
          inArray(mangaSeries.mangaId, mangaIds),
        ),
      )
      .orderBy(asc(mangaSeries.volumeIndex), asc(mangaSeries.bookId));
    const map = new Map<number, MangaLookupEntry>();
    for (const row of rows) {
      if (!map.has(row.mangaId)) map.set(row.mangaId, { bookId: row.bookId, seriesId: row.seriesId });
    }
    return map;
  }

  async owned(userId: number, filter: { bookId: number } | { fileId: number }): Promise<MangaBook> {
    const where = 'bookId' in filter ? eq(mangaSeries.bookId, filter.bookId) : eq(mangaSeries.fileId, filter.fileId);
    const [row] = await this.db
      .select({
        bookId: mangaSeries.bookId,
        fileId: mangaSeries.fileId,
        libraryId: books.libraryId,
        repositoryId: mangaSeries.repositoryId,
        repositoryName: sql<string>`coalesce(${mangaRepositories.name},${mangaSeries.repositoryName})`,
        sourceId: mangaSeries.sourceId,
        sourceName: mangaSeries.sourceName,
        mangaId: mangaSeries.mangaId,
        chapterCount: mangaSeries.chapterCount,
        splitMode: mangaSeries.splitMode,
        chaptersPerVolume: mangaSeries.chaptersPerVolume,
        volumeIndex: mangaSeries.volumeIndex,
        volumeCount: sql<number>`(
          select count(*)::int from ${mangaSeries} sibling
          where sibling.user_id = ${mangaSeries.userId}
            and sibling.repository_id is not distinct from ${mangaSeries.repositoryId}
            and sibling.source_id = ${mangaSeries.sourceId}
            and sibling.manga_id = ${mangaSeries.mangaId}
        )`,
        volumeLabel: mangaSeries.volumeLabel,
        seriesId: mangaSeries.bookSeriesId,
        refreshedAt: mangaSeries.refreshedAt,
        available: sql<boolean>`coalesce(${mangaRepositories.enabled} and ${mangaRepositories.sources} @> jsonb_build_array(jsonb_build_object('id',${mangaSeries.sourceId})), false)`,
      })
      .from(mangaSeries)
      .innerJoin(books, eq(books.id, mangaSeries.bookId))
      .leftJoin(mangaRepositories, eq(mangaRepositories.id, mangaSeries.repositoryId))
      .where(and(eq(mangaSeries.userId, userId), where))
      .limit(1);
    if (!row) throw new ForbiddenException('This manga is not in your library');
    return { ...row, refreshedAt: row.refreshedAt.toISOString() };
  }

  async add(user: RequestUser, params: MangaTitleParamsDto, data: MangaAddData, options: AddMangaTitleOptions = {}): Promise<MangaAddResult> {
    const splitMode: MangaSplitMode = options.splitMode === 'volumes' ? 'volumes' : 'single';
    const chaptersPerVolume = splitMode === 'volumes' ? normalizeChaptersPerVolume(options.chaptersPerVolume) : null;
    const { title, chapters } = data;
    return this.db.transaction(async (tx) => {
      // Serialize first-use library creation and retries from two clients of the same account.
      const [account] = await tx.select({ id: users.id }).from(users).where(eq(users.id, user.id)).for('update');
      if (!account) throw new ForbiddenException();
      const [existing] = await tx
        .select({ bookId: mangaSeries.bookId })
        .from(mangaSeries)
        .where(
          and(
            eq(mangaSeries.userId, user.id),
            eq(mangaSeries.repositoryId, params.repositoryId),
            eq(mangaSeries.sourceId, params.sourceId),
            eq(mangaSeries.mangaId, params.mangaId),
          ),
        )
        .orderBy(asc(mangaSeries.volumeIndex), asc(mangaSeries.bookId))
        .limit(1);
      if (existing) return { bookId: existing.bookId, createdBookIds: [] };
      const [active] = await tx
        .select({
          id: mangaRepositories.id,
          adminOnly: mangaRepositories.adminOnly,
          libraryName: mangaRepositories.libraryName,
          hideFromRecents: mangaRepositories.hideFromRecents,
          extensionSettings: mangaRepositories.extensionSettings,
          sources: mangaRepositories.sources,
        })
        .from(mangaRepositories)
        .where(and(eq(mangaRepositories.id, params.repositoryId), eq(mangaRepositories.enabled, true)))
        .for('share');
      const matchedSource = active?.sources.find((s) => s.id === params.sourceId);
      const effective = active ? resolveEffectiveSourceSettings(active, matchedSource) : null;
      if (!active || !matchedSource || !effective || (effective.adminOnly && !canAccessAdminMangaRepositories(user))) {
        throw new ConflictException('The repository has been disconnected');
      }
      const folder = await this.libraryFolder(tx, user, effective.libraryName, effective.hideFromRecents);

      if (splitMode === 'volumes') {
        const series = await this.ensureBookSeries(tx, title.title);
        const plans = groupChaptersIntoVolumes(title.title, chapters, chaptersPerVolume!);
        const batchAddedAt = new Date();
        const createdBookIds: number[] = [];
        for (const plan of plans) {
          const bookId = await this.createVolumeBook(tx, user, folder, params, data, {
            splitMode: 'volumes',
            chaptersPerVolume,
            volumeIndex: plan.volumeIndex,
            volumeLabel: plan.volumeLabel,
            bookTitle: plan.bookTitle,
            chapters: plan.chapters,
            series: { id: series.id, name: series.name, index: plan.seriesIndex },
            addedAt: batchAddedAt,
          });
          createdBookIds.push(bookId);
        }
        await refreshSortTitlesForBooks(tx, createdBookIds);
        await refreshSeriesSortNames(tx, [series.id]);
        return { bookId: createdBookIds[0], createdBookIds };
      }

      const bookId = await this.createVolumeBook(tx, user, folder, params, data, {
        splitMode: 'single',
        chaptersPerVolume: null,
        volumeIndex: 1,
        volumeLabel: null,
        bookTitle: title.title,
        chapters,
        series: null,
      });
      await refreshSortTitlesForBooks(tx, [bookId]);
      return { bookId, createdBookIds: [bookId] };
    });
  }

  private async createVolumeBook(
    tx: Transaction,
    user: RequestUser,
    folder: { id: number; libraryId: number; path: string },
    params: MangaTitleParamsDto,
    data: MangaAddData,
    spec: {
      splitMode: MangaSplitMode;
      chaptersPerVolume: number | null;
      volumeIndex: number;
      volumeLabel: string | null;
      bookTitle: string;
      chapters: SuwayomiChapter[];
      series: { id: number; name: string; index: string } | null;
      addedAt?: Date;
    },
  ): Promise<number> {
    const { title, source, repositoryName } = data;
    const [book] = await tx
      .insert(books)
      .values({
        libraryId: folder.libraryId,
        libraryFolderId: folder.id,
        folderPath: randomUUID(),
        ...(spec.addedAt ? { addedAt: spec.addedAt } : {}),
      })
      .returning({ id: books.id });
    const bookId = book.id;
    const absolutePath = this.storage.archive(user.id, bookId);
    const [file] = await tx
      .insert(bookFiles)
      .values({
        bookId,
        libraryFolderId: folder.id,
        absolutePath,
        relPath: relative(folder.path, absolutePath),
        format: 'cbz',
        role: 'content',
        ino: 0n,
        isFixedLayout: true,
      })
      .returning({ id: bookFiles.id });
    await tx
      .update(books)
      .set({ folderPath: this.storage.book(user.id, bookId), primaryFileId: file.id })
      .where(eq(books.id, bookId));
    await tx.insert(mangaSeries).values({
      bookId,
      fileId: file.id,
      userId: user.id,
      repositoryId: params.repositoryId,
      repositoryName,
      sourceId: source.id,
      sourceName: source.name,
      mangaId: title.id,
      splitMode: spec.splitMode,
      chaptersPerVolume: spec.chaptersPerVolume,
      volumeIndex: spec.volumeIndex,
      volumeLabel: spec.volumeLabel,
      bookSeriesId: spec.series?.id ?? null,
      chapterCount: spec.chapters.length,
    });
    const pageCount = await this.insertChapters(tx, bookId, spec.chapters, 0, 0);
    await tx.insert(bookMetadata).values({
      bookId,
      title: spec.bookTitle.slice(0, 1000),
      description: title.description,
      language: source.lang === 'all' ? null : source.lang,
      pageCount,
      ...(spec.series
        ? {
            seriesId: spec.series.id,
            seriesName: spec.series.name,
            seriesIndex: spec.series.index,
            seriesUnit: 'volume' as const,
          }
        : {}),
    });
    if (spec.series) {
      await tx.insert(bookSeriesMemberships).values({
        bookId,
        seriesId: spec.series.id,
        seriesIndex: spec.series.index,
        seriesUnit: 'volume',
        displayOrder: 0,
      });
    }
    const authors = [title.author, title.artist]
      .filter((name): name is string => !!name)
      .map((name) => ({ name: name.slice(0, 500), sortName: null }));
    const options = { executor: tx, emitEvent: false };
    await this.metadata.replaceAuthors(bookId, authors, options);
    await this.metadata.replaceGenres(bookId, title.genres, options);
    await this.metadata.replaceTags(bookId, ['Manga'], options);
    return bookId;
  }

  private async ensureBookSeries(tx: Transaction, name: string): Promise<{ id: number; name: string }> {
    const displayName = (normalizeMetadataText(name) ?? name).slice(0, 500);
    const normalizedName = normalizeMetadataTextKey(displayName) ?? displayName.toLowerCase();
    const [existing] = await tx
      .select({ id: bookSeries.id, name: bookSeries.name })
      .from(bookSeries)
      .where(and(eq(bookSeries.normalizedName, normalizedName), eq(bookSeries.kind, 'books')))
      .limit(1);
    if (existing) return existing;
    const [inserted] = await tx
      .insert(bookSeries)
      .values({ name: displayName, normalizedName, kind: 'books' })
      .onConflictDoNothing({ target: [bookSeries.normalizedName, bookSeries.kind] })
      .returning({ id: bookSeries.id, name: bookSeries.name });
    if (inserted) return inserted;
    const [raced] = await tx
      .select({ id: bookSeries.id, name: bookSeries.name })
      .from(bookSeries)
      .where(and(eq(bookSeries.normalizedName, normalizedName), eq(bookSeries.kind, 'books')))
      .limit(1);
    if (!raced) throw new ConflictException('Could not resolve manga series');
    return raced;
  }

  private async libraryFolder(tx: Transaction, user: RequestUser, customLibraryName?: string | null, hideFromRecents = false) {
    const trimmedName = customLibraryName?.trim() || null;
    const bucketKey = trimmedName ? trimmedName.toLowerCase() : '';
    const effectiveHideFromRecents = bucketKey ? hideFromRecents : false;
    const [folder] = await tx
      .select({
        id: libraryFolders.id,
        libraryId: libraryFolders.libraryId,
        path: libraryFolders.path,
        hideFromRecents: libraries.hideFromRecents,
      })
      .from(libraryFolders)
      .innerJoin(libraries, eq(libraries.id, libraryFolders.libraryId))
      .where(and(eq(libraries.mangaOwnerId, user.id), eq(libraries.mangaBucketKey, bucketKey)))
      .limit(1);
    if (folder) {
      if (bucketKey && folder.hideFromRecents !== effectiveHideFromRecents) {
        await tx.update(libraries).set({ hideFromRecents: effectiveHideFromRecents }).where(eq(libraries.id, folder.libraryId));
      }
      return { id: folder.id, libraryId: folder.libraryId, path: folder.path };
    }
    const name = trimmedName ? `${trimmedName.slice(0, 100)} (@${user.username.slice(0, 120)})` : `My manga (@${user.username.slice(0, 200)})`;
    for (const label of [name, `${name} ${randomUUID().slice(0, 8)}`]) {
      const [library] = await tx
        .insert(libraries)
        .values({
          name: label,
          icon: 'BookOpen',
          mangaOwnerId: user.id,
          mangaBucketKey: bucketKey,
          hideFromRecents: effectiveHideFromRecents,
          readOnly: true,
          watch: false,
          scanMode: 'manual',
          allowedFormats: ['cbz'],
          formatPriority: ['cbz'],
          bookMetadataFetchConfig: { enabled: false, triggerOnImport: false },
        })
        .onConflictDoNothing()
        .returning({ id: libraries.id });
      if (library) {
        const [created] = await tx
          .insert(libraryFolders)
          .values({ libraryId: library.id, path: this.storage.bucketLibrary(user.id, bucketKey) })
          .returning();
        return created;
      }
    }
    throw new ConflictException('Could not create your manga library');
  }

  private async insertChapters(tx: Transaction, bookId: number, chapters: SuwayomiChapter[], ordinal: number, startPage: number | null) {
    for (let offset = 0; offset < chapters.length; offset += 250) {
      const chunk = chapters.slice(offset, offset + 250).map((chapter) => {
        const pageCount = chapter.pageCount > 0 && chapter.pageCount <= 5000 ? chapter.pageCount : null;
        const row: typeof mangaChapters.$inferInsert = {
          bookId,
          remoteId: chapter.id,
          ordinal: ordinal++,
          name: chapter.name,
          number: chapter.number,
          scanlator: chapter.scanlator,
          pageCount,
          startPage,
        };
        startPage = startPage !== null && pageCount !== null ? startPage + pageCount : null;
        return row;
      });
      await tx.insert(mangaChapters).values(chunk);
    }
    return startPage;
  }

  private siblingScope(userId: number, book: Pick<MangaBook, 'repositoryId' | 'sourceId' | 'mangaId'>): SQL {
    return and(
      eq(mangaSeries.userId, userId),
      sql`${mangaSeries.repositoryId} is not distinct from ${book.repositoryId}`,
      eq(mangaSeries.sourceId, book.sourceId),
      eq(mangaSeries.mangaId, book.mangaId),
    )!;
  }

  async refresh(user: RequestUser, book: MangaBook, data: MangaAddData): Promise<MangaRefreshRepositoryResult> {
    const { chapters, title } = data;
    return this.db.transaction(async (tx) => {
      if (book.splitMode !== 'volumes') {
        const where = and(eq(mangaSeries.userId, user.id), eq(mangaSeries.bookId, book.bookId))!;
        const [current] = await tx.select({ chapterCount: mangaSeries.chapterCount }).from(mangaSeries).where(where).for('update');
        if (!current) throw new ForbiddenException();
        const seen = await this.seenRemoteIds(tx, [book.bookId], chapters);
        const additions = chapters.filter((chapter) => !seen.has(chapter.id));
        if (additions.length) {
          await this.appendChaptersToVolume(tx, book.bookId, book.fileId, current.chapterCount, additions);
        }
        await tx
          .update(mangaSeries)
          .set({ chapterCount: current.chapterCount + additions.length, refreshedAt: new Date() })
          .where(where);
        return {
          addedChapters: additions.length,
          addedVolumes: 0,
          invalidatedBookIds: additions.length ? [book.bookId] : [],
          createdBookIds: [],
        };
      }

      const scope = this.siblingScope(user.id, book);
      const siblings = await tx
        .select({
          bookId: mangaSeries.bookId,
          fileId: mangaSeries.fileId,
          volumeIndex: mangaSeries.volumeIndex,
          volumeLabel: mangaSeries.volumeLabel,
          chapterCount: mangaSeries.chapterCount,
          chaptersPerVolume: mangaSeries.chaptersPerVolume,
          bookSeriesId: mangaSeries.bookSeriesId,
          seriesIndex: bookMetadata.seriesIndex,
        })
        .from(mangaSeries)
        .leftJoin(bookMetadata, eq(bookMetadata.bookId, mangaSeries.bookId))
        .where(scope)
        .orderBy(asc(mangaSeries.volumeIndex), asc(mangaSeries.bookId))
        .for('update', { of: mangaSeries });
      if (!siblings.length) throw new ForbiddenException();

      const seen = await this.seenRemoteIds(
        tx,
        siblings.map((row) => row.bookId),
        chapters,
      );
      const additions = chapters.filter((chapter) => !seen.has(chapter.id));
      const now = new Date();
      const invalidatedBookIds: number[] = [];
      const createdBookIds: number[] = [];

      if (additions.length) {
        const chunkSize = normalizeChaptersPerVolume(siblings[0].chaptersPerVolume ?? book.chaptersPerVolume);
        const plan = planVolumeAdditions(siblings, additions, title.title, chunkSize);
        const siblingById = new Map(siblings.map((row) => [row.bookId, row]));

        for (const [targetBookId, toAppend] of plan.appendTo) {
          const target = siblingById.get(targetBookId);
          if (!target || !toAppend.length) continue;
          await this.appendChaptersToVolume(tx, target.bookId, target.fileId, target.chapterCount, toAppend);
          await tx
            .update(mangaSeries)
            .set({ chapterCount: target.chapterCount + toAppend.length, refreshedAt: now })
            .where(eq(mangaSeries.bookId, target.bookId));
          invalidatedBookIds.push(target.bookId);
        }

        if (plan.newVolumes.length) {
          const folder = await this.libraryFolder(tx, user);
          const existingSeriesId = siblings.find((row) => row.bookSeriesId !== null)?.bookSeriesId ?? null;
          const series = existingSeriesId
            ? ((
                await tx.select({ id: bookSeries.id, name: bookSeries.name }).from(bookSeries).where(eq(bookSeries.id, existingSeriesId)).limit(1)
              )[0] ?? (await this.ensureBookSeries(tx, title.title)))
            : await this.ensureBookSeries(tx, title.title);
          const params: MangaTitleParamsDto = {
            repositoryId: book.repositoryId!,
            sourceId: book.sourceId,
            mangaId: book.mangaId,
          };
          for (const volume of plan.newVolumes) {
            const newBookId = await this.createVolumeBook(tx, user, folder, params, data, {
              splitMode: 'volumes',
              chaptersPerVolume: chunkSize,
              volumeIndex: volume.volumeIndex,
              volumeLabel: volume.volumeLabel,
              bookTitle: volume.bookTitle,
              chapters: volume.chapters,
              series: { id: series.id, name: series.name, index: volume.seriesIndex },
              addedAt: now,
            });
            createdBookIds.push(newBookId);
          }
          await refreshSortTitlesForBooks(tx, createdBookIds);
          await refreshSeriesSortNames(tx, [series.id]);
        }
      }

      await tx.update(mangaSeries).set({ refreshedAt: now }).where(scope);
      return {
        addedChapters: additions.length,
        addedVolumes: createdBookIds.length,
        invalidatedBookIds,
        createdBookIds,
      };
    });
  }

  private async seenRemoteIds(tx: Transaction, bookIds: number[], chapters: SuwayomiChapter[]): Promise<Set<number>> {
    const seen = new Set<number>();
    if (!bookIds.length || !chapters.length) return seen;
    for (let offset = 0; offset < chapters.length; offset += 500) {
      const ids = chapters.slice(offset, offset + 500).map((chapter) => chapter.id);
      const rows = await tx
        .select({ id: mangaChapters.remoteId })
        .from(mangaChapters)
        .where(and(inArray(mangaChapters.bookId, bookIds), inArray(mangaChapters.remoteId, ids)));
      for (const row of rows) seen.add(row.id);
    }
    return seen;
  }

  private async appendChaptersToVolume(tx: Transaction, bookId: number, fileId: number, existingChapterCount: number, additions: SuwayomiChapter[]) {
    const [last] = await tx
      .select()
      .from(mangaChapters)
      .where(and(eq(mangaChapters.bookId, bookId), eq(mangaChapters.ordinal, existingChapterCount - 1)));
    const nextPage = last?.startPage != null && last.pageCount ? last.startPage + last.pageCount : null;
    const pageCount = await this.insertChapters(tx, bookId, additions, existingChapterCount, nextPage);
    await tx.update(bookMetadata).set({ pageCount }).where(eq(bookMetadata.bookId, bookId));
    const file = await tx.query.bookFiles.findFirst({ columns: { fileHash: true }, where: eq(bookFiles.id, fileId) });
    if (file?.fileHash) await recordBookFileHashHistory(tx, fileId, file.fileHash, 'rescan');
    await tx.update(bookFiles).set({ fileHash: null, ino: 0n, sizeBytes: null, mtime: null }).where(eq(bookFiles.id, fileId));
  }

  async remove(userId: number, book: MangaBook, scope: 'book' | 'series' = 'book'): Promise<number[]> {
    return this.db.transaction(async (tx) => {
      const targetIds =
        scope === 'series'
          ? (await tx.select({ bookId: mangaSeries.bookId }).from(mangaSeries).where(this.siblingScope(userId, book))).map((r) => r.bookId)
          : [book.bookId];
      if (!targetIds.length) return [];
      const owned: SQL = sql`exists (select 1 from ${mangaSeries} where ${mangaSeries.bookId} = ${books.id} and ${mangaSeries.userId} = ${userId})`;
      await deleteBooksWithHashInvalidation(tx, and(inArray(books.id, targetIds), eq(books.libraryId, book.libraryId), owned)!, {
        keepFinishedReads: true,
      });
      return targetIds;
    });
  }

  async archiveInfo(userId: number, fileId: number) {
    const [row] = await this.db
      .select({
        title: bookMetadata.title,
        size: bookFiles.sizeBytes,
        mtime: bookFiles.mtime,
        ino: bookFiles.ino,
        path: bookFiles.absolutePath,
      })
      .from(mangaSeries)
      .innerJoin(bookFiles, eq(bookFiles.id, mangaSeries.fileId))
      .innerJoin(bookMetadata, eq(bookMetadata.bookId, mangaSeries.bookId))
      .where(and(eq(mangaSeries.fileId, fileId), eq(mangaSeries.userId, userId)));
    if (!row) throw new ForbiddenException();
    return row;
  }

  async savedArchive(userId: number, book: MangaBook, values: Pick<typeof bookFiles.$inferInsert, 'fileHash' | 'sizeBytes' | 'mtime' | 'ino'>) {
    const owned = this.db
      .select({ id: mangaSeries.fileId })
      .from(mangaSeries)
      .where(and(eq(mangaSeries.userId, userId), eq(mangaSeries.bookId, book.bookId), eq(mangaSeries.chapterCount, book.chapterCount)));
    const result = await this.db
      .update(bookFiles)
      // Building the bytes does not change the series revision in existing download descriptors.
      .set({ ...values, updatedAt: sql`${bookFiles.updatedAt}` })
      .where(and(eq(bookFiles.id, book.fileId), inArray(bookFiles.id, owned)));
    if (!result.rowCount) throw new ConflictException('The manga changed during download');
  }
}
