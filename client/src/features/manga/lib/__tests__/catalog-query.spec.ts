// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { catalogLocation, MANGA_SEARCH_MAX_LENGTH, parseCatalogQuery } from '../catalog-query'

describe('catalog address', () => {
  it('keeps a 64-bit source id as text', () => {
    const state = parseCatalogQuery({ repository: '3', source: '-9223372036854775807' })
    expect(state).toEqual({ repositoryId: 3, sourceId: '-9223372036854775807', mode: 'popular', search: '', page: 1, titleId: null })
    expect(catalogLocation(state)).toEqual({ repository: '3', source: '-9223372036854775807' })
  })

  it('searches exactly while there is text to search for', () => {
    expect(parseCatalogQuery({ repository: '1', source: '2', mode: 'search' }).mode).toBe('popular')
    expect(parseCatalogQuery({ repository: '1', source: '2', mode: 'latest', q: ' witch ' })).toMatchObject({ mode: 'search', search: 'witch' })
    expect(parseCatalogQuery({ q: 'a'.repeat(300) }).search).toHaveLength(MANGA_SEARCH_MAX_LENGTH)
  })

  it('ignores values that are not what they claim to be', () => {
    expect(parseCatalogQuery({ repository: 'x', source: '1/../2', page: '-4', title: '1.5', mode: 'other' })).toEqual({
      repositoryId: null,
      sourceId: null,
      mode: 'popular',
      search: '',
      page: 1,
      titleId: null,
    })
  })

  it('round-trips a page of a list with a title open', () => {
    const query = { repository: '1', source: '2', mode: 'latest', page: '4', title: '55' }
    expect(catalogLocation(parseCatalogQuery(query))).toEqual(query)
  })

  it('leaves the address empty without a source', () => {
    expect(catalogLocation(parseCatalogQuery({ q: 'witch', page: '3' }))).toEqual({})
  })
})
