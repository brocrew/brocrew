import SupervisorDatabase from '../../src/main/plugins/supervisor/sqlite-adapter'

// The supervisor's side of the owner lock, in its own process as in the app: `hold` takes the
// lock and keeps it until a line arrives on stdin; `try` reports whether it could take it. Opening
// sets the journal mode, which already needs the lock, so `try` opens inside its catch.
const [path, mode] = process.argv.slice(2)
if (mode === 'hold') {
  const db = new SupervisorDatabase(path!)
  db.exec('BEGIN EXCLUSIVE')
  process.stdout.write('held\n')
  process.stdin.once('data', () => {
    db.exec('ROLLBACK')
    db.close()
    process.exit(0)
  })
} else {
  let said = 'took'
  try {
    const db = new SupervisorDatabase(path!)
    try {
      db.exec('BEGIN EXCLUSIVE')
      db.exec('ROLLBACK')
    } finally {
      db.close()
    }
  } catch (error) {
    said = (error as { code?: string }).code ?? 'error'
  }
  process.stdout.write(said + '\n')
}
