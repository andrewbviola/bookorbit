import type { MangaExtensionSettings, MangaSource } from '@bookorbit/types';

export interface EffectiveMangaSourceSettings {
  adminOnly: boolean;
  libraryName: string | null;
  hideFromRecents: boolean;
}

export interface MangaRepositoryPolicyRow {
  adminOnly: boolean;
  libraryName: string | null;
  hideFromRecents: boolean;
  extensionSettings?: Record<string, MangaExtensionSettings> | null;
}

export function normalizeMangaLibraryName(value?: string | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function resolveEffectiveSourceSettings(
  repository: MangaRepositoryPolicyRow,
  source?: Pick<MangaSource, 'pkgName'> | null,
): EffectiveMangaSourceSettings {
  const extension = source?.pkgName ? repository.extensionSettings?.[source.pkgName] : undefined;
  const adminOnly = repository.adminOnly || extension?.adminOnly === true;
  const extLibraryName = normalizeMangaLibraryName(extension?.libraryName);
  const repoLibraryName = normalizeMangaLibraryName(repository.libraryName);
  const libraryName = extLibraryName ?? repoLibraryName;
  const hideFromRecents = libraryName
    ? extLibraryName
      ? extension?.hideFromRecents === true
      : (extension?.hideFromRecents ?? repository.hideFromRecents)
    : false;
  return { adminOnly, libraryName, hideFromRecents };
}

export function normalizeExtensionSettingsEntry(input: MangaExtensionSettings): MangaExtensionSettings | null {
  const adminOnly = input.adminOnly === true;
  const libraryName = normalizeMangaLibraryName(input.libraryName);
  const hideFromRecents = libraryName ? input.hideFromRecents === true : false;
  if (!adminOnly && !libraryName && !hideFromRecents) return null;
  return {
    ...(adminOnly ? { adminOnly: true } : {}),
    ...(libraryName ? { libraryName } : {}),
    ...(hideFromRecents ? { hideFromRecents: true } : {}),
  };
}
