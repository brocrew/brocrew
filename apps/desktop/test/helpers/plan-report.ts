// Scratch only, never merged: after the run, says which events index each recorded plan used.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const file = process.env.PLANX_FILE ?? join(tmpdir(), 'planx.jsonl')

export default function setup(): () => void {
  rmSync(file, { force: true })
  writeFileSync(file, '')
  return () => {
    if (!existsSync(file)) return
    const rows = readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as { sql: string; plan?: string[]; error?: string })
    const unique = new Map<string, { sql: string; plan?: string[]; error?: string }>()
    for (const row of rows) unique.set(row.sql, row)
    const byIndex = new Map<string, string[]>()
    const none: string[] = []
    let errors = 0
    for (const row of unique.values()) {
      if (row.error !== undefined) {
        errors += 1
        console.info(`PLANX ERROR ${row.error} :: ${row.sql.slice(0, 220)}`)
        continue
      }
      const names = new Set<string>()
      for (const detail of row.plan ?? []) {
        const found = /INDEX (events_\w+|sqlite_autoindex_events_\d+)/.exec(detail)
        if (found) names.add(found[1]!)
        else if (/\bevents\b/.test(detail)) names.add(`(no index) ${detail.slice(0, 80)}`)
      }
      for (const name of names) byIndex.set(name, [...(byIndex.get(name) ?? []), row.sql])
      if (names.size === 0) none.push(row.sql)
    }
    console.info(`PLANX statements recorded ${String(unique.size)}, unexplained ${String(errors)}`)
    const perStatement = new Map<string, string[]>()
    for (const row of unique.values()) {
      const names = new Set<string>()
      for (const detail of row.plan ?? []) {
        const found = /INDEX (events_\w+|sqlite_autoindex_events_\d+)/.exec(detail)
        if (found) names.add(found[1]!)
      }
      perStatement.set(row.sql, [...names].sort())
    }
    for (const [sql, names] of perStatement) console.info(`PLANX S ${names.join(',') || '-'} :: ${sql.slice(0, 600)}`)
    console.info(`PLANX statements naming events but using no events plan line: ${String(none.length)}`)
    for (const sql of none.slice(0, 30)) console.info(`PLANX NONE :: ${sql.slice(0, 260)}`)
  }
}
