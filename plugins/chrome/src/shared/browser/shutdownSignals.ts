export type ShutdownSignal = 'SIGTERM' | 'SIGINT' | 'SIGBREAK'
export interface ShutdownDeps {
  closeAll: () => Promise<void>
  exit?: (code: number) => void
  on?: (signal: ShutdownSignal, handler: () => void) => void
  off?: (signal: ShutdownSignal, handler: () => void) => void
  platform?: NodeJS.Platform
}
// A browser writes its recent data (sign-ins, storage) only when it closes, so this exits only
// once every close has settled. The guardian bounds the wait and ends what is left after it.
export function installShutdownSignals(deps: ShutdownDeps): () => void {
  const exit = deps.exit ?? ((code: number) => process.exit(code))
  const on = deps.on ?? ((s, h) => process.on(s, h))
  const off = deps.off ?? ((s, h) => process.off(s, h))
  let shuttingDown = false
  const handle = (code: number) => () => {
    if (shuttingDown) {
      exit(code)
      return
    }
    shuttingDown = true
    void deps
      .closeAll()
      .catch(() => undefined)
      .then(() => exit(code))
  }
  const onTerm = handle(143)
  const onInt = handle(130)
  const onBreak = handle(149)
  const windows = (deps.platform ?? process.platform) === 'win32'
  on('SIGTERM', onTerm)
  on('SIGINT', onInt)
  if (windows) on('SIGBREAK', onBreak)
  return () => {
    off('SIGTERM', onTerm)
    off('SIGINT', onInt)
    if (windows) off('SIGBREAK', onBreak)
  }
}
