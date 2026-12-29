vi.mock('../../common/utils/safe-fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../common/utils/safe-fetch')>()),
  safeFetch: vi.fn(),
}));

import { BadGatewayException, BadRequestException, Logger, NotFoundException } from '@nestjs/common';

import { safeFetch } from '../../common/utils/safe-fetch';
import { PrivateAddressException } from '../../common/utils/ssrf.utils';
import { SuwayomiClient, type SuwayomiTarget } from './suwayomi.client';

const fetchMock = vi.mocked(safeFetch);
const SECRET = 'Basic c2VjcmV0OnBhc3N3b3Jk';
const target: SuwayomiTarget = { baseUrl: 'https://manga.example.test/suwayomi/', authorization: SECRET, allowPrivateAddress: false };
const INDEX_URL = 'https://repo.example.test/repo/index.min.json';
const STORE_URL = 'https://repo.example.test/repo/repo.json';

/** The exact shape Suwayomi 2.1 and 2.4 answer with: no `data`, and an empty `extensions`. */
const unknownField = (field: string) => ({
  errors: [{ message: `Validation error (FieldUndefined@[${field}]) : Field '${field}' in type 'Mutation' is undefined`, extensions: {} }],
});
const failedWith = (message: string, data: unknown = null) => ({ data, errors: [{ message }] });

function answer(...payloads: unknown[]): void {
  for (const payload of payloads) fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(payload)));
}

function sent(call = 0): { url: string; init: RequestInit; options: unknown; query: string; variables: Record<string, unknown> } {
  const [url, init, options] = fetchMock.mock.calls[call]!;
  return { url, init: init!, options, ...(JSON.parse(init!.body as string) as { query: string; variables: Record<string, unknown> }) };
}

const manga = (overrides: Record<string, unknown> = {}) => ({
  id: 7,
  sourceId: '2499283573021220255',
  title: ' A Title ',
  author: 'Author',
  artist: '',
  description: 'Words\0 here',
  genre: ['Action', 'Action', ' ', 'Drama'],
  status: 'ONGOING',
  thumbnailUrl: '/api/v1/manga/7/thumbnail',
  ...overrides,
});
const chapter = (id: number, sourceOrder: number, overrides: Record<string, unknown> = {}) => ({
  id,
  name: `Chapter ${sourceOrder}`,
  chapterNumber: sourceOrder,
  scanlator: null,
  sourceOrder,
  pageCount: -1,
  ...overrides,
});
const extension = (name: string, overrides: Record<string, unknown> = {}) => ({
  storeIndexUrl: STORE_URL,
  pkgName: `eu.kanade.tachiyomi.extension.en.${name.toLowerCase()}`,
  name,
  lang: 'en',
  isInstalled: false,
  contentWarning: 'SAFE',
  source: { nodes: [] },
  ...overrides,
});

