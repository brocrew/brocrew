import { Worker } from 'node:worker_threads'
import { WindowWorkerReader } from '../../src/main/db/window-worker-reader'
import { bundleAWorker } from './bundle-a-worker'

/**
 * Bundles the window reader's worker into `outDir/fileName`, starts it on the database `file` and
 * wraps it in the reader main uses. The caller closes the reader. Apart from the bundler, which a
 * script run by bare node also loads, so this file may import the app's own source.
 */
export async function startAWindowReader(
  file: string,
  outDir: string,
  fileName: string,
): Promise<WindowWorkerReader> {
  const bundle = await bundleAWorker('src/main/db/window-reader.worker.ts', outDir, fileName)
  return new WindowWorkerReader(new Worker(bundle, { workerData: { file } }))
}
