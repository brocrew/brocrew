// Scratch only, never merged: records the query plan of every statement that names the events
// table, in every process and worker thread a test run starts (preloaded through NODE_OPTIONS).
const { appendFileSync } = require('node:fs')
const { join } = require('node:path')
const Database = require(require.resolve('better-sqlite3', { paths: [join(__dirname, '../..')] }))

const out = process.env.PLANX_FILE
const original = Database.prototype.prepare
const seen = new Set()
let busy = false

function explain(db, sql) {
  const args = []
  const named = {}
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const statement = original.call(db, `EXPLAIN QUERY PLAN ${sql}`)
      return statement.all(...args, ...(Object.keys(named).length > 0 ? [named] : []))
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      const missing = /Missing named parameter "(\w+)"/.exec(message)
      if (missing) named[missing[1]] = null
      else if (/Too few parameter values/.test(message)) args.push(null)
      else throw error
    }
  }
  throw new Error('too many parameters')
}

if (out && Database.prototype.prepare) {
  Database.prototype.prepare = function prepare(sql) {
    const statement = original.call(this, sql)
    if (busy || typeof sql !== 'string' || seen.has(sql) || !/\bevents\b/i.test(sql)) return statement
    if (/^\s*(EXPLAIN|PRAGMA|CREATE|DROP|ALTER)/i.test(sql)) return statement
    seen.add(sql)
    busy = true
    try {
      const plan = explain(this, sql).map((row) => row.detail)
      appendFileSync(out, `${JSON.stringify({ sql: sql.replace(/\s+/g, ' ').slice(0, 700), plan })}\n`)
    } catch (error) {
      appendFileSync(out, `${JSON.stringify({ sql: sql.replace(/\s+/g, ' ').slice(0, 300), error: String(error).slice(0, 200) })}\n`)
    } finally {
      busy = false
    }
    return statement
  }
}
