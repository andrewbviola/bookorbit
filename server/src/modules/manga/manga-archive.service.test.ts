import type { MangaBook } from '@bookorbit/types';
import { mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FileLockService } from '../../common/services/file-lock.service';
import type { RequestUser } from '../../common/types/request-user';
import { MangaArchiveService } from './manga-archive.service';
import { MangaStorage } from './manga-storage';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'bookorbit-manga-archive-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeUser(id = 7): RequestUser {
  return {
    id,
    username: 'reader',
    name: 'Reader',
    email: null,
    active: true,
    isSuperuser: false,
    isDefaultPassword: false,
    tokenVersion: 1,
    settings: {},
    avatarUrl: null,
    provisioningMethod: 'local',
    permissions: [],
  };
}

function makeBook(): MangaBook {
  return {
    bookId: 42,
    fileId: 99,
    libraryId: 12,
    repositoryId: 1,
    repositoryName: 'Local',
    sourceId: 'src-1',
    sourceName: 'Source',
    mangaId: 100,
    chapterCount: 1,
    refreshedAt: '2026-01-01T00:00:00.000Z',
    available: true,
  };
}

describe('MangaArchiveService', () => {
  it('builds byte-identical CBZs across rebuilds and rebuilds when mtime or inode changes', async () => {
    const appDataPath = await makeTempDir();
    const storage = new MangaStorage({ appDataPath } as never);
    const user = makeUser();
    const book = makeBook();
    const archivePath = storage.archive(user.id, book.bookId);
    const savedRecords: Array<{ fileHash: string; sizeBytes: number; mtime: Date; ino: bigint }> = [];

    let storedInfo: { title: string | null; size: number | null; mtime: Date | null; ino: bigint; path: string } = {
      title: 'Pepper & Carrot',
      size: null,
      mtime: null,
      ino: 0n,
      path: archivePath,
    };

    const reader = {
      file: vi.fn().mockResolvedValue(book),
      withLength: vi
        .fn()
        .mockResolvedValue({ id: 1, bookId: 42, remoteId: 10, ordinal: 0, name: 'Ch 1', number: 1, scanlator: null, pageCount: 1, startPage: 0 }),
      chapterPage: vi.fn().mockResolvedValue({ data: Buffer.from('fake-jpeg-bytes'), contentType: 'image/jpeg' }),
    };
    const chapters = {
      batch: vi
        .fn()
        .mockResolvedValue([{ id: 1, bookId: 42, remoteId: 10, ordinal: 0, name: 'Ch 1', number: 1, scanlator: null, pageCount: 1, startPage: 0 }]),
    };
    const books = {
      archiveInfo: vi.fn().mockImplementation(() => Promise.resolve(storedInfo)),
      savedArchive: vi.fn().mockImplementation((_userId, _book, values) => {
        savedRecords.push(values);
        storedInfo = {
          title: 'Pepper & Carrot',
          size: values.sizeBytes,
          mtime: values.mtime,
          ino: values.ino,
          path: archivePath,
        };
        return Promise.resolve();
      }),
    };
    const auth = { findActingUser: vi.fn().mockResolvedValue(user) };
    const service = new MangaArchiveService(auth as never, reader as never, chapters as never, books as never, storage, new FileLockService());

    // First build writes the archive.
    await service.ensure(book.fileId, user);
    expect(savedRecords).toHaveLength(1);
    const firstBytes = await readFile(archivePath);

    // Matching size, mtime, and inode skips rebuilding.
    await service.ensure(book.fileId, user);
    expect(savedRecords).toHaveLength(1);

    // Changing mtime with the same size and inode triggers a rebuild.
    const shifted = new Date(storedInfo.mtime!.getTime() - 5000);
    await utimes(archivePath, shifted, shifted);
    await service.ensure(book.fileId, user);
    expect(savedRecords).toHaveLength(2);
    expect(savedRecords[1]!.fileHash).toBe(savedRecords[0]!.fileHash);
    expect((await readFile(archivePath)).equals(firstBytes)).toBe(true);

    // Replacing the file with same size and mtime but a new inode also triggers a rebuild.
    const beforeReplace = await stat(archivePath, { bigint: true });
    await rm(archivePath);
    await writeFile(archivePath, firstBytes);
    await utimes(archivePath, beforeReplace.atime, beforeReplace.mtime);
    const afterReplace = await stat(archivePath, { bigint: true });
    if (afterReplace.ino === beforeReplace.ino) {
      storedInfo = { ...storedInfo, ino: beforeReplace.ino + 1n };
    }
    await service.ensure(book.fileId, user);
    expect(savedRecords).toHaveLength(3);
    expect(savedRecords[2]!.fileHash).toBe(savedRecords[0]!.fileHash);
  });
});
