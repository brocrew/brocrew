import type { RuntimeHost } from './runtime-host'

export function startRuntimeMaintenance(host: RuntimeHost): void {
  startRederive(host)
  startTitlingTheOlderFiles(host)
  startRecordingWhatTheOlderOnesRan(host)
}

function startRecordingWhatTheOlderOnesRan(runtimeHost: RuntimeHost): void {
  void runtimeHost
    .recordWhatTheOlderOnesRan()
    .then(({ recorded, noRecordLeft }) => {
      if (recorded > 0) console.info(`recorded the model of ${recorded} older conversation(s)`)
      if (noRecordLeft > 0) {
        console.info(
          `${noRecordLeft} older conversation(s) have no transcript left that names a model`,
        )
      }
    })
    .catch((error: unknown) => {
      console.warn('recording what the older conversations ran failed:', error)
    })
}

function startTitlingTheOlderFiles(runtimeHost: RuntimeHost): void {
  void runtimeHost
    .titleTheOlderFiles()
    .then(({ titled, retitled }) => {
      if (titled > 0) console.info(`titled ${titled} file(s) kept before titles were taken`)
      if (retitled > 0) {
        console.info(`titled again ${retitled} file(s) an older reader had titled`)
      }
    })
    .catch((error: unknown) => {
      console.warn('titling the files kept before titles were taken failed:', error)
    })
}

function startRederive(runtimeHost: RuntimeHost): void {
  const sessionId = process.env['BROBOT_REDERIVE']
  if (sessionId === undefined || sessionId === '') return
  void runtimeHost
    .rebuildLedger(sessionId)
    .then((result) => {
      console.info(
        `re-derive ${sessionId}: ${result.outcome}` +
          (result.status ? ` (now ${result.status.derived ?? 'not derived'})` : ''),
      )
    })
    .catch((error: unknown) => {
      console.warn('re-derive failed:', error)
    })
}
