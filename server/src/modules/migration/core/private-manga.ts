import { sql } from 'drizzle-orm';

import * as schema from '../../../db/schema';

type BookIdColumn = typeof schema.bookMetadata.bookId | typeof schema.bookFiles.bookId;

/** A migration must neither match nor confirm a book in someone's private manga library. */
export function bookOutsidePrivateManga(bookId: BookIdColumn) {
  return sql`not exists (
    select 1
    from books private_book
    join libraries private_library on private_library.id = private_book.library_id
    where private_book.id = ${bookId} and private_library.manga_owner_id is not null
  )`;
}
