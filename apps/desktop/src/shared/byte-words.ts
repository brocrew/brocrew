/** A file's size, as the window says it: bytes, then whole KB, then MB to one decimal. */
export function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}

/** Disk space, in decimal units: whole MB (at least 1), then GB to one decimal. */
export function inWords(bytes: number): string {
  if (bytes <= 0) return '0 MB'
  return bytes >= 1e9
    ? `${(bytes / 1e9).toFixed(1)} GB`
    : `${String(Math.max(1, Math.round(bytes / 1e6)))} MB`
}
