/** `GET /cbz/files/:fileId/pages`: how many readable pages a CBZ, CBR or CB7 file has. */
export interface ComicPageCountResponse {
  manga?: import("./manga").MangaReaderChapter;
  pageCount: number;
}
