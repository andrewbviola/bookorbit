// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { MangaRepositoryAdmin } from '@bookorbit/types'
import { createPayload, emptyRepositoryDraft, looksPrivate, repositoryDraft, updatePayload, validateRepository } from '../repository-form'

const repository: MangaRepositoryAdmin = {
  id: 1,
  name: 'Main',
  baseUrl: 'http://suwayomi:4567',
  indexUrl: 'https://example.org/index.min.json',
  hasAuthorization: true,
  allowPrivateAddress: true,
  enabled: true,
  adminOnly: false,
  libraryName: null,
  hideFromRecents: false,
  sources: [],
}
const draft = (change = {}) => ({ ...emptyRepositoryDraft(), name: 'Main', baseUrl: repository.baseUrl, indexUrl: repository.indexUrl, ...change })

describe('validateRepository', () => {
  it('accepts a complete draft and asks for what is missing', () => {
    expect(validateRepository(draft(), true)).toEqual({})
    expect(validateRepository(emptyRepositoryDraft(), true)).toEqual({ name: 'nameRequired', baseUrl: 'urlRequired', indexUrl: 'urlRequired' })
  })

  it.each([
    ['suwayomi:4567', 'urlInvalid'],
    ['ftp://suwayomi', 'urlInvalid'],
    ['http://user:pass@suwayomi', 'urlParts'],
    ['http://suwayomi?token=1', 'urlParts'],
    ['http://suwayomi/#', 'urlParts'],
  ])('refuses %s as a server address', (baseUrl, error) => {
    expect(validateRepository(draft({ baseUrl }), true)).toEqual({ baseUrl: error })
  })

  it('needs https for the index only', () => {
    expect(validateRepository(draft({ indexUrl: 'http://example.org/index.min.json' }), true)).toEqual({ indexUrl: 'indexHttps' })
  })

  it('refuses a header the server cannot send', () => {
    expect(validateRepository(draft({ authorization: 'Bearer ключ' }), true)).toEqual({ authorization: 'headerCharacters' })
  })

  it('leaves the fixed addresses alone while editing', () => {
    expect(validateRepository(draft({ baseUrl: '', indexUrl: '' }), false)).toEqual({})
  })
})

describe('looksPrivate', () => {
  it.each(['http://localhost:4567', 'http://suwayomi:4567', 'http://192.168.1.20', 'http://172.20.0.3', 'http://nas.local', 'http://[::1]:4567'])(
    'recognises %s',
    (url) => expect(looksPrivate(url)).toBe(true),
  )
  it.each(['https://manga.example.org', 'http://172.40.0.1', 'http://8.8.8.8', 'http://[2606:4700::1]', '', 'not a url'])('leaves %s alone', (url) =>
    expect(looksPrivate(url)).toBe(false),
  )
})

describe('payloads', () => {
  it('sends a header only when one was entered', () => {
    expect(createPayload(draft({ name: ' Main ' }))).toEqual({
      name: 'Main',
      baseUrl: repository.baseUrl,
      indexUrl: repository.indexUrl,
      allowPrivateAddress: false,
      enabled: true,
    })
    expect(createPayload(draft({ authorization: ' Basic abc ' })).authorization).toBe('Basic abc')
  })

  it('sends only what changed', () => {
    const base = repositoryDraft(repository)
    expect(updatePayload(base, repository)).toEqual({})
    expect(updatePayload({ ...base, name: 'Other', enabled: false }, repository)).toEqual({ name: 'Other', enabled: false })
  })

  it('removes the saved header with an empty one, unless a new one replaces it', () => {
    const base = { ...repositoryDraft(repository), removeAuthorization: true }
    expect(updatePayload(base, repository)).toEqual({ authorization: '' })
    expect(updatePayload({ ...base, authorization: 'Bearer x' }, repository)).toEqual({ authorization: 'Bearer x' })
  })
})
