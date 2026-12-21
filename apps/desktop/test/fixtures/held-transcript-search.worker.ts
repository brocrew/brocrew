import Database from 'better-sqlite3'
import { type MessagePort, parentPort, workerData } from 'node:worker_threads'

const gate = new Int32Array(workerData.gate as SharedArrayBuffer)
const signals = workerData.signals as MessagePort
let cancellation = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT))
parentPort?.on('message', (message: { type?: string; cancellation?: SharedArrayBuffer }) => {
  if (message.type === 'read' && message.cancellation !== undefined)
    cancellation = new Int32Array(message.cancellation)
})
delete workerData.gate
delete workerData.signals

const register = Database.prototype.function
Database.prototype.function = function (
  this: Database.Database,
  name: string,
  options: Database.RegistrationOptions,
  fn?: (text: unknown) => unknown,
) {
  if (fn === undefined || name !== 'fold_for_search') {
    return Reflect.apply(register, this, fn === undefined ? [name, options] : [name, options, fn])
  }
  return register.call(this, name, options, (text: unknown) => {
    if (Atomics.load(gate, 0) !== 0) return fn(text)
    signals.postMessage('searching')
    while (Atomics.load(gate, 0) === 0 && Atomics.load(cancellation, 0) === 0)
      Atomics.wait(gate, 0, 0, 20)
    try {
      return fn(text)
    } catch (error) {
      signals.postMessage('unwound')
      throw error
    }
  })
} as typeof Database.prototype.function

void import('../../src/main/db/past-work-search.worker')
