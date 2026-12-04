import type { AppDatabase } from './connection'

/** Whether a profile exists for the name supplied as a search filter. */
export function profileIsKnown(db: AppDatabase, name: string): boolean {
  return (
    db.prepare('SELECT 1 FROM agent_identity WHERE slug = ?').get(name.toLocaleLowerCase('en')) !==
    undefined
  )
}
