import { drizzle } from 'drizzle-orm/node-postgres';

import * as schema from '../../db/schema';
import { AuthorEnrichmentRepository } from './author-enrichment.repository';
import { AUTHOR_ENRICHMENT_REASONS } from './author-enrichment-reasons';
import { AuthorsRepository } from './authors.repository';

const BOOK_IS_NOT_PRIVATE = 'private_book.id = "book_authors"."book_id" AND private_library.manga_owner_id IS NOT NULL';
const hasSharedBook = (column: string) => `WHERE shared_relation.author_id = ${column} AND shared_library.manga_owner_id IS NULL`;

function makeDb() {
  const queries: string[] = [];
  const client = {
    query: vi.fn((query: string | { text: string }) => {
      queries.push((typeof query === 'string' ? query : query.text).replace(/\s+/g, ' ').trim());
      return Promise.resolve({ rows: [], rowCount: 0 });
    }),
  };
  return { db: drizzle(client as never, { schema }) as never, queries };
}

describe('private manga in author queries', () => {
  it('judges edit access by shared libraries and falls back to the private one only for private-only authors', async () => {
    const { db, queries } = makeDb();

    await new AuthorsRepository(db).findRelatedLibraryIds([5]);

    expect(queries[0]).toContain(BOOK_IS_NOT_PRIVATE);
    expect(queries[0]).toMatch(/ or NOT EXISTS \( SELECT 1 FROM book_authors shared_relation/);
    expect(queries[0]).toContain(hasSharedBook('"book_authors"."author_id"'));
  });

  it('reports only shared books as affected', async () => {
    const { db, queries } = makeDb();

    await new AuthorsRepository(db).findBookIdsByAuthorIds([5]);

    expect(queries[0]).toContain(BOOK_IS_NOT_PRIVATE);
  });

  it('deletes shared links and only authors no private manga book still uses', async () => {
    const { db, queries } = makeDb();

    await new AuthorsRepository(db).deleteAuthors([5]);

    const unlink = queries.find((query) => query.startsWith('delete from "book_authors"'));
    const remove = queries.find((query) => query.startsWith('delete from "authors"'));
    expect(unlink).toContain(BOOK_IS_NOT_PRIVATE);
    expect(remove).toContain('NOT EXISTS (SELECT 1 FROM book_authors any_relation WHERE any_relation.author_id = "authors"."id")');
  });

  it('finds a private-only namesake but never an author without books', async () => {
    const { db, queries } = makeDb();

    await expect(new AuthorsRepository(db).findPrivateOnlyAuthorIdByName('Akira Toriyama')).resolves.toBeNull();

    expect(queries[0]).toContain('and EXISTS (SELECT 1 FROM book_authors any_relation WHERE any_relation.author_id = "authors"."id")');
    expect(queries[0]).toContain(hasSharedBook('"authors"."id"'));
  });

  it('keeps private-only authors out of the enrichment backfill and its eligible count', async () => {
    const { db, queries } = makeDb();
    const repo = new AuthorEnrichmentRepository(db);
    const conditions = { neverEnriched: true, missingBio: false, missingPhoto: false };

    await repo.enqueueAllLinkedAuthors(AUTHOR_ENRICHMENT_REASONS.MANUAL_BACKFILL_ALL);
    await repo.enqueueEligibleLinkedAuthors(AUTHOR_ENRICHMENT_REASONS.MANUAL_BACKFILL, conditions);
    await repo.countEligibleLinkedAuthors(conditions);

    expect(queries).toHaveLength(3);
    for (const query of queries) expect(query).toContain(hasSharedBook('"book_authors"."author_id"'));
  });

  it('lists failed enrichment for shared authors and authors without books only', async () => {
    const { db, queries } = makeDb();

    await new AuthorEnrichmentRepository(db).getFailedItems(1, 20);

    expect(queries).toHaveLength(2);
    for (const query of queries) {
      expect(query).toContain(hasSharedBook('"author_enrichment_queue"."author_id"'));
      expect(query).toContain(
        'NOT EXISTS (SELECT 1 FROM book_authors any_relation WHERE any_relation.author_id = "author_enrichment_queue"."author_id")',
      );
    }
  });
});
