import type { MangaExtension, MangaRepositoryAdmin, MangaRepositoryInfo, MangaSource, MangaTitle, MangaTitleDetail } from '@bookorbit/types'

export function mangaSource(overrides: Partial<MangaSource> = {}): MangaSource {
  return { id: '2499283573021220255', name: 'Dex', lang: 'en', supportsLatest: true, nsfw: false, ...overrides }
}

export function mangaRepository(overrides: Partial<MangaRepositoryInfo> = {}): MangaRepositoryInfo {
  return { id: 1, name: 'Main', sources: [mangaSource()], ...overrides }
}

export function mangaRepositoryAdmin(overrides: Partial<MangaRepositoryAdmin> = {}): MangaRepositoryAdmin {
  return {
    ...mangaRepository(),
    baseUrl: 'http://suwayomi:4567',
    indexUrl: 'https://example.org/index.min.json',
    hasAuthorization: false,
    allowPrivateAddress: true,
    enabled: true,
    adminOnly: false,
    libraryName: null,
    hideFromRecents: false,
    ...overrides,
  }
}

export function mangaTitle(id: number, title: string, overrides: Partial<MangaTitle> = {}): MangaTitle {
  return {
    id,
    sourceId: '2499283573021220255',
    title,
    author: 'Kei Mori',
    artist: null,
    description: null,
    genres: [],
    status: 'ONGOING',
    hasCover: true,
    bookId: null,
    ...overrides,
  }
}

export function mangaDetail(title: MangaTitle, overrides: Partial<MangaTitleDetail> = {}): MangaTitleDetail {
  return { ...title, description: 'A witch learns to draw.', genres: ['Fantasy'], chapterCount: 1204, ...overrides }
}

export function mangaExtension(name: string, overrides: Partial<MangaExtension> = {}): MangaExtension {
  return {
    pkgName: `org.example.${name.toLowerCase()}`,
    name,
    lang: 'en',
    installed: false,
    nsfw: false,
    sources: [mangaSource({ name })],
    ...overrides,
  }
}

export function response(status: number, body: unknown = null): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/** A request the test answers when it chooses to. */
export function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
