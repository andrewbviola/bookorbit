import { sql } from 'drizzle-orm';

import { authorEnrichmentQueue, authors, bookAuthors } from '../../db/schema';

type AuthorIdColumn = typeof authors.id | typeof bookAuthors.authorId | typeof authorEnrichmentQueue.authorId;

/** For queries reading `book_authors`: the linked book is not in someone's private manga library. */
export const BOOK_OUTSIDE_PRIVATE_MANGA = sql`NOT EXISTS (
  SELECT 1
  FROM books private_book
  JOIN libraries private_library ON private_library.id = private_book.library_id
  WHERE private_book.id = ${bookAuthors.bookId} AND private_library.manga_owner_id IS NOT NULL
)`;

export function authorHasBooks(authorId: AuthorIdColumn) {
  return sql`EXISTS (SELECT 1 FROM book_authors any_relation WHERE any_relation.author_id = ${authorId})`;
}

/** An author used only by private manga libraries must not be edited, listed or looked up on behalf of anyone else. */
export function authorUsedByShared(authorId: AuthorIdColumn) {
  return sql`EXISTS (
    SELECT 1
    FROM book_authors shared_relation
    JOIN books shared_book ON shared_book.id = shared_relation.book_id
    JOIN libraries shared_library ON shared_library.id = shared_book.library_id
    WHERE shared_relation.author_id = ${authorId} AND shared_library.manga_owner_id IS NULL
  )`;
}
