/** A count and what it counts, in the plural unless it is one: `1 item`, `2 items`. */
export function counted(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? '' : 's'}`
}
