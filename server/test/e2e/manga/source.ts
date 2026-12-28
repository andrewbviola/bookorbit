import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';

export const SOURCE_ID = '9123456789012345678';
export const PKG = 'eu.kanade.tachiyomi.extension.en.example';
export const INDEX = 'https://1.1.1.1/fixture/index.json';
export const AUTH = 'Bearer test-only-manga-token';

export class MangaSourceFixture {
  private server!: Server;
  private installed = false;
  private pages: Buffer[] = [];
  baseUrl = '';
  images: string[] = [];
  listings: number[] = [];
  requests = 0;
  chapterCount = 3;
  offline = false;
  wrongSource = false;

  async start() {
    this.pages = await Promise.all(
      ['red', 'green', 'blue'].map((background) =>
        sharp({ create: { width: 30, height: 45, channels: 3, background } })
          .png()
          .toBuffer(),
      ),
    );
    this.server = createServer((req, res) => {
      void this.respond(req, res);
    });
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.baseUrl = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop() {
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private async respond(req: IncomingMessage, res: ServerResponse) {
    this.requests++;
    if (this.offline || req.headers.authorization !== AUTH) {
      res.writeHead(403).end();
      return;
    }
    const url = req.url ?? '';
    if (url === '/api/v1/manga/42/thumbnail') {
      res.writeHead(200, { 'Content-Type': 'image/png' }).end(this.pages[0]);
      return;
    }
    const page = url.match(/^\/api\/v1\/manga\/42\/chapter\/(\d+)\/page\/(\d+)$/);
    if (page) {
      this.images.push(url);
      res.writeHead(200, { 'Content-Type': 'image/png' }).end(this.pages[Number(page[2])]);
      return;
    }
    if (url !== '/api/graphql') {
      res.writeHead(404).end();
      return;
    }
    let body = '';
    for await (const part of req) body += part;
    const { query, variables } = JSON.parse(body) as { query: string; variables: Record<string, unknown> };
    const send = (data: unknown) => {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data }));
    };
    const title = {
      id: 42,
      sourceId: this.wrongSource ? '99' : SOURCE_ID,
      title: 'The Door & the Moon',
      author: 'Test Artist',
      artist: 'Test Artist',
      description: 'A night out.',
      genre: ['Adventure'],
      status: 'ONGOING',
      thumbnailUrl: '/api/v1/manga/42/thumbnail',
    };
    const source = { id: SOURCE_ID, name: 'Moon Comics', lang: 'en', supportsLatest: true, contentWarning: 'SAFE' };
    if (query.includes('addExtensionStore')) return send({ addExtensionStore: { extensionStore: { indexUrl: variables.indexUrl } } });
    if (query.includes('fetchExtensions'))
      return send({
        fetchExtensions: {
          extensions: [
            {
              storeIndexUrl: INDEX,
              pkgName: PKG,
              name: source.name,
              lang: 'en',
              isInstalled: this.installed,
              contentWarning: 'SAFE',
              source: { nodes: this.installed ? [source] : [] },
            },
          ],
        },
      });
    if (query.includes('updateExtension') && variables.pkgName === PKG) {
      this.installed = true;
      return send({ updateExtension: { extension: { pkgName: PKG, isInstalled: true } } });
    }
    if (query.includes('fetchSourceManga') && variables.source === SOURCE_ID)
      return send({ fetchSourceManga: { mangas: [title], hasNextPage: true } });
    if (query.includes('fetchMangaAndChapters')) {
      const chapters = Array.from({ length: this.chapterCount }, (_, i) => ({
        id: 301 + i,
        sourceOrder: i + 1,
        name: `Part ${i + 1}`,
        chapterNumber: i + 1,
        scanlator: i === 1 ? 'Moon Team' : null,
        pageCount: 0,
      })).reverse();
      return send({ fetchMangaAndChapters: { manga: title, chapters } });
    }
    if (query.includes('fetchChapterPages')) {
      const id = Number(variables.chapterId);
      this.listings.push(id);
      const pages = Array.from({ length: id === 302 ? 3 : 2 }, (_, i) => `/api/v1/manga/42/chapter/${id - 300}/page/${i}`);
      return send({ fetchChapterPages: { pages } });
    }
    res.writeHead(400).end();
  }
}
