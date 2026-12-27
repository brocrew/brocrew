import { mkdirSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase } from '../../src/main/db/connection'
import { applyMigrations } from '../../src/main/db/migrate'
import { createSessionStore } from '../../src/main/db/session-store'

const [root, migrations, out] = process.argv.slice(2)
if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted')
  throw new Error('Hosted scratch fixture only')
const clock = Date.now()
const day = 86_400_000
const data = join(root!, 'data')
mkdirSync(data, { recursive: true })
mkdirSync(out!, { recursive: true })
const db = openDatabase(join(data, 'brobot2.sqlite'))
try {
  applyMigrations(db, migrations!)
  const store = createSessionStore(db)
  const files = store.personDocuments()
  db.transaction(() => {
    for (const [id, text] of [
      ['bakery', 'Bakery website'],
      ['contact', 'Contact page'],
      ['shop', 'Shop counter'],
    ] as const) {
      store.create({ id, provider: 'codex', cwd: root!, approvalMode: 'ask', profileId: 'default' })
      store.append(id, 0, { type: 'user_turn', text }, clock - 4 * day)
    }
    const titles = [
      ['menu', 'Weekend menu', 'Prices for the weekend', 'bakery', -3 * day, 180_000, 'md'],
      ['form', 'Contact form', 'Where each enquiry goes', 'contact', 120_000, null, 'html'],
      [
        'month',
        'The bakery’s first month',
        'How the first month went',
        'bakery',
        60_000,
        90_000,
        'html',
      ],
      ['counter', 'Counter sign', 'Print beside the till', 'shop', -day, null, 'html'],
      ['bread', 'Bread labels', 'For the display', 'shop', -2 * day, null, 'md'],
      ['supplier', 'Supplier notes', 'Delivery times', 'bakery', -3 * day, null, 'md'],
      ['hours', 'Opening hours', 'For the front door', 'contact', -4 * day, null, 'md'],
    ] as const
    for (const [short, title, about, owner, first, updated, ext] of titles) {
      const id = `doc_${short}`
      const name = `${short}.${ext}`
      const path = join(root!, name)
      writeFileSync(
        path,
        ext === 'html'
          ? `<!doctype html><title>${title}</title><p>${about}</p>`
          : `# ${title}\n\n${about}\n`,
      )
      const at = clock + (updated ?? first)
      utimesSync(path, at / 1_000, at / 1_000)
      files.add({ id, title, about, path, connection: null, addedAt: clock + first })
      const common = {
        type: 'document_shown',
        document: id,
        title,
        about,
        name,
        path,
        form: ext === 'html' ? 'page' : 'markdown',
        opens: 'preview',
        server: null,
      } as const
      store.append(owner, store.nextOrdinal(owner), { ...common, isNew: true }, clock + first)
      if (updated !== null)
        store.append(
          owner,
          store.nextOrdinal(owner),
          { ...common, isNew: false, words: 'Revised the notes.' },
          clock + updated,
        )
    }
    for (const id of ['bakery', 'contact', 'shop']) {
      store.append(
        id,
        store.nextOrdinal(id),
        { type: 'assistant_message', text: 'These are the files.' },
        clock + 250_000,
      )
      store.append(id, store.nextOrdinal(id), { type: 'turn', state: 'completed' }, clock + 250_001)
    }
  })()
  writeFileSync(join(out!, 'clock.json'), JSON.stringify({ clock }))
} finally {
  db.close()
}
