export interface MangaExtensionSettings {
  adminOnly?: boolean;
  libraryName?: string | null;
  hideFromRecents?: boolean;
}

export interface UpdateMangaExtensionSettings extends MangaExtensionSettings {
  pkgName: string;
}

/** Suwayomi source IDs are signed 64-bit values and must stay strings in JavaScript. */
export interface MangaSource {
  id: string;
  name: string;
  lang: string;
  supportsLatest: boolean;
  nsfw: boolean;
  pkgName?: string;
}

export interface MangaExtension {
  pkgName: string;
  name: string;
  lang: string;
  installed: boolean;
  nsfw: boolean;
  sources: MangaSource[];
  settings?: MangaExtensionSettings;
}

export interface MangaRepositoryInfo {
  id: number;
  name: string;
  sources: MangaSource[];
}

export interface MangaRepositoryAdmin extends MangaRepositoryInfo {
  baseUrl: string;
  indexUrl: string;
  hasAuthorization: boolean;
  allowPrivateAddress: boolean;
  enabled: boolean;
  adminOnly: boolean;
  libraryName: string | null;
  hideFromRecents: boolean;
  extensionSettings?: Record<string, MangaExtensionSettings>;
}

export interface CreateMangaRepository {
  name: string;
  baseUrl: string;
  indexUrl: string;
  authorization?: string;
  allowPrivateAddress?: boolean;
  enabled?: boolean;
  adminOnly?: boolean;
  libraryName?: string | null;
  hideFromRecents?: boolean;
}

export interface UpdateMangaRepository {
  name?: string;
  enabled?: boolean;
  /** Omit to keep the saved header. Use an empty string to remove it. */
  authorization?: string;
  allowPrivateAddress?: boolean;
  adminOnly?: boolean;
  /** Omit to keep current setting. Use an empty string or null to use the main manga library. */
  libraryName?: string | null;
  hideFromRecents?: boolean;
}

export interface MangaExtensionPage {
  items: MangaExtension[];
  total: number;
}

export type MangaBrowseMode = "popular" | "latest" | "search";

export type MangaSplitMode = "single" | "volumes";

export interface AddMangaTitleOptions {
  splitMode?: MangaSplitMode;
  chaptersPerVolume?: number;
  download?: boolean;
}

export type MangaDownloadState = "idle" | "queued" | "downloading" | "completed" | "failed";

export interface MangaDownloadStatus {
  bookId: number;
  state: MangaDownloadState;
  cachedChapters: number;
  totalChapters: number;
  cachedPages: number;
  cachedBytes: number;
  currentChapterOrdinal: number | null;
  currentChapterName: string | null;
  lastError: string | null;
}

export interface MangaTitle {
  id: number;
  sourceId: string;
  title: string;
  author: string | null;
  artist: string | null;
  description: string | null;
  genres: string[];
  status: string;
  hasCover: boolean;
  bookId: number | null;
  seriesId?: number | null;
}

export interface MangaBrowsePage {
  items: MangaTitle[];
  hasNextPage: boolean;
}

export interface MangaTitleDetail extends MangaTitle {
  chapterCount: number;
}

export interface MangaBook {
  bookId: number;
  fileId: number;
  libraryId: number;
  repositoryId: number | null;
  repositoryName: string;
  sourceId: string;
  sourceName: string;
  mangaId: number;
  chapterCount: number;
  splitMode?: MangaSplitMode;
  chaptersPerVolume?: number | null;
  volumeIndex?: number;
  volumeCount?: number;
  volumeLabel?: string | null;
  seriesId?: number | null;
  available: boolean;
  currentChapter?: Pick<MangaChapter, "id" | "ordinal">;
  download?: MangaDownloadStatus;
  refreshedAt: string;
}

export interface MangaRefreshResult extends MangaBook {
  addedChapters?: number;
  addedVolumes?: number;
}

export interface MangaChapter {
  id: number;
  /** Zero-based position in reading order. */
  ordinal: number;
  name: string;
  number: number;
  scanlator: string | null;
  pageCount: number | null;
}

export interface MangaChapterPage {
  items: MangaChapter[];
  total: number;
}

export interface MangaReaderChapter extends MangaChapter {
  pageCount: number;
  chapterCount: number;
  previousChapterId: number | null;
  nextChapterId: number | null;
  /** Zero-based offset once all earlier chapter lengths are known. */
  startPage: number | null;
}
