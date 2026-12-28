import { beforeEach, describe, expect, it } from 'vitest'
import { i18n } from '@/i18n'
import { ApiError } from '@/lib/api-json'
import { adminErrorText, mangaErrorKind, readerErrorText } from '../errors'
import { mangaCreators, mangaStatusKey } from '../title'

const failure = (status: number, message: string | null = null, code: string | null = null) => new ApiError('translated', status, code, message)

describe('manga title facts', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('names a person once when they wrote and drew it', () => {
    expect(mangaCreators({ author: 'Kei Mori', artist: ' kei mori ' })).toBe('Kei Mori')
    expect(mangaCreators({ author: 'Kei Mori', artist: 'Aki Sato' })).toBe('Kei Mori, Aki Sato')
    expect(mangaCreators({ author: null, artist: '' })).toBe('')
  })

  it('leaves out a status the source does not know', () => {
    expect(mangaStatusKey('ongoing')).toBe('mangaCatalog.status.ongoing')
    expect(mangaStatusKey('UNKNOWN')).toBeNull()
  })
})

describe('manga errors', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
  })

  it.each([
    [403, 'restricted'],
    [404, 'missing'],
    [429, 'busy'],
    [502, 'unavailable'],
    [503, 'unavailable'],
    [400, 'failed'],
  ])('reads %i as %s', (status, kind) => {
    expect(mangaErrorKind(failure(status))).toBe(kind)
  })

  it("never shows a reader the server's own words", () => {
    expect(readerErrorText(failure(400, 'Suwayomi: internal detail'), 'mangaCatalog.errors.titles')).toBe('The titles could not be loaded.')
    expect(readerErrorText(new TypeError('boom'), 'mangaCatalog.errors.add')).toBe('This title could not be added to your library.')
  })

  it('gives an administrator the detail after the headline', () => {
    expect(adminErrorText(failure(502, 'Could not reach Suwayomi (ECONNREFUSED)'), 'mangaRepositories.errors.connect')).toBe(
      'The repository could not be connected. Could not reach Suwayomi (ECONNREFUSED)',
    )
    expect(adminErrorText(failure(500), 'mangaRepositories.errors.connect')).toBe('The repository could not be connected.')
    expect(adminErrorText(failure(409, 'raw', 'LIBRARY_BUSY'), 'mangaRepositories.errors.save')).toBe('translated')
  })
})
