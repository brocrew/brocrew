/** Only the index calculation; each strip owns its eligible tabs, keys and effects. */
export function tabDestination(key: string, at: number, count: number): number | null {
  const last = count - 1
  switch (key) {
    case 'ArrowRight':
      return (at + 1) % count
    case 'ArrowLeft':
      return (at + count - 1) % count
    case 'Home':
      return 0
    case 'End':
      return last
    default:
      return null
  }
}
