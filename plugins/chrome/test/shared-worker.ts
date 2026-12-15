// Spawned only by shared-races.test.ts, with explicitly fictional roots.
import fs from 'node:fs'
import path from 'node:path'
import { writeAtomicallySync } from '../../shared/atomic-file.js'
import { createSharedProfileStore } from '../src/profiles/sharedStore.js'
import { identity, withSharedLock } from '../src/profiles/sharedLock.js'
const [command, home, shared, id, barrier, boundary] = process.argv.slice(2)
const pause = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5)
if (command === 'lock-crash') {
  const owner = identity()
  fs.mkdirSync(
    path.join(
      shared,
      'registry.lock',
      `${owner.pid}.${Buffer.from(owner.birth).toString('base64url')}.11111111-1111-4111-8111-111111111111`,
    ),
  )
  process.stderr.write('fictional lock crash\n')
  process.exit(42)
}
if (command === 'hold') {
  // Holds the registry lock longer than any flat wait, then dies without releasing it.
  withSharedLock(shared, identity(), () => {
    fs.writeFileSync(`${barrier}.${id}.ready`, '')
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2500)
    process.exit(0)
  })
}
if (command === 'enter') {
  withSharedLock(shared, identity(), () => process.stdout.write('entered\n'))
  process.exit(0)
}
fs.mkdirSync(home, { recursive: true })
const store = createSharedProfileStore({
  home,
  shared,
  workspaceId: id,
  workspaceLabel: id,
  chromeState: () => 'ended',
  migrationApproved: command === 'crash',
  checkpoint: (phase) => {
    if (phase === boundary) process.exit(42)
  },
})
if (command === 'flags') {
  await new Promise<void>((resolve) => {
    process.once('message', () => resolve())
    process.send!('ready')
  })
  process.disconnect!()
} else {
  fs.writeFileSync(`${barrier}.${id}.${process.pid}.ready`, '')
  fs.writeFileSync(`${barrier}.${id}.ready`, '')
  while (!fs.existsSync(`${barrier}.go`)) pause()
}
try {
  if (command === 'lease') {
    const lease = store.shared.acquire('fern')
    writeAtomicallySync(`${barrier}.${id}.result`, 'acquired')
    process.stdout.write('acquired\n')
    while (!fs.existsSync(`${barrier}.release`)) pause()
    lease.release()
  } else if (command === 'delete') {
    await store.shared.remove('fern', store.shared.confirmation('fern'))
    process.stdout.write('deleted\n')
  } else if (command === 'migrate') {
    // Start migration simultaneously, after both process owners are alive.
    createSharedProfileStore({
      home,
      shared,
      workspaceId: id,
      workspaceLabel: id,
      chromeState: () => 'ended',
      migrationApproved: true,
    })
    process.stdout.write('migrated\n')
  } else if (command === 'flags') {
    for (let i = 0; i < 5; i++) store.setFlags('fern', { enabled: true })
    process.stdout.write('updated\n')
  }
} catch (e) {
  writeAtomicallySync(`${barrier}.${id}.result`, 'refused')
  process.stdout.write(`refused:${e instanceof Error ? e.message : 'unknown'}\n`)
}
