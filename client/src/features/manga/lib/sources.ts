import type { MangaRepositoryInfo, MangaSource } from '@bookorbit/types'
import { i18n } from '@/i18n'
import { formatLanguageName } from '@/i18n/formatters'

/** Suwayomi's own code for a source that carries titles in several languages. */
const MULTIPLE_LANGUAGES = 'all'

/** One source as a reader picks it. The same source can be installed from two repositories. */
export interface MangaSourceOption {
  key: string
  repositoryId: number
  repositoryName: string
  source: MangaSource
}

export interface MangaSourceGroup {
  repositoryId: number
  repositoryName: string
  options: MangaSourceOption[]
}

export interface MangaLanguage {
  code: string
  label: string
}

export function sourceKey(repositoryId: number, sourceId: string): string {
  return `${repositoryId}:${sourceId}`
}

export function mangaLanguageLabel(code: string): string {
  return code === MULTIPLE_LANGUAGES ? i18n.global.t('mangaCatalog.sources.multipleLanguages') : formatLanguageName(code)
}

/** The reader's own language first, then sources in several languages, then the rest by name. */
function languageRank(code: string): number {
  const own = i18n.global.locale.value.split('-')[0]
  if (code.split('-')[0] === own) return 0
  return code === MULTIPLE_LANGUAGES ? 1 : 2
}

function compareLanguages(a: string, b: string): number {
  return languageRank(a) - languageRank(b) || mangaLanguageLabel(a).localeCompare(mangaLanguageLabel(b), i18n.global.locale.value)
}

/** Every source in the order the chooser lists them: by repository, then language, then name. */
export function sourceOptions(repositories: readonly MangaRepositoryInfo[]): MangaSourceOption[] {
  return repositories.flatMap((repository) =>
    [...repository.sources]
      .sort((a, b) => compareLanguages(a.lang, b.lang) || a.name.localeCompare(b.name, i18n.global.locale.value))
      .map((source) => ({
        key: sourceKey(repository.id, source.id),
        repositoryId: repository.id,
        repositoryName: repository.name,
        source,
      })),
  )
}

export function sourceLanguages(sources: readonly MangaSource[]): MangaLanguage[] {
  return [...new Set(sources.map((source) => source.lang))].sort(compareLanguages).map((code) => ({ code, label: mangaLanguageLabel(code) }))
}

/** Every word has to match somewhere, so "dex french" narrows by name and language together. */
export function filterSources(options: readonly MangaSourceOption[], query: string, language: string): MangaSourceOption[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return options.filter(({ source, repositoryName }) => {
    if (language && source.lang !== language) return false
    if (!words.length) return true
    const text = `${source.name} ${mangaLanguageLabel(source.lang)} ${source.lang} ${repositoryName}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

export function groupSources(options: readonly MangaSourceOption[]): MangaSourceGroup[] {
  const groups = new Map<number, MangaSourceGroup>()
  for (const option of options) {
    const group = groups.get(option.repositoryId)
    if (group) group.options.push(option)
    else groups.set(option.repositoryId, { repositoryId: option.repositoryId, repositoryName: option.repositoryName, options: [option] })
  }
  return [...groups.values()]
}