describe('SuwayomiClient', () => {
  const client = new SuwayomiClient();
  let logs: string[];

  beforeEach(() => {
    fetchMock.mockReset();
    logs = [];
    const record = (message: unknown) => void logs.push(String(message));
    vi.spyOn(Logger.prototype, 'log').mockImplementation(record);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(record);
  });

  afterEach(() => {
    expect(logs.join('\n')).not.toContain(SECRET);
    vi.restoreAllMocks();
  });

  describe('addStore', () => {
    it('registers the repository through the configured server under the strict address policy', async () => {
      answer({ data: { addExtensionStore: { extensionStore: { indexUrl: STORE_URL } } } });

      await client.addStore({ ...target, allowPrivateAddress: true }, INDEX_URL);

      const { url, init, options, query, variables } = sent();
      expect(url).toBe('https://manga.example.test/suwayomi/api/graphql');
      expect(init).toMatchObject({ method: 'POST', redirect: 'manual', headers: { Authorization: SECRET, 'Content-Type': 'application/json' } });
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect(options).toEqual({ allowPrivate: true, blockLinkLocal: true, pinResolvedAddress: true });
      expect(query).toContain('addExtensionStore');
      expect(variables).toEqual({ indexUrl: INDEX_URL });
    });

    it('adds to the repository list of a server without extension stores', async () => {
      answer(
        unknownField('addExtensionStore'),
        { data: { settings: { extensionRepos: ['https://other.example.test/index.min.json'] } } },
        { data: { setSettings: { settings: { extensionRepos: [] } } } },
      );

      await client.addStore(target, STORE_URL);

      expect(sent(2).variables).toEqual({ repositories: ['https://other.example.test/index.min.json', INDEX_URL] });
    });

    it('leaves an older server alone when it already has the repository', async () => {
      answer(unknownField('addExtensionStore'), { data: { settings: { extensionRepos: [INDEX_URL] } } });

      await client.addStore(target, INDEX_URL);

      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('does not mistake a repository that failed to load for an older server', async () => {
      answer(failedWith('Exception while fetching data (/addExtensionStore) : HTTP error 404\r\n\r\njava.lang.Exception\n\tat suwayomi.Secret'));

      await expect(client.addStore(target, INDEX_URL)).rejects.toThrow(
        new BadGatewayException('Suwayomi could not complete the request: HTTP error 404'),
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it.each([
      'ftp://repo.example.test/index.json',
      'not a url',
      'https://user:pass@repo.example.test/index.json',
      `https://a.test/${'x'.repeat(2048)}`,
    ])('refuses %.60s without a request', async (indexUrl) => {
      await expect(client.addStore(target, indexUrl)).rejects.toBeInstanceOf(BadRequestException);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('extensions', () => {
    it('lists only the repository, by the address Suwayomi filed it under', async () => {
      const source = { id: '-9223372036854775808', name: 'Alpha', lang: 'en', supportsLatest: true, contentWarning: 'NSFW' };
      answer(
        { data: { addExtensionStore: { extensionStore: { indexUrl: STORE_URL } } } },
        {
          data: {
            fetchExtensions: {
              extensions: [
                extension('Beta', { contentWarning: 'MIXED', source: { nodes: [source] } }),
                extension('Alpha', {
                  isInstalled: true,
                  source: { nodes: [source, { ...source, id: 12 }, { ...source, id: '9223372036854775808' }] },
                }),
                extension('Elsewhere', { storeIndexUrl: 'https://other.example.test/repo.json' }),
                extension('Sideloaded', { storeIndexUrl: null }),
                extension('Broken', { pkgName: 'not a package' }),
              ],
            },
          },
        },
      );

      await expect(client.extensions(target, INDEX_URL)).resolves.toEqual([
        {
          pkgName: 'eu.kanade.tachiyomi.extension.en.alpha',
          name: 'Alpha',
          lang: 'en',
          installed: true,
          nsfw: false,
          sources: [{ id: '-9223372036854775808', name: 'Alpha', lang: 'en', supportsLatest: true, nsfw: true }],
        },
        { pkgName: 'eu.kanade.tachiyomi.extension.en.beta', name: 'Beta', lang: 'en', installed: false, nsfw: true, sources: [] },
      ]);
    });

    it('reads an older server, which files extensions under the repository folder', async () => {
      const older = (name: string, repo: string) => ({
        ...extension(name, {
          isInstalled: true,
          isNsfw: true,
          source: { nodes: [{ id: '5', name, lang: 'en', supportsLatest: false, isNsfw: false }] },
        }),
        storeIndexUrl: undefined,
        contentWarning: undefined,
        repo,
      });
      answer(
        unknownField('addExtensionStore'),
        { data: { settings: { extensionRepos: [INDEX_URL] } } },
        {
          data: {
            fetchExtensions: { extensions: [older('Alpha', 'https://repo.example.test/repo/'), older('Beta', 'https://other.example.test/repo/')] },
          },
        },
      );

      await expect(client.extensions(target, INDEX_URL)).resolves.toEqual([
        expect.objectContaining({ name: 'Alpha', nsfw: true, sources: [{ id: '5', name: 'Alpha', lang: 'en', supportsLatest: false, nsfw: false }] }),
      ]);
    });

    it('refuses a repository over the extension limit', async () => {
      answer(
        { data: { addExtensionStore: { extensionStore: { indexUrl: STORE_URL } } } },
        { data: { fetchExtensions: { extensions: Array.from({ length: 5_001 }, (_, i) => extension(`E${i}`)) } } },
      );

      await expect(client.extensions(target, INDEX_URL)).rejects.toThrow('more than 5000 extensions');
    });
  });

  describe('install', () => {
    const pkgName = 'eu.kanade.tachiyomi.extension.en.alpha';

    it('installs by package name', async () => {
      answer({ data: { updateExtension: { extension: { pkgName, isInstalled: true } } } });

      await expect(client.install(target, pkgName)).resolves.toBeUndefined();
      expect(sent().variables).toEqual({ pkgName });
    });

    it.each([
      [null, NotFoundException],
      [{ pkgName, isInstalled: false }, BadGatewayException],
    ])('fails when Suwayomi answers %j', async (result, expected) => {
      answer({ data: { updateExtension: { extension: result } } });

      await expect(client.install(target, pkgName)).rejects.toBeInstanceOf(expected);
    });

    it.each(['', 'alpha', '../alpha.beta', 'a.b"c'])('refuses the package name %j without a request', async (name) => {
      await expect(client.install(target, name)).rejects.toBeInstanceOf(BadRequestException);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('uninstall', () => {
    const pkgName = 'eu.kanade.tachiyomi.extension.en.alpha';

    it('uninstalls by package name', async () => {
      answer({ data: { updateExtension: { extension: { pkgName, isInstalled: false } } } });

      await expect(client.uninstall(target, pkgName)).resolves.toBeUndefined();
      expect(sent().variables).toEqual({ pkgName });
    });

    it.each([
      [null, NotFoundException],
      [{ pkgName, isInstalled: true }, BadGatewayException],
    ])('fails when Suwayomi answers %j', async (result, expected) => {
      answer({ data: { updateExtension: { extension: result } } });

      await expect(client.uninstall(target, pkgName)).rejects.toBeInstanceOf(expected);
    });

    it.each(['', 'alpha', '../alpha.beta', 'a.b"c'])('refuses the package name %j without a request', async (name) => {
      await expect(client.uninstall(target, name)).rejects.toBeInstanceOf(BadRequestException);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('browse', () => {
    it.each([
      ['popular', 'POPULAR', null],
      ['latest', 'LATEST', null],
      ['search', 'SEARCH', 'one piece'],
    ] as const)('asks for %s titles', async (mode, type, query) => {
      answer({ data: { fetchSourceManga: { hasNextPage: true, mangas: [manga(), manga({ id: 8, title: ' ' })] } } });

      await expect(client.browse(target, '2499283573021220255', 2, mode, ' one piece ')).resolves.toEqual({
        hasNextPage: true,
        items: [
          {
            id: 7,
            sourceId: '2499283573021220255',
            title: 'A Title',
            author: 'Author',
            artist: null,
            description: 'Words here',
            genres: ['Action', 'Drama'],
            status: 'ONGOING',
            hasCover: true,
          },
        ],
      });
      expect(sent().variables).toEqual({ source: '2499283573021220255', type, page: 2, query });
    });

    it('keeps the first 100 titles of an oversized page and logs the cut', async () => {
      answer({ data: { fetchSourceManga: { hasNextPage: false, mangas: Array.from({ length: 101 }, (_, i) => manga({ id: i + 1 })) } } });

      const { items } = await client.browse(target, '1', 1, 'popular');

      expect(items.map((item) => item.id)).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
      expect(logs).toEqual([expect.stringContaining('received=101 kept=100')]);
    });

    it.each([
      ['1.5', 1, 'popular', undefined],
      ['9223372036854775808', 1, 'popular', undefined],
      ['1', 0, 'popular', undefined],
      ['1', 1, 'toString', undefined],
      ['1', 1, 'search', 'x'.repeat(501)],
    ])('refuses source %s page %s mode %s without a request', async (sourceId, page, mode, query) => {
      await expect(client.browse(target, sourceId, page, mode as 'popular', query)).rejects.toBeInstanceOf(BadRequestException);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('details', () => {
    it('returns chapters oldest first by the source order, not by their number', async () => {
      const chapters = [
        chapter(30, 3, { chapterNumber: 1, name: 'Season 2 Chapter 1', pageCount: 12 }),
        chapter(10, 1),
        chapter(20, 2, { chapterNumber: -1, name: '' }),
      ];
      answer({ data: { fetchMangaAndChapters: { manga: manga(), chapters } } });

      const details = await client.details(target, 7);

      expect(details.title.title).toBe('A Title');
      expect(details.chapters).toEqual([
        { id: 10, name: 'Chapter 1', number: 1, scanlator: null, sourceOrder: 1, pageCount: 0 },
        { id: 20, name: 'Chapter -1', number: -1, scanlator: null, sourceOrder: 2, pageCount: 0 },
        { id: 30, name: 'Season 2 Chapter 1', number: 1, scanlator: null, sourceOrder: 3, pageCount: 12 },
      ]);
    });

    it('refreshes in two calls on an older server', async () => {
      answer(
        unknownField('fetchMangaAndChapters'),
        { data: { fetchManga: { manga: manga() } } },
        { data: { fetchChapters: { chapters: [chapter(2, 2), chapter(1, 1)] } } },
      );

      const { chapters } = await client.details(target, 7);

      expect(chapters.map(({ id }) => id)).toEqual([1, 2]);
    });

    it('fails when the source did, even though Suwayomi also sends its stored copy', async () => {
      answer(failedWith('HTTP error 403', { fetchMangaAndChapters: { manga: manga(), chapters: [chapter(1, 1)] } }));

      await expect(client.details(target, 7)).rejects.toThrow('HTTP error 403');
    });

    it.each([
      ['a malformed chapter', [chapter(1, 1), chapter(2, 2, { sourceOrder: null })], 'invalid response'],
      ['too many chapters', Array.from({ length: 10_001 }, (_, i) => chapter(i + 1, i + 1)), 'more than 10000 chapters'],
    ])('fails on %s instead of leaving some out', async (_label, chapters, message) => {
      answer({ data: { fetchMangaAndChapters: { manga: manga(), chapters } } });

      await expect(client.details(target, 7)).rejects.toThrow(message);
    });
  });

  describe('pages', () => {
    it('keeps the order Suwayomi lists', async () => {
      const pages = Array.from({ length: 12 }, (_, i) => `/api/v1/manga/7/chapter/3/page/${i}`);
      answer({ data: { fetchChapterPages: { pages } } });

      await expect(client.pages(target, 30)).resolves.toEqual(pages);
    });

    it.each(['https://evil.example.test/1.png', '//evil.example.test/api/v1/manga/1/chapter/1/page/0', '/api/v1/manga/1/chapter/1/page/0?u=1', null])(
      'refuses a list holding %j',
      async (page) => {
        answer({ data: { fetchChapterPages: { pages: ['/api/v1/manga/7/chapter/3/page/0', page] } } });

        await expect(client.pages(target, 30)).rejects.toThrow('invalid response');
      },
    );
  });

  describe('image and thumbnail', () => {
    const PAGE = '/api/v1/manga/7/chapter/3/page/0';
    const avif = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmif1\0\0\0\0mif1avif')]);

    it.each([
      ['image/png', Buffer.from('\x89PNG\r\n\x1a\nrest', 'latin1')],
      ['image/jpeg', Buffer.from('\xff\xd8\xff\xe0rest', 'latin1')],
      ['image/gif', Buffer.from('GIF89a rest')],
      ['image/webp', Buffer.from('RIFF\x04\0\0\0WEBPVP8 ')],
      ['image/avif', avif],
    ])('names %s from the bytes', async (contentType, data) => {
      fetchMock.mockResolvedValueOnce(new Response(new Uint8Array(data), { headers: { 'Content-Type': 'text/html' } }));

      await expect(client.image(target, PAGE)).resolves.toEqual({ data, contentType });
      expect(fetchMock.mock.calls[0]![0]).toBe(`https://manga.example.test/suwayomi${PAGE}`);
    });

    it.each(['<svg xmlns="http://www.w3.org/2000/svg"/>', '<html></html>', '', 'ftyp', '\0\0\0\x18ftypheic\0\0\0\0mif1heic'])(
      'refuses %j whatever its content type',
      async (body) => {
        fetchMock.mockResolvedValueOnce(new Response(body, { headers: { 'Content-Type': 'image/png' } }));

        await expect(client.image(target, PAGE)).rejects.toThrow('not a supported image');
      },
    );

    it.each([
      'https://evil.example.test/api/v1/manga/7/chapter/3/page/0',
      '//evil.example.test/x',
      '/api/v1/manga/7/chapter/3/page/../../../../../settings',
      '/api/v1/manga/7/thumbnail',
      `${PAGE}?format=x`,
      `${PAGE}\n`,
    ])('refuses the path %j without a request', async (path) => {
      await expect(client.image(target, path)).rejects.toBeInstanceOf(BadRequestException);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('stops at the size limit', async () => {
      fetchMock.mockResolvedValueOnce(new Response('x', { headers: { 'Content-Length': String(10 * 1024 * 1024 + 1) } }));

      await expect(client.thumbnail(target, 7)).rejects.toThrow('more data than BookOrbit will read');
      expect(fetchMock.mock.calls[0]![0]).toBe('https://manga.example.test/suwayomi/api/v1/manga/7/thumbnail');
    });

    it('reports a missing image as not found', async () => {
      fetchMock.mockResolvedValueOnce(new Response('', { status: 404 }));

      await expect(client.thumbnail(target, 7)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('failures', () => {
    const browse = (overrides: Partial<SuwayomiTarget> = {}) => client.browse({ ...target, ...overrides }, '1', 1, 'popular');

    it.each([
      ['a 401', new Response('', { status: 401 }), 'Suwayomi rejected the authorization'],
      [
        'the 404 that 2.4 answers a wrong credential with',
        new Response('', { status: 404, headers: { 'WWW-Authenticate': 'Basic' } }),
        'Suwayomi rejected the authorization',
      ],
      [
        'a login error inside a 200',
        new Response(JSON.stringify(failedWith('Exception while fetching data (/x) : Unauthorized\r\n\r\nstack'))),
        'Suwayomi rejected the authorization',
      ],
      ['another server', new Response('', { status: 404 }), 'No Suwayomi server answers at this address'],
      ['a server error', new Response('', { status: 500 }), 'Suwayomi answered 500'],
      ['a page of HTML', new Response('<html>'), 'Suwayomi returned invalid JSON'],
      ['a missing payload', new Response('{"data":{}}'), 'Suwayomi returned an invalid response'],
      [
        'an empty source error',
        new Response(JSON.stringify(failedWith('Exception while fetching data (/x) : null\r\n\r\nstack'))),
        'Suwayomi could not complete the request',
      ],
      [
        'a source error with a signed URL',
        new Response(JSON.stringify(failedWith('Failed https://cdn.test/a?token=abc today'))),
        'Suwayomi could not complete the request: Failed [url] today',
      ],
    ])('explains %s', async (_label, response, message) => {
      fetchMock.mockResolvedValueOnce(response);

      await expect(browse()).rejects.toThrow(new BadGatewayException(message));
    });

    it('does not follow a redirect with the credential', async () => {
      fetchMock.mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: 'https://evil.example.test/' } }));

      await expect(browse()).rejects.toThrow('redirected');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it.each([
      [new DOMException('late', 'TimeoutError'), 'Suwayomi did not answer in time'],
      [new TypeError(`bad header ${SECRET}`), 'Could not reach Suwayomi'],
      [new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }), 'Could not reach Suwayomi (ECONNREFUSED)'],
      [new TypeError('fetch failed', { cause: { code: SECRET } }), 'Could not reach Suwayomi'],
    ])('reports a transport error without repeating its text', async (error, message) => {
      fetchMock.mockRejectedValueOnce(error);

      await expect(browse()).rejects.toThrow(new BadGatewayException(message));
    });

    it.each([new PrivateAddressException(), new TypeError('fetch failed', { cause: new PrivateAddressException() })])(
      'says when the address policy refused the server',
      async (error) => {
        fetchMock.mockRejectedValueOnce(error);

        await expect(browse()).rejects.toThrow('URL resolves to a private or local address');
      },
    );

    it.each([
      { authorization: 'Basic abc\r\nX-Injected: 1' },
      { baseUrl: 'https://user:hunter2@manga.example.test' },
      { baseUrl: 'file:///etc/passwd' },
      { baseUrl: 'nonsense' },
    ])('refuses an unusable target without a request or an echo: %j', async (overrides) => {
      const error = await browse(overrides).catch((caught: unknown) => caught as Error);

      expect(error).toBeInstanceOf(BadRequestException);
      expect(`${(error as Error).message}${logs.join('')}`).not.toMatch(/hunter2|X-Injected/);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('sends no authorization header when none is configured', async () => {
      answer({ data: { fetchSourceManga: { hasNextPage: false, mangas: [] } } });

      await browse({ authorization: null });

      expect(sent().init.headers).not.toHaveProperty('Authorization');
    });
  });
});
