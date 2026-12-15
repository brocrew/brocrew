import Database from 'better-sqlite3'
import { type MessagePort, workerData } from 'node:worker_threads'

const gate = new Int32Array(workerData.gate as SharedArrayBuffer)
const signals = workerData.signals as MessagePort
const closing = workerData.closing === undefined ? undefined : new Int32Array(workerData.closing)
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
    while (Atomics.load(gate, 0) === 0 && (closing === undefined || Atomics.load(closing, 0) === 0))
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
