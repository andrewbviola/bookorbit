import type { MangaExtension, MangaSource } from '@bookorbit/types';

import { isRecord } from './suwayomi.transport';
import type { SuwayomiChapter, SuwayomiTitle } from './suwayomi.types';

const MAX_LABEL_LENGTH = 1_000;
const MAX_DESCRIPTION_LENGTH = 20_000;
const MAX_GENRES = 100;
const MAX_GENRE_LENGTH = 100;
const MAX_SOURCES_PER_EXTENSION = 500;
const MAX_INT32 = 2_147_483_647;

export function isEntityId(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0 && (value as number) <= MAX_INT32;
}

/** Signed 64-bit, so it stays a string: a number would round it to a different source. */
export function isSourceId(value: unknown): value is string {
  return typeof value === 'string' && /^-?\d{1,19}$/.test(value) && BigInt.asIntN(64, BigInt(value)) === BigInt(value);
}

export function isPackageName(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 255 && /^[A-Za-z]\w*(\.[A-Za-z]\w*)+$/.test(value);
}

export function parseTitle(value: unknown): SuwayomiTitle | null {
  if (!isRecord(value) || !isEntityId(value.id) || !isSourceId(value.sourceId)) return null;
  const title = text(value.title, MAX_LABEL_LENGTH);
  if (!title) return null;
  return {
    id: value.id,
    sourceId: value.sourceId,
    title,
    author: text(value.author, MAX_LABEL_LENGTH),
    artist: text(value.artist, MAX_LABEL_LENGTH),
    description: text(value.description, MAX_DESCRIPTION_LENGTH),
    genres: parseGenres(value.genre),
    status: typeof value.status === 'string' && /^[A-Z_]{1,40}$/.test(value.status) ? value.status : 'UNKNOWN',
    hasCover: typeof value.thumbnailUrl === 'string' && value.thumbnailUrl !== '',
  };
}

export function parseChapter(value: unknown): SuwayomiChapter | null {
  if (!isRecord(value) || !isEntityId(value.id)) return null;
  const { chapterNumber, sourceOrder, pageCount } = value;
  if (typeof chapterNumber !== 'number' || !Number.isFinite(chapterNumber) || !Number.isSafeInteger(sourceOrder)) return null;
  return {
    id: value.id,
    name: text(value.name, MAX_LABEL_LENGTH) ?? `Chapter ${chapterNumber}`,
    number: chapterNumber,
    scanlator: text(value.scanlator, MAX_LABEL_LENGTH),
    sourceOrder: sourceOrder as number,
    pageCount: isEntityId(pageCount) ? pageCount : 0,
  };
}

export function parseExtension(value: unknown): MangaExtension | null {
  if (!isRecord(value) || !isPackageName(value.pkgName)) return null;
  const installed = value.isInstalled === true;
  const nodes = installed && isRecord(value.source) && Array.isArray(value.source.nodes) ? value.source.nodes : [];
  return {
    pkgName: value.pkgName,
    name: text(value.name, MAX_LABEL_LENGTH) ?? value.pkgName,
    lang: text(value.lang, 32) ?? 'all',
    installed,
    nsfw: isNsfw(value),
    sources: nodes
      .slice(0, MAX_SOURCES_PER_EXTENSION)
      .map(parseSource)
      .filter((source) => source !== null),
  };
}

function parseSource(value: unknown): MangaSource | null {
  if (!isRecord(value) || !isSourceId(value.id)) return null;
  return {
    id: value.id,
    name: text(value.name, MAX_LABEL_LENGTH) ?? value.id,
    lang: text(value.lang, 32) ?? 'all',
    supportsLatest: value.supportsLatest === true,
    nsfw: isNsfw(value),
  };
}

/** `contentWarning` replaced `isNsfw`; anything but an explicit all-clear counts as a warning. */
function isNsfw(value: Record<string, unknown>): boolean {
  return value.contentWarning === undefined ? value.isNsfw !== false : value.contentWarning !== 'SAFE';
}

function parseGenres(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const genres = value
    .slice(0, MAX_GENRES)
    .map((genre) => text(genre, MAX_GENRE_LENGTH))
    .filter((genre) => genre !== null);
  return [...new Set(genres)];
}

/** PostgreSQL refuses a NUL in text, and a scraped page can hold one. */
function text(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') return null;
  return value.replaceAll('\0', '').trim().slice(0, maxLength) || null;
}
