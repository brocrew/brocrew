export class RecordWriteFailed extends Error {
  /** `said` replaces the general line where this write's failure means something the person acts on. */
  constructor(
    cause: unknown,
    said = 'This conversation could not save the change: ' + String(cause),
  ) {
    super(said, { cause })
    this.name = 'RecordWriteFailed'
  }
}

/** Whether there was no room or no way to write just then, so that the same write can go in later. */
export function canBeWrittenLater({ cause }: RecordWriteFailed): boolean {
  const code = (cause as { code?: unknown } | null)?.code
  return (
    typeof code === 'string' &&
    /^SQLITE_(FULL|IOERR|BUSY|LOCKED|READONLY|CANTOPEN|NOMEM)/.test(code)
  )
}
