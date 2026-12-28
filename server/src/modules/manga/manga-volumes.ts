import type { SuwayomiChapter } from './suwayomi.types';

export const DEFAULT_CHAPTERS_PER_VOLUME = 10;
export const MIN_CHAPTERS_PER_VOLUME = 1;
export const MAX_CHAPTERS_PER_VOLUME = 200;

export interface MangaVolumePlan {
  volumeIndex: number;
  seriesIndex: string;
  volumeLabel: string;
  bookTitle: string;
  chapters: SuwayomiChapter[];
}

export interface ExistingMangaVolume {
  bookId: number;
  fileId: number;
  volumeIndex: number;
  volumeLabel: string | null;
  seriesIndex: string | null;
  chapterCount: number;
}

export interface VolumeAdditionPlan {
  appendTo: Map<number, SuwayomiChapter[]>;
  newVolumes: MangaVolumePlan[];
}

const EXPLICIT_VOLUME_RE = /\b(?:vol(?:ume)?\.?|tome|band)\s*0*(\d+(?:\.\d+)?)\b/i;
const LEADING_V_VOLUME_RE = /^\s*v\.?\s*0*(\d+(?:\.\d+)?)(?=\s*(?:ch|c\.|c(?=\d)|#|[-:./]|\s+\d))/i;
const SERIES_INDEX_RE = /^[0-9]+(?:\.[0-9]+)?$/;

function normalizeNumberString(raw: string): string | null {
  const trimmed = raw.trim();
  if (!SERIES_INDEX_RE.test(trimmed)) return null;
  const [whole, frac] = trimmed.split('.');
  const cleanWhole = whole.replace(/^0+(?=\d)/, '') || '0';
  const normalized = frac !== undefined ? `${cleanWhole}.${frac}` : cleanWhole;
  return normalized.length <= 20 ? normalized : null;
}

/** Extracts a volume number from a manga chapter title (e.g. "Vol. 2 Ch. 11" -> "2"), or null if absent. */
export function parseChapterVolume(name: string): string | null {
  const match = EXPLICIT_VOLUME_RE.exec(name) ?? LEADING_V_VOLUME_RE.exec(name);
  if (!match?.[1]) return null;
  return normalizeNumberString(match[1]);
}

export function formatMangaVolumeTitle(mangaTitle: string, volumeLabel: string): string {
  const suffix = ` - ${volumeLabel}`;
  const maxBase = Math.max(1, 1000 - suffix.length);
  return `${mangaTitle.slice(0, maxBase)}${suffix}`;
}

function nextNumericSeriesIndex(used: Set<string>, floorStart = 1): string {
  let candidate = Math.max(1, floorStart);
  while (used.has(String(candidate))) candidate++;
  const value = String(candidate);
  used.add(value);
  return value;
}

function highestIntegerPart(indices: Iterable<string>): number {
  let max = 0;
  for (const idx of indices) {
    const n = Math.floor(Number(idx));
    if (Number.isFinite(n) && n > max) max = n;
  }
  return max;
}

export function normalizeChaptersPerVolume(value?: number | null): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) return DEFAULT_CHAPTERS_PER_VOLUME;
  return Math.min(MAX_CHAPTERS_PER_VOLUME, Math.max(MIN_CHAPTERS_PER_VOLUME, value));
}

/**
 * Groups ordered manga chapters into volume plans.
 * Uses volume numbers parsed from chapter names when present, and falls back to fixed-size chunks
 * of `chaptersPerVolume` chapters for unlabeled chapters.
 */
export function groupChaptersIntoVolumes(
  mangaTitle: string,
  chapters: SuwayomiChapter[],
  chaptersPerVolume = DEFAULT_CHAPTERS_PER_VOLUME,
): MangaVolumePlan[] {
  const chunkSize = normalizeChaptersPerVolume(chaptersPerVolume);
  type Bucket = { parsedKey: string | null; chapters: SuwayomiChapter[] };
  const buckets: Bucket[] = [];
  const byParsedKey = new Map<string, Bucket>();

  for (const chapter of chapters) {
    const parsed = parseChapterVolume(chapter.name);
    if (parsed !== null) {
      let bucket = byParsedKey.get(parsed);
      if (!bucket) {
        bucket = { parsedKey: parsed, chapters: [] };
        byParsedKey.set(parsed, bucket);
        buckets.push(bucket);
      }
      bucket.chapters.push(chapter);
      continue;
    }

    const last = buckets[buckets.length - 1];
    if (last && last.parsedKey === null && last.chapters.length < chunkSize) {
      last.chapters.push(chapter);
    } else {
      buckets.push({ parsedKey: null, chapters: [chapter] });
    }
  }

  const usedSeriesIndices = new Set<string>();
  for (const bucket of buckets) {
    if (bucket.parsedKey !== null) usedSeriesIndices.add(bucket.parsedKey);
  }

  let runningFloor = 1;
  return buckets.map((bucket, idx) => {
    let seriesIndex: string;
    if (bucket.parsedKey !== null) {
      seriesIndex = bucket.parsedKey;
      const numeric = Math.floor(Number(seriesIndex));
      if (Number.isFinite(numeric) && numeric + 1 > runningFloor) runningFloor = numeric + 1;
    } else {
      seriesIndex = nextNumericSeriesIndex(usedSeriesIndices, runningFloor);
      runningFloor = Number(seriesIndex) + 1;
    }
    const volumeLabel = `Vol. ${seriesIndex}`;
    return {
      volumeIndex: idx + 1,
      seriesIndex,
      volumeLabel,
      bookTitle: formatMangaVolumeTitle(mangaTitle, volumeLabel),
      chapters: bucket.chapters,
    };
  });
}

