import { Permission, type MangaBook, type MangaChapterPage, type MangaRefreshResult, type MangaRepositoryAdmin } from '@bookorbit/types';
import { and, eq, inArray } from 'drizzle-orm';
import { stat } from 'node:fs/promises';
import * as unzipper from 'unzipper';
import { bookMetadata, books, bookTags, genres, libraries, libraryFolders, mangaRepositories, readingAttempts, tags, users } from '../src/db/schema';
import {
  authHeader,
  closeAuthorizationMatrixE2EContext,
  createAuthorizationMatrixE2EContext,
  createUserAndLogin,
  type AuthorizationMatrixE2EContext,
  type TestUserSession,
} from './e2e/authorization-matrix/authorization-matrix-harness';
import { AUTH, INDEX, MangaSourceFixture, PKG, SOURCE_ID } from './e2e/manga/source';

const adminPath = '/manga/admin/repositories';
const recent = '/dashboard/scrollers/recently-added';

describe('Private manga from Suwayomi (e2e)', { timeout: 90_000 }, () => {
  let ctx: AuthorizationMatrixE2EContext;
  let admin: TestUserSession, owner: TestUserSession, other: TestUserSession, restricted: TestUserSession, manager: TestUserSession;
  let repoId: number;
  const fake = new MangaSourceFixture();
  const accounts: TestUserSession[] = [];
  const call = (
    session: TestUserSession,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH',
    url: string,
    payload?: object,
    headers: Record<string, string> = {},
  ) =>
    ctx.app.inject({
      method,
      url: `/api/v1${url}`,
      headers: { ...authHeader(session.accessToken), ...headers },
      ...(payload ? { payload } : {}),
    });
  const get = (session: TestUserSession, url: string) => call(session, 'GET', url);
  const make = async (options: Parameters<typeof createUserAndLogin>[1]) => {
    const session = await createUserAndLogin(ctx, options);
    accounts.push(session);
    return session;
  };

  beforeAll(async () => {
    vi.stubEnv('BOOK_REQUEST_ENCRYPTION_KEY', 'ab'.repeat(32));
    await fake.start();
    ctx = await createAuthorizationMatrixE2EContext({ readsFiles: true });
    admin = await make({ isSuperuser: true });
    owner = await make({ permissions: [Permission.MangaAccess, Permission.LibraryDownload] });
    other = await make({ permissions: [Permission.MangaAccess] });
    restricted = await make({ permissions: [] });
    manager = await make({ permissions: [Permission.ManageAppSettings] });
  }, 90_000);

  afterAll(async () => {
    if (ctx) {
      if (repoId) await ctx.db.delete(mangaRepositories).where(eq(mangaRepositories.id, repoId));
      if (accounts.length)
        await ctx.db.delete(users).where(
          inArray(
            users.id,
            accounts.map((a) => a.userId),
          ),
        );
      await closeAuthorizationMatrixE2EContext(ctx);
    }
    await fake.stop();
    vi.unstubAllEnvs();
  }, 90_000);

  it('controls extension installation, keeps one private book and reads both chapter and standard CBZ requests', async () => {
    const connection = { name: 'Moon', baseUrl: fake.baseUrl, indexUrl: INDEX, authorization: AUTH, allowPrivateAddress: true };
    expect((await get(restricted, '/manga/repositories')).statusCode).toBe(403);
    expect((await call(owner, 'POST', adminPath, connection)).statusCode).toBe(403);
    expect((await call(manager, 'POST', adminPath, { ...connection, allowPrivateAddress: false })).statusCode).toBe(400);
    expect((await call(manager, 'POST', adminPath, { ...connection, indexUrl: 'https://127.0.0.1/private' })).statusCode).toBe(400);
    expect((await call(manager, 'POST', adminPath, { ...connection, unknown: true })).statusCode).toBe(400);
    expect(fake.requests).toBe(0);
    const create = await call(manager, 'POST', adminPath, connection);
    expect(create.statusCode, create.body).toBe(201);
    const repository = create.json<MangaRepositoryAdmin>();
    repoId = repository.id;
    const repoPath = `${adminPath}/${repoId}`;
    expect(repository).toMatchObject({ hasAuthorization: true, sources: [], enabled: true });
    expect(create.body).not.toContain(AUTH);
    const stored = await ctx.db.query.mangaRepositories.findFirst({ where: eq(mangaRepositories.id, repoId) });
    expect(stored?.authorizationEnc).toBeTruthy();
    expect(stored?.authorizationEnc).not.toContain(AUTH);
    expect((await call(manager, 'POST', adminPath, connection)).statusCode).toBe(409);
    expect((await get(manager, `${repoPath}/extensions?q=moon&limit=1`)).json()).toMatchObject({
      items: [{ pkgName: PKG, installed: false }],
      total: 1,
    });
    expect((await call(owner, 'POST', `${repoPath}/install`, { pkgName: PKG })).statusCode).toBe(403);
    expect((await call(manager, 'POST', `${repoPath}/install`, { pkgName: 'org.unrelated.extension' })).statusCode).toBe(404);
    const install = await call(manager, 'POST', `${repoPath}/install`, { pkgName: PKG });
    expect(install.statusCode, install.body).toBe(200);
    expect(install.json()).toMatchObject({ sources: [{ id: SOURCE_ID, name: 'Moon Comics', lang: 'en' }] });
    const sources = await get(owner, '/manga/repositories');
    expect(sources.body).not.toContain(AUTH);
    expect(sources.body).not.toContain(fake.baseUrl);
    expect(sources.body).not.toContain(INDEX);
    const titles = `/manga/repositories/${repoId}/sources/${SOURCE_ID}/titles`;
    expect((await get(owner, `${titles}?mode=search&q=moon&page=1`)).json()).toMatchObject({
      items: [{ id: 42, sourceId: SOURCE_ID, bookId: null }],
      hasNextPage: true,
    });
    expect((await get(owner, `${titles}/42/cover`)).headers['content-type']).toContain('image/png');
    expect((await get(owner, `${titles}/999/cover`)).statusCode).toBe(404);
    expect((await get(owner, `${titles}/42`)).json()).toMatchObject({ chapterCount: 3, bookId: null });
    fake.wrongSource = true;
    expect((await call(owner, 'POST', `${titles}/42/add`)).statusCode).toBe(404);
    fake.wrongSource = false;

    const add = () => call(owner, 'POST', `${titles}/42/add`);
    const [added, retried] = await Promise.all([add(), add()]);
    expect(added.statusCode, added.body).toBe(201);
    const book = added.json<MangaBook>();
    expect(book).toMatchObject({ chapterCount: 3, repositoryId: repoId, available: true });
    expect(retried.json()).toEqual(book);
    const { bookId, fileId, libraryId } = book;
    const bookPath = `/manga/books/${bookId}`;
    const pages = `/cbz/files/${fileId}/pages`;
    const file = `/books/files/${fileId}`;
    const detail = await get(owner, `/books/${bookId}`);
    expect(detail.statusCode, detail.body).toBe(200);
    expect(detail.json()).toMatchObject({ title: 'The Door & the Moon', files: [{ format: 'cbz', id: fileId }], manga: book, libraryReadOnly: true });
    const { addedAt, files } = detail.json();
    await expect(stat(files[0].absolutePath)).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await get(owner, titles)).json().items[0].bookId).toBe(bookId);
    expect((await get(other, titles)).json().items[0].bookId).toBeNull();
    expect((await get(owner, recent)).json()).toMatchObject({ total: 1, books: [{ id: bookId }] });
    expect((await get(owner, '/libraries')).json()).toMatchObject([{ id: libraryId, personalManga: true, accessLevel: 'viewer' }]);
    expect(fake.images).toEqual([]);
    expect(fake.listings).toEqual([]);
    for (const stranger of [other, admin]) {
      expect((await get(stranger, '/libraries')).json()).not.toContainEqual(expect.objectContaining({ id: libraryId }));
      expect((await get(stranger, recent)).json().books).not.toContainEqual(expect.objectContaining({ id: bookId }));
      for (const path of [`/books/${bookId}`, `${bookPath}/chapters`, pages, `${pages}/0`, `${file}/serve`, `${file}/progress`]) {
        const denied = await get(stranger, path);
        expect([403, 404], `${path} - ${denied.statusCode}`).toContain(denied.statusCode);
      }
      expect((await call(stranger, 'DELETE', bookPath)).statusCode).toBe(403);
    }
    expect((await call(admin, 'POST', `/libraries/${libraryId}/access`, { userId: other.userId, accessLevel: 'viewer' })).statusCode).toBe(403);
    expect((await call(admin, 'DELETE', `/libraries/${libraryId}`)).statusCode).toBe(403);

    const list = (await get(owner, `${bookPath}/chapters?limit=2&page=1`)).json<MangaChapterPage>();
    expect(list).toMatchObject({
      total: 3,
      items: [
        { name: 'Part 1', ordinal: 0, pageCount: null },
        { name: 'Part 2', ordinal: 1 },
      ],
    });
    expect((await get(owner, `${bookPath}/chapters?q=Team`)).json()).toMatchObject({ total: 1, items: [{ name: 'Part 2' }] });
    const [one, two] = list.items;
    const chapter = `${pages}?mode=chapter&chapterId=${two.id}`;
    const image = `${pages}/1?chapterId=${two.id}`;
    expect((await get(owner, chapter)).json()).toMatchObject({
      pageCount: 3,
      manga: { id: two.id, chapterCount: 3, previousChapterId: one.id, startPage: null },
    });
    expect(fake.listings).toEqual([302]);
    expect(fake.images).toEqual([]);
    const [first, duplicate] = await Promise.all([get(owner, image), get(owner, image)]);
    expect(first.statusCode, first.body.slice(0, 180)).toBe(200);
    expect(first.rawPayload.equals(duplicate.rawPayload)).toBe(true);
    expect(fake.images).toHaveLength(1);
    expect((await call(owner, 'GET', image, undefined, { 'if-none-match': String(first.headers.etag) })).statusCode).toBe(304);
    expect((await get(owner, `${pages}/3?chapterId=${two.id}`)).statusCode).toBe(404);
    const cfi = `manga:${two.id}:2`;
    expect((await call(owner, 'POST', `${file}/progress`, { cfi, pageNumber: 2, percentage: 55.55 })).statusCode).toBe(201);
    expect((await get(owner, `${pages}?mode=chapter`)).json()).toMatchObject({ manga: { id: two.id } });
    expect((await get(owner, pages)).json()).toEqual({ pageCount: 7 });
    expect(fake.images).toHaveLength(1);
    expect((await get(owner, `${file}/progress`)).json()).toMatchObject({ cfi, pageNumber: 4 });
    expect((await get(owner, `${pages}/3`)).rawPayload.equals(first.rawPayload)).toBe(true);
    expect(fake.images).toHaveLength(1);
    const download = await get(owner, `${file}/download`);
    expect(download.statusCode, download.body.slice(0, 250)).toBe(200);
    const zip = await unzipper.Open.buffer(download.rawPayload);
    expect(zip.files.filter((f) => f.path.endsWith('.png'))).toHaveLength(7);
    expect((await zip.files.find((f) => f.path === 'ComicInfo.xml')!.buffer()).toString()).toContain('The Door &amp; the Moon');
    const range = await call(owner, 'GET', `${file}/serve`, undefined, { range: 'bytes=0-3' });
    expect(range.statusCode).toBe(206);
    expect(range.rawPayload.equals(download.rawPayload.subarray(0, 4))).toBe(true);
    expect(fake.images).toHaveLength(7);

    fake.chapterCount++;
    const refreshed = await call(owner, 'POST', `${bookPath}/refresh`);
    expect(refreshed.json()).toMatchObject({ bookId, fileId, chapterCount: 4 });
    expect((await get(owner, `/books/${bookId}`)).json()).toMatchObject({ addedAt, manga: { fileId, chapterCount: 4 } });
    expect((await get(owner, recent)).json()).toMatchObject({ total: 1, books: [{ id: bookId }] });
    expect((await get(owner, `${file}/progress`)).json()).toMatchObject({ cfi, pageNumber: 4 });
    await expect(stat(files[0].absolutePath)).rejects.toMatchObject({ code: 'ENOENT' });
    const second = (await call(other, 'POST', `${titles}/42/add`)).json<MangaBook>();
    expect(second.bookId).not.toBe(bookId);
    expect(second.libraryId).not.toBe(libraryId);
    expect((await get(other, `/cbz/files/${second.fileId}/pages/0?chapterId=${two.id}`)).statusCode).toBe(404);
    expect((await call(manager, 'PATCH', repoPath, { enabled: false })).statusCode).toBe(200);
    fake.offline = true;
    const before = fake.requests;
    expect((await get(owner, image)).statusCode).toBe(200);
    expect((await get(other, `/cbz/files/${second.fileId}/pages?mode=chapter`)).statusCode).toBe(503);
    expect((await call(manager, 'DELETE', repoPath)).statusCode).toBe(204);
    expect((await get(owner, `/books/${bookId}`)).json()).toMatchObject({ manga: { available: false, repositoryId: null } });
    expect((await get(owner, image)).statusCode).toBe(200);
    expect(fake.requests).toBe(before);
    expect((await call(owner, 'DELETE', bookPath)).statusCode).toBe(204);
    expect((await get(owner, recent)).json()).toMatchObject({ total: 0, books: [] });
    expect((await get(other, recent)).json()).toMatchObject({ total: 1, books: [{ id: second.bookId }] });
    expect((await call(other, 'DELETE', `/manga/books/${second.bookId}`)).statusCode).toBe(204);
  });

  it('keeps shared tags editable, hides private-only metadata/paths, builds zip exports on demand, and preserves finished reads', async () => {
    fake.offline = false;
    fake.chapterCount = 3;
    const connection = { name: 'Moon Isolation', baseUrl: fake.baseUrl, indexUrl: INDEX, authorization: AUTH, allowPrivateAddress: true };
    const create = await call(manager, 'POST', adminPath, connection);
    expect(create.statusCode, create.body).toBe(201);
    const isolatedRepoId = create.json<MangaRepositoryAdmin>().id;
    let sharedLibraryId: number | null = null;
    try {
      const install = await call(manager, 'POST', `${adminPath}/${isolatedRepoId}/install`, { pkgName: PKG });
      expect(install.statusCode, install.body).toBe(200);

      const added = await call(owner, 'POST', `/manga/repositories/${isolatedRepoId}/sources/${SOURCE_ID}/titles/42/add`);
      expect(added.statusCode, added.body).toBe(201);
      const manga = added.json<MangaBook>();

      // ZIP export materializes a never-opened manga CBZ on demand.
      const exported = await call(owner, 'POST', '/books/export?scope=primary', { bookIds: [manga.bookId] });
      expect(exported.statusCode).toBe(201);
      const outerZip = await unzipper.Open.buffer(exported.rawPayload);
      expect(outerZip.files.some((entry) => entry.path.endsWith('.cbz'))).toBe(true);

      // Admin folder places and library metadata preferences must not expose or edit private manga libraries.
      const places = await get(admin, '/path/places');
      expect(places.statusCode, places.body).toBe(200);
      expect(places.json().libraries).not.toContainEqual(expect.objectContaining({ id: manga.libraryId }));
      expect(places.body).not.toContain(`My manga (@`);
      expect((await get(admin, `/metadata-preferences/libraries/${manga.libraryId}`)).statusCode).toBe(403);

      // Private-only genre cannot be probed via entity-manager or content-filters.
      const adventure = await ctx.db.query.genres.findFirst({ where: eq(genres.name, 'Adventure') });
      expect(adventure).toBeTruthy();
      expect((await get(admin, `/entity-manager/genre/info/${adventure!.id}`)).statusCode).toBe(404);
      const badFilter = await call(admin, 'PUT', `/users/${other.userId}/content-filters`, { excludeGenreIds: [adventure!.id] });
      expect(badFilter.statusCode, badFilter.body).toBe(400);

      // A shared tag also used by private manga stays renameable and deletable for shared books without unlinking private manga.
      const [sharedLib] = await ctx.db
        .insert(libraries)
        .values({ name: `Shared Manga Test ${Date.now()}` })
        .returning({ id: libraries.id });
      sharedLibraryId = sharedLib.id;
      const [sharedFolder] = await ctx.db
        .insert(libraryFolders)
        .values({ libraryId: sharedLibraryId, path: `/tmp/shared-manga-test-${sharedLibraryId}` })
        .returning({ id: libraryFolders.id });
      const [sharedBook] = await ctx.db
        .insert(books)
        .values({ libraryId: sharedLibraryId, libraryFolderId: sharedFolder.id, folderPath: `/tmp/shared-manga-test-${sharedLibraryId}/book-1` })
        .returning({ id: books.id });
      await ctx.db.insert(bookMetadata).values({ bookId: sharedBook.id, title: 'Shared Novel' });
      const mangaTag = await ctx.db.query.tags.findFirst({ where: eq(tags.name, 'Manga') });
      expect(mangaTag).toBeTruthy();
      await ctx.db.insert(bookTags).values({ bookId: sharedBook.id, tagId: mangaTag!.id });

      const renamed = await call(admin, 'POST', '/entity-manager/tag/rename', {
        entityId: mangaTag!.id,
        newName: `Graphic Manga ${Date.now()}`,
      });
      expect(renamed.statusCode, renamed.body).toBe(201);
      const deleted = await call(admin, 'POST', '/entity-manager/tag/delete', { entityId: mangaTag!.id, mode: 'hard' });
      expect(deleted.statusCode, deleted.body).toBe(201);
      const sharedLink = await ctx.db
        .select()
        .from(bookTags)
        .where(and(eq(bookTags.bookId, sharedBook.id), eq(bookTags.tagId, mangaTag!.id)));
      const privateLink = await ctx.db
        .select()
        .from(bookTags)
        .where(and(eq(bookTags.bookId, manga.bookId), eq(bookTags.tagId, mangaTag!.id)));
      expect(sharedLink).toHaveLength(0);
      expect(privateLink).toHaveLength(1);

      // Finished reading history survives removing the manga.
      const markedRead = await call(owner, 'PATCH', `/books/${manga.bookId}/status`, { status: 'read' });
      expect(markedRead.statusCode, markedRead.body).toBe(200);
      expect((await call(owner, 'DELETE', `/manga/books/${manga.bookId}`)).statusCode).toBe(204);
      const finishedAttempts = await ctx.db
        .select({
          id: readingAttempts.id,
          bookId: readingAttempts.bookId,
          outcome: readingAttempts.outcome,
          bookTitleSnapshot: readingAttempts.bookTitleSnapshot,
        })
        .from(readingAttempts)
        .where(and(eq(readingAttempts.userId, owner.userId), eq(readingAttempts.outcome, 'completed')));
      expect(finishedAttempts).toContainEqual(
        expect.objectContaining({ bookId: null, outcome: 'completed', bookTitleSnapshot: 'The Door & the Moon' }),
      );
    } finally {
      if (sharedLibraryId !== null) await ctx.db.delete(libraries).where(eq(libraries.id, sharedLibraryId));
      await ctx.db.delete(mangaRepositories).where(eq(mangaRepositories.id, isolatedRepoId));
    }
  });

  it('splits a manga into volume CBZs in a private Series, keeps one Recently Added card, and refreshes incrementally', async () => {
    fake.offline = false;
    fake.chapterCount = 5;
    fake.images = [];
    fake.listings = [];
    const connection = { name: 'Moon Volumes', baseUrl: fake.baseUrl, indexUrl: INDEX, authorization: AUTH, allowPrivateAddress: true };
    const create = await call(manager, 'POST', adminPath, connection);
    expect(create.statusCode, create.body).toBe(201);
    const volRepoId = create.json<MangaRepositoryAdmin>().id;
    try {
      const install = await call(manager, 'POST', `${adminPath}/${volRepoId}/install`, { pkgName: PKG });
      expect(install.statusCode, install.body).toBe(200);

      const added = await call(owner, 'POST', `/manga/repositories/${volRepoId}/sources/${SOURCE_ID}/titles/42/add`, {
        splitMode: 'volumes',
        chaptersPerVolume: 2,
      });
      expect(added.statusCode, added.body).toBe(201);
      const vol1 = added.json<MangaBook>();
      expect(vol1).toMatchObject({
        splitMode: 'volumes',
        chaptersPerVolume: 2,
        volumeIndex: 1,
        volumeCount: 3,
        volumeLabel: 'Vol. 1',
        chapterCount: 2,
      });
      expect(vol1.seriesId).toBeGreaterThan(0);

      // Recently Added must show only ONE card (Vol. 1), not all 3 volumes.
      const recentInitial = (await get(owner, recent)).json();
      expect(recentInitial).toMatchObject({ total: 1, books: [{ id: vol1.bookId }] });

      // Owner sees all 3 volumes in the Series; other users and admins cannot see or probe the private Series.
      const ownerSeries = await get(owner, `/series/${vol1.seriesId}/books`);
      expect(ownerSeries.statusCode, ownerSeries.body).toBe(200);
      expect(ownerSeries.json().items).toHaveLength(3);
      expect((await get(admin, `/series/${vol1.seriesId}/books`)).statusCode).toBe(404);
      expect((await get(other, `/series/${vol1.seriesId}/books`)).statusCode).toBe(404);
      expect((await get(admin, `/entity-manager/series/info/${vol1.seriesId}`)).statusCode).toBe(404);
      expect((await call(admin, 'PUT', `/series/${vol1.seriesId}/sort-name`, { sortName: 'Probe' })).statusCode).toBe(404);

      // Downloading Vol. 1 only fetches Vol. 1's 2 chapters (2 + 3 = 5 pages), not all 5 chapters.
      const vol1Detail = (await get(owner, `/books/${vol1.bookId}`)).json();
      const vol1ArchivePath = vol1Detail.files[0].absolutePath as string;
      const download = await get(owner, `/books/files/${vol1.fileId}/download`);
      expect(download.statusCode).toBe(200);
      const zip = await unzipper.Open.buffer(download.rawPayload);
      expect(zip.files.filter((f) => f.path.endsWith('.png'))).toHaveLength(5);
      expect(fake.images).toHaveLength(5);
      const vol1StatBefore = await stat(vol1ArchivePath, { bigint: true });

      // Adding 2 new chapters fills Vol. 3 (1 -> 2) and creates Vol. 4 (1), without invalidating Vol. 1's CBZ.
      fake.chapterCount = 7;
      const refreshed = await call(owner, 'POST', `/manga/books/${vol1.bookId}/refresh`);
      expect(refreshed.statusCode, refreshed.body).toBe(200);
      expect(refreshed.json<MangaRefreshResult>()).toMatchObject({
        bookId: vol1.bookId,
        volumeCount: 4,
        addedChapters: 2,
        addedVolumes: 1,
      });
      const vol1StatAfter = await stat(vol1ArchivePath, { bigint: true });
      expect(vol1StatAfter.ino).toBe(vol1StatBefore.ino);
      expect(vol1StatAfter.size).toBe(vol1StatBefore.size);

      // Series now has 4 volumes, and Recently Added still shows only 1 representative card (Vol. 4).
      const ownerSeriesAfter = (await get(owner, `/series/${vol1.seriesId}/books`)).json();
      expect(ownerSeriesAfter.items).toHaveLength(4);
      const recentAfterRefresh = (await get(owner, recent)).json();
      expect(recentAfterRefresh.books).toHaveLength(1);
      expect(recentAfterRefresh.total).toBe(1);
      expect(recentAfterRefresh.books[0].id).not.toBe(vol1.bookId);

      // Removing with scope=series deletes every volume cleanly.
      expect((await call(owner, 'DELETE', `/manga/books/${vol1.bookId}?scope=series`)).statusCode).toBe(204);
      expect((await get(owner, recent)).json()).toMatchObject({ total: 0, books: [] });
      expect((await get(owner, `/series/${vol1.seriesId}/books`)).statusCode).toBe(404);
    } finally {
      await ctx.db.delete(mangaRepositories).where(eq(mangaRepositories.id, volRepoId));
    }
  });
});
