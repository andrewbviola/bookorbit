import { beforeEach, describe, expect, it } from 'vitest'
import type { MangaRepositoryInfo, MangaSource } from '@bookorbit/types'
import { i18n } from '@/i18n'
import { filterSources, groupSources, mangaLanguageLabel, sourceLanguages, sourceOptions } from '../sources'

function source(id: string, name: string, lang: string): MangaSource {
  return { id, name, lang, supportsLatest: true, nsfw: false }
}

const repositories: MangaRepositoryInfo[] = [
  { id: 1, name: 'Main', sources: [source('9', 'Zeta', 'ja'), source('8', 'Dex', 'fr'), source('7', 'Everywhere', 'all'), source('6', 'Dex', 'en')] },
  { id: 2, name: 'Extra', sources: [source('6', 'Dex', 'en')] },
]

describe('manga sources', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
  })

  it("lists each repository's sources with the reader's language first, then multi-language ones", () => {
    expect(sourceOptions(repositories).map((option) => `${option.repositoryName} ${option.source.name} ${option.source.lang}`)).toEqual([
      'Main Dex en',
      'Main Everywhere all',
      'Main Dex fr',
      'Main Zeta ja',
      'Extra Dex en',
    ])
  })

  it('tells the same source in two repositories apart', () => {
    const keys = sourceOptions(repositories).map((option) => option.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('names languages and keeps a code it cannot name', () => {
    expect(mangaLanguageLabel('fr')).toBe('French')
    expect(mangaLanguageLabel('all')).toBe('Multiple languages')
    expect(mangaLanguageLabel('not a code')).toBe('not a code')
    expect(sourceLanguages(repositories[0]!.sources).map((language) => language.code)).toEqual(['en', 'all', 'fr', 'ja'])
  })

  it('matches every word against the name, language and repository', () => {
    const options = sourceOptions(repositories)
    expect(filterSources(options, 'dex french', '')).toHaveLength(1)
    expect(filterSources(options, 'DEX extra', '')).toHaveLength(1)
    expect(filterSources(options, 'dex', 'en')).toHaveLength(2)
    expect(filterSources(options, 'nothing', '')).toEqual([])
  })

  it('groups by repository and keeps the order', () => {
    expect(groupSources(sourceOptions(repositories)).map((group) => [group.repositoryName, group.options.length])).toEqual([
      ['Main', 4],
      ['Extra', 1],
    ])
  })
})
