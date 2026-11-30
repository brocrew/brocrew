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
