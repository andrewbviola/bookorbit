import { describe, expect, it, vi } from 'vitest';

import { PathRepository } from './path.repository';

function makeSelectChain(resolvedValue: unknown) {
  const chain: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const method of ['from', 'innerJoin', 'where', 'orderBy']) {
    chain[method] = vi.fn().mockReturnValue(chain);
  }
  (chain as unknown as { then: (resolve: (value: unknown) => unknown) => Promise<unknown> }).then = (resolve) =>
    Promise.resolve(resolvedValue).then(resolve);
  return chain;
}

describe('PathRepository', () => {
  it('filters personal manga libraries out of findLibraryFolders', async () => {
    const chain = makeSelectChain([{ libraryId: 1, name: 'Books', readOnly: false, icon: null, path: '/books' }]);
    const db = { select: vi.fn().mockReturnValue(chain) };
    const repo = new PathRepository(db as never);

    const rows = await repo.findLibraryFolders();

    expect(rows).toEqual([{ libraryId: 1, name: 'Books', readOnly: false, icon: null, path: '/books' }]);
    expect(chain.where).toHaveBeenCalledOnce();
  });
});
