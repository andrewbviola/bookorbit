import { describe, expect, it, vi } from 'vitest';

import { NotificationRepository } from './notification.repository';

function makeSelectChain(resolvedValue: unknown) {
  const chain: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const method of ['from', 'innerJoin', 'where', 'limit']) {
    chain[method] = vi.fn().mockReturnValue(chain);
  }
  (chain as unknown as { then: (resolve: (value: unknown) => unknown) => Promise<unknown> }).then = (resolve) =>
    Promise.resolve(resolvedValue).then(resolve);
  return chain;
}

describe('NotificationRepository.findUserIdsWithLibraryAccess', () => {
  it('returns only the active owner for a personal manga library', async () => {
    const db = {
      select: vi
        .fn()
        .mockReturnValueOnce(makeSelectChain([{ mangaOwnerId: 42 }]))
        .mockReturnValueOnce(makeSelectChain([{ userId: 42 }])),
      selectDistinct: vi.fn(),
    };
    const repo = new NotificationRepository(db as never);

    await expect(repo.findUserIdsWithLibraryAccess(9)).resolves.toEqual([42]);
    expect(db.selectDistinct).not.toHaveBeenCalled();
  });

  it('returns empty for a personal manga library whose owner is inactive', async () => {
    const db = {
      select: vi
        .fn()
        .mockReturnValueOnce(makeSelectChain([{ mangaOwnerId: 42 }]))
        .mockReturnValueOnce(makeSelectChain([])),
      selectDistinct: vi.fn(),
    };
    const repo = new NotificationRepository(db as never);

    await expect(repo.findUserIdsWithLibraryAccess(9)).resolves.toEqual([]);
    expect(db.selectDistinct).not.toHaveBeenCalled();
  });

  it('returns granted users and superusers for a shared library', async () => {
    const db = {
      select: vi
        .fn()
        .mockReturnValueOnce(makeSelectChain([{ mangaOwnerId: null }]))
        .mockReturnValueOnce(makeSelectChain([]))
        .mockReturnValueOnce(makeSelectChain([])),
      selectDistinct: vi.fn().mockReturnValue(makeSelectChain([{ userId: 1 }, { userId: 5 }])),
    };
    const repo = new NotificationRepository(db as never);

    await expect(repo.findUserIdsWithLibraryAccess(3)).resolves.toEqual([1, 5]);
    expect(db.selectDistinct).toHaveBeenCalledOnce();
  });
});
