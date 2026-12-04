/** The facts the drawer and the panel take inside `fromPane`. */
const FROM_THE_PANE = new Set([
  'shown',
  'ownWait',
  'providerLimit',
  'titleHistory',
  'taskPageSource',
  'canOpenDocument',
  'canStopBackgroundWork',
  'onStopBackgroundWork',
  'onOpenRun',
  'compaction',
  'canOpenInputs',
  'facets',
  'agentState',
  'named',
  'pickModel',
  'fixed',
  'recorded',
  'approvalSaving',
])

/**
 * Props for the drawer or the panel: the pane's facts, named flat by a test, are placed in
 * `fromPane`, and a `fromPane` the test gives lies over them.
 */
export function withPaneFacts(flat: Record<string, unknown>): Record<string, unknown> {
  const props: Record<string, unknown> = {}
  const facts: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(flat)) {
    if (FROM_THE_PANE.has(name)) facts[name] = value
    else if (name !== 'fromPane') props[name] = value
  }
  return { ...props, fromPane: { ...facts, ...(flat.fromPane as object | undefined) } }
}
