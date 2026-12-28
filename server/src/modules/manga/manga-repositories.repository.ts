import { Inject, Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DB } from '../../db';
import * as schema from '../../db/schema';
import { mangaRepositories } from '../../db/schema';

export const MAX_MANGA_REPOSITORIES = 50;

@Injectable()
export class MangaRepositoriesRepository {
  constructor(@Inject(DB) private readonly db: NodePgDatabase<typeof schema>) {}

  list() {
    return this.db.select().from(mangaRepositories).orderBy(mangaRepositories.name, mangaRepositories.id).limit(MAX_MANGA_REPOSITORIES);
  }

  listEnabled() {
    return this.db
      .select({ id: mangaRepositories.id, name: mangaRepositories.name, sources: mangaRepositories.sources })
      .from(mangaRepositories)
      .where(eq(mangaRepositories.enabled, true))
      .orderBy(mangaRepositories.name, mangaRepositories.id)
      .limit(MAX_MANGA_REPOSITORIES);
  }

  find(id: number) {
    return this.db.query.mangaRepositories.findFirst({ where: eq(mangaRepositories.id, id) });
  }

  findLocation(baseUrl: string, indexUrl: string) {
    return this.db.query.mangaRepositories.findFirst({
      columns: { id: true },
      where: and(eq(mangaRepositories.baseUrl, baseUrl), eq(mangaRepositories.indexUrl, indexUrl)),
    });
  }

  async create(values: typeof mangaRepositories.$inferInsert) {
    const [row] = await this.db.insert(mangaRepositories).values(values).onConflictDoNothing().returning();
    return row;
  }

  async update(id: number, values: Partial<typeof mangaRepositories.$inferInsert>) {
    const [row] = await this.db.update(mangaRepositories).set(values).where(eq(mangaRepositories.id, id)).returning();
    return row;
  }

  async remove(id: number) {
    const result = await this.db.delete(mangaRepositories).where(eq(mangaRepositories.id, id));
    return result.rowCount === 1;
  }
}
