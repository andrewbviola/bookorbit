/** The source a reader last browsed, kept in this browser so the page opens where they left it. */
function storageKey(userId: number): string {
  return `bookorbit:manga-source:${userId}`
}

export function rememberedSource(userId: number | undefined): string | null {
  if (userId === undefined) return null
  try {
    return localStorage.getItem(storageKey(userId))
  } catch {
    return null
  }
}

export function rememberSource(userId: number | undefined, key: string): void {
  if (userId === undefined) return
  try {
    localStorage.setItem(storageKey(userId), key)
  } catch {
    // Without storage the page opens on the source chooser.
  }
}
