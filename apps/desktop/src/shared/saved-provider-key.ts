/** A saved key and when it was saved, when that is recorded. */
export interface SavedProviderKey {
  readonly key: string
  readonly setAt: number | null
}
