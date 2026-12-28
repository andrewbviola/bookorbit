import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';

import { bookTags } from '../../../db/schema';
import { assertEntityRelationsWithinLibraries, bookOutsidePrivateManga, findPrivateOnlyEntityIds } from './entity-book-scope';

function render(value: unknown): { sql: string; params: unknown[] } {
  const query = new PgDialect().sqlToQuery(value as SQL);
  return { sql: query.sql.replace(/\s+/g, ' ').trim(), params: query.params };
}

describe('assertEntityRelationsWithinLibraries', () => {
  it('counts only shared libraries when it looks for relations outside the editable ones', async () => {
    const execute = vi.fn().mockResolvedValue({ rows: [{ isShared: true, isOutsideScope: false }] });

    await expect(
      assertEntityRelationsWithinLibraries({ execute } as never, 'book_authors', 'author_id', [10, 20], [3, 4], 'Author not found'),
    ).resolves.toBeUndefined();

    const query = render(execute.mock.calls[0]![0]);
    expect(query.sql).toContain('FROM book_authors scoped_relation');
    expect(query.sql).toContain('GROUP BY scoped_relation.author_id');
    expect(query.sql).toContain('bool_or("libraries"."manga_owner_id" IS NULL) AS "isShared"');
    expect(query.sql).toContain('bool_or("libraries"."manga_owner_id" IS NULL AND "books"."library_id" NOT IN ($1, $2)) AS "isOutsideScope"');
    expect(query.params).toEqual([3, 4, 10, 20]);
  });

  it('allows a mutation of an entity without books', async () => {
    const execute = vi.fn().mockResolvedValue({ rows: [] });

    await expect(
      assertEntityRelationsWithinLibraries({ execute } as never, 'book_tags', 'tag_id', [7], [2], 'tag not found'),
    ).resolves.toBeUndefined();
  });

  it('rejects a mutation when any shared relation belongs to a library the user cannot edit', async () => {
    const execute = vi.fn().mockResolvedValue({
      rows: [
        { isShared: true, isOutsideScope: false },
        { isShared: true, isOutsideScope: true },
      ],
    });

    await expect(
      assertEntityRelationsWithinLibraries({ execute } as never, 'book_tags', 'tag_id', [7, 8], [2], 'tag not found'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('reports an entity used only by private manga as missing', async () => {
    const execute = vi.fn().mockResolvedValue({
      rows: [
        { isShared: true, isOutsideScope: false },
        { isShared: false, isOutsideScope: false },
      ],
    });

    await expect(assertEntityRelationsWithinLibraries({ execute } as never, 'book_tags', 'tag_id', [7, 8], [2], 'tag not found')).rejects.toEqual(
      new NotFoundException('tag not found'),
    );
  });

  it('treats every shared relation as inaccessible when the user has no libraries', async () => {
    const execute = vi.fn().mockResolvedValue({ rows: [{ isShared: true, isOutsideScope: true }] });

    await expect(
      assertEntityRelationsWithinLibraries({ execute } as never, 'book_genres', 'genre_id', [5], [], 'genre not found'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(render(execute.mock.calls[0]![0]).sql).toContain('bool_or("libraries"."manga_owner_id" IS NULL AND true) AS "isOutsideScope"');
  });

  it('skips the database query when there are no entity IDs', async () => {
    const execute = vi.fn();

    await assertEntityRelationsWithinLibraries({ execute } as never, 'book_authors', 'author_id', [], [1], 'Author not found');

    expect(execute).not.toHaveBeenCalled();
  });
});

describe('findPrivateOnlyEntityIds', () => {
  it('returns entities whose every book sits in a private manga library', async () => {
    const execute = vi.fn().mockResolvedValue({ rows: [{ id: 8 }] });

    await expect(findPrivateOnlyEntityIds({ execute } as never, 'book_tags', 'tag_id', [7, 8])).resolves.toEqual([8]);

    const query = render(execute.mock.calls[0]![0]);
    expect(query.sql).toContain('HAVING bool_and("libraries"."manga_owner_id" IS NOT NULL)');
    expect(query.params).toEqual([[7, 8]]);
  });

  it('keeps private entities the viewer can see through their own library', async () => {
    const execute = vi.fn().mockResolvedValue({ rows: [] });

    await findPrivateOnlyEntityIds({ execute } as never, 'book_tags', 'tag_id', [7], [1, 9]);

    const query = render(execute.mock.calls[0]![0]);
    expect(query.sql).toContain('HAVING bool_and("libraries"."manga_owner_id" IS NOT NULL AND "libraries"."id" NOT IN ($2, $3))');
    expect(query.params).toEqual([[7], 1, 9]);
  });

  it('skips the database query when there are no entity IDs', async () => {
    const execute = vi.fn();

    await expect(findPrivateOnlyEntityIds({ execute } as never, 'book_tags', 'tag_id', [])).resolves.toEqual([]);

    expect(execute).not.toHaveBeenCalled();
  });
});

describe('bookOutsidePrivateManga', () => {
  it('correlates on the given book column', () => {
    const query = render(bookOutsidePrivateManga(bookTags.bookId)).sql;

    expect(query).toContain('WHERE private_book.id = "book_tags"."book_id" AND private_library.manga_owner_id IS NOT NULL');
    expect(query).toMatch(/^NOT EXISTS/);
  });
});
