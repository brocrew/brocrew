// Bundled by the gate's pinned native esbuild and run after the app has quit, or just before it quits.
// It sends the one bounded `stop-if-idle` request that the app itself and the packaged service
// smoke use, over the private owner socket of the gate's own scratch plugin root. Nothing else.
import { SupervisorStorage } from '../../../apps/desktop/src/main/plugins/supervisor/storage'
import { supervisorRequest } from '../../../apps/desktop/src/main/plugins/supervisor/client'

async function main(root: string, workspace: string) {
  const storage = new SupervisorStorage(root, [workspace], false)
  try {
    const record = storage.read()
    if (!record) return { running: false as const }
    // As the app does: the reply must carry a boolean, or it is not an answer.
    const reply = (await supervisorRequest(storage, record, { kind: 'stop-if-idle' })) as {
      stopping?: unknown
    } | null
    if (typeof reply?.stopping !== 'boolean') throw new Error('not an answer')
    return { running: true as const, stopping: reply.stopping }
  } finally {
    storage.close()
  }
}
const [root, workspace] = process.argv.slice(2)
main(root!, workspace!).then(
  (result) => console.log(JSON.stringify(result)),
  (error) => console.log(JSON.stringify({ error: error?.code ?? 'failed' })),
)
