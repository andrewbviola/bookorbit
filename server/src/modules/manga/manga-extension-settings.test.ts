import { describe, expect, it } from 'vitest';
import { normalizeExtensionSettingsEntry, resolveEffectiveSourceSettings } from './manga-extension-settings';

describe('manga-extension-settings', () => {
  it('merges repository defaults with per-extension overrides', () => {
    const repo = {
      adminOnly: false,
      libraryName: null,
      hideFromRecents: false,
      extensionSettings: {
        'eu.kanade.tachiyomi.extension.en.adult': {
          adminOnly: true,
          libraryName: '18+ Manga',
          hideFromRecents: true,
        },
      },
    };

    expect(resolveEffectiveSourceSettings(repo, { pkgName: 'eu.kanade.tachiyomi.extension.en.allanime' })).toEqual({
      adminOnly: false,
      libraryName: null,
      hideFromRecents: false,
    });

    expect(resolveEffectiveSourceSettings(repo, { pkgName: 'eu.kanade.tachiyomi.extension.en.adult' })).toEqual({
      adminOnly: true,
      libraryName: '18+ Manga',
      hideFromRecents: true,
    });
  });

  it('keeps hideFromRecents false when no separate library is configured', () => {
    expect(normalizeExtensionSettingsEntry({ adminOnly: false, libraryName: '   ', hideFromRecents: true })).toBeNull();
    expect(normalizeExtensionSettingsEntry({ adminOnly: true, libraryName: '', hideFromRecents: true })).toEqual({ adminOnly: true });
    expect(normalizeExtensionSettingsEntry({ adminOnly: true, libraryName: ' 18+ Manga ', hideFromRecents: true })).toEqual({
      adminOnly: true,
      libraryName: '18+ Manga',
      hideFromRecents: true,
    });
  });
});
