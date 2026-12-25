import fs from 'node:fs'
import path from 'node:path'
import { writeAtomicallySync } from '../../shared/atomic-file.js'

/** What one Google scope lets agents do. The person may tick some and not others at Google. */
export const CAPS = ['gmail-read', 'gmail-drafts', 'drive-read', 'drive-save'] as const
export type Cap = (typeof CAPS)[number]
/** What the person linked. The refresh token is kept as plain text in accounts.json and sent only to Google. */
export interface Account {
  email: string
  refreshToken: string
  caps: Cap[]
  /** Google ended the access (password change, removed in Google's settings): connect again. */
  reconnect: boolean
}

export interface AccountStore {
  list(): Account[]
  get(email: string): Account | undefined
  save(account: Account): void
  markReconnect(email: string): void
  remove(email: string): Account | undefined
  /** The file was not what this plugin wrote; it was set aside and the list started empty. */
  readonly damaged: boolean
}

export const sameEmail = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

function parse(text: string): Account[] {
  const rows = JSON.parse(text) as unknown
  if (!Array.isArray(rows)) throw new Error('accounts')
  return rows.map((row: Partial<Account> | null) => {
    if (
      typeof row?.email !== 'string' ||
      typeof row.refreshToken !== 'string' ||
      typeof row.reconnect !== 'boolean' ||
      !Array.isArray(row.caps) ||
      !row.caps.every((one) => (CAPS as readonly unknown[]).includes(one))
    )
      throw new Error('accounts')
    return {
      email: row.email,
      refreshToken: row.refreshToken,
      caps: row.caps,
      reconnect: row.reconnect,
    }
  })
}

/** accounts.json in the plugin's private folder, one entry per linked Google account. */
export function createAccountStore(home: string): AccountStore {
  const file = path.join(home, 'accounts.json')
  let rows: Account[] = []
  let damaged = false
  try {
    rows = parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    // A first start has no file. A file that cannot be read at all is left alone and the plugin
    // does not start. Text that is not what we wrote is set aside, never overwritten.
    if (code !== undefined && code !== 'ENOENT') throw error
    if (code === undefined) {
      fs.renameSync(file, `${file}.damaged-${Date.now()}`)
      damaged = true
    }
  }
  const keep = (next: Account[]): void => {
    writeAtomicallySync(file, JSON.stringify(next) + '\n')
    rows = next
  }
  return {
    damaged,
    list: () => rows,
    get: (email) => rows.find((one) => sameEmail(one.email, email)),
    save: (account) =>
      keep([...rows.filter((one) => !sameEmail(one.email, account.email)), account]),
    markReconnect: (email) =>
      keep(rows.map((one) => (sameEmail(one.email, email) ? { ...one, reconnect: true } : one))),
    remove(email) {
      const found = rows.find((one) => sameEmail(one.email, email))
      if (found) keep(rows.filter((one) => one !== found))
      return found
    },
  }
}
