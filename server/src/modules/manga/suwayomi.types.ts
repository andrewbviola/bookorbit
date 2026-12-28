export type SuwayomiTarget = {
  baseUrl: string;
  /** The whole `Authorization` header value, already decrypted. Never log it. */
  authorization: string | null;
  allowPrivateAddress: boolean;
};

export type SuwayomiBrowseMode = 'popular' | 'latest' | 'search';

export type SuwayomiTitle = {
  id: number;
  sourceId: string;
  title: string;
  author: string | null;
  artist: string | null;
  description: string | null;
  genres: string[];
  status: string;
  hasCover: boolean;
};

export type SuwayomiBrowsePage = { items: SuwayomiTitle[]; hasNextPage: boolean };

export type SuwayomiChapter = {
  id: number;
  name: string;
  /** Negative when Suwayomi could not read a number from the chapter's name. */
  number: number;
  scanlator: string | null;
  sourceOrder: number;
  /** 0 until the chapter's pages have been listed once. */
  pageCount: number;
};

export type SuwayomiDetails = { title: SuwayomiTitle; chapters: SuwayomiChapter[] };

export type SuwayomiImage = { data: Buffer; contentType: string };