/**
 * Assigns newly discovered chapters to existing manga volumes (when a parsed volume matches or the
 * trailing volume still has room) and plans any brand-new volumes needed for overflow or new volume labels.
 */
export function planVolumeAdditions(
  existingVolumes: ExistingMangaVolume[],
  newChapters: SuwayomiChapter[],
  mangaTitle: string,
  chaptersPerVolume = DEFAULT_CHAPTERS_PER_VOLUME,
): VolumeAdditionPlan {
  const chunkSize = normalizeChaptersPerVolume(chaptersPerVolume);
  const appendTo = new Map<number, SuwayomiChapter[]>();
  const newVolumes: MangaVolumePlan[] = [];
  if (!newChapters.length) return { appendTo, newVolumes };

  const orderedExisting = [...existingVolumes].sort((a, b) => a.volumeIndex - b.volumeIndex);
  const existingBySeriesIndex = new Map<string, ExistingMangaVolume>();
  const usedSeriesIndices = new Set<string>();
  let nextVolumeIndex = 1;
  for (const vol of orderedExisting) {
    if (vol.volumeIndex >= nextVolumeIndex) nextVolumeIndex = vol.volumeIndex + 1;
    const key = vol.seriesIndex ?? parseChapterVolume(vol.volumeLabel ?? '') ?? String(vol.volumeIndex);
    existingBySeriesIndex.set(key, vol);
    usedSeriesIndices.add(key);
  }

  const newByParsedKey = new Map<string, MangaVolumePlan>();
  const lastExisting = orderedExisting[orderedExisting.length - 1] ?? null;
  let nextChunkFloor = Math.max(1, highestIntegerPart(usedSeriesIndices) + 1);

  const queueAppend = (bookId: number, chapter: SuwayomiChapter) => {
    const list = appendTo.get(bookId) ?? [];
    list.push(chapter);
    appendTo.set(bookId, list);
  };

  for (const chapter of newChapters) {
    const parsed = parseChapterVolume(chapter.name);
    if (parsed !== null) {
      const existing = existingBySeriesIndex.get(parsed);
      if (existing) {
        queueAppend(existing.bookId, chapter);
        continue;
      }
      let planned = newByParsedKey.get(parsed);
      if (!planned) {
        usedSeriesIndices.add(parsed);
        const volumeLabel = `Vol. ${parsed}`;
        planned = {
          volumeIndex: nextVolumeIndex++,
          seriesIndex: parsed,
          volumeLabel,
          bookTitle: formatMangaVolumeTitle(mangaTitle, volumeLabel),
          chapters: [],
        };
        const numeric = Math.floor(Number(parsed));
        if (Number.isFinite(numeric) && numeric + 1 > nextChunkFloor) nextChunkFloor = numeric + 1;
        newByParsedKey.set(parsed, planned);
        newVolumes.push(planned);
      }
      planned.chapters.push(chapter);
      continue;
    }

    // Unlabeled chapter: fill the trailing existing volume if no new volumes have been opened yet and it has room.
    if (newVolumes.length === 0 && lastExisting) {
      const pendingCount = appendTo.get(lastExisting.bookId)?.length ?? 0;
      if (lastExisting.chapterCount + pendingCount < chunkSize) {
        queueAppend(lastExisting.bookId, chapter);
        continue;
      }
    }

    const lastNew = newVolumes[newVolumes.length - 1];
    if (lastNew && !newByParsedKey.has(lastNew.seriesIndex) && lastNew.chapters.length < chunkSize) {
      lastNew.chapters.push(chapter);
      continue;
    }

    const seriesIndex = nextNumericSeriesIndex(usedSeriesIndices, nextChunkFloor);
    nextChunkFloor = Number(seriesIndex) + 1;
    const volumeLabel = `Vol. ${seriesIndex}`;
    newVolumes.push({
      volumeIndex: nextVolumeIndex++,
      seriesIndex,
      volumeLabel,
      bookTitle: formatMangaVolumeTitle(mangaTitle, volumeLabel),
      chapters: [chapter],
    });
  }

  return { appendTo, newVolumes };
}
