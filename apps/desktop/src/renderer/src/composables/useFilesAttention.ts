import { onScopeDispose, shallowRef, watch } from 'vue'
import { localFields } from '../../../shared/local-time'
import { namesADocument, type PersonDocument } from '../../../shared/person-documents'

export type FileMark = 'New' | 'Updated'

interface Visit {
  readonly day: string
  /** Null on the first day this workspace opens in this version. */
  readonly since: number | null
  readonly seenAt: number
  readonly opened: Readonly<Record<string, number>>
}

function dayOf(at: number): string {
  const { year, month, date } = localFields(at)
  return `${year}-${month}-${date}`
}

/** One desktop view preference per workspace, shared by its windows. */
export function useFilesAttention(workspace: () => string | null, now = Date.now) {
  const state = shallowRef<Visit | null>(null)
  let latest: Visit | null = null
  const key = () => {
    const where = workspace()
    return where === null ? null : `brocrew:files-attention:${where}`
  }

  function saved(): Visit | null {
    const name = key()
    if (name === null) return null
    try {
      const value = JSON.parse(localStorage.getItem(name) ?? 'null') as Visit | null
      return value !== null &&
        typeof value.day === 'string' &&
        (value.since === null || Number.isFinite(value.since)) &&
        Number.isFinite(value.seenAt) &&
        value.opened !== null &&
        typeof value.opened === 'object'
        ? value
        : null
    } catch {
      return null
    }
  }

  function set(visit: Visit | null): void {
    const before = state.value
    latest = visit
    if (
      before?.since !== visit?.since ||
      JSON.stringify(before?.opened) !== JSON.stringify(visit?.opened)
    )
      state.value = visit
  }

  function keep(visit: Visit): void {
    set(visit)
    const name = key()
    if (name === null) return
    try {
      localStorage.setItem(name, JSON.stringify(visit))
    } catch {
      // The current window can still show marks if preferences storage is unavailable.
    }
  }

  watch(
    workspace,
    () => {
      const at = now()
      const before = saved()
      latest = state.value = before
      if (key() !== null && before === null)
        keep({ day: dayOf(at), seenAt: at, since: null, opened: {} })
    },
    { immediate: true },
  )
  function moved(event: StorageEvent): void {
    if (event.key !== key()) return
    set(saved())
  }
  window.addEventListener('storage', moved)
  onScopeDispose(() => window.removeEventListener('storage', moved))

  function seen(interacted = true): void {
    const at = now()
    const day = dayOf(at)
    if (!interacted && latest?.day === day) return
    const visit = saved() ?? latest
    if (visit === null) return
    if (day === visit.day) {
      if (interacted && at > visit.seenAt) keep({ ...visit, seenAt: at })
      return
    }
    const since = Math.max(visit.since ?? -Infinity, Math.min(visit.seenAt, at))
    keep({
      day,
      since,
      seenAt: interacted ? at : visit.seenAt,
      opened: Object.fromEntries(
        Object.entries(visit.opened).filter(([, opened]) => opened > since),
      ),
    })
  }

  function opened(id: string, at: number): void {
    if (!namesADocument(id)) return
    const visit = saved() ?? latest
    if (visit === null || at <= (visit.opened[id] ?? visit.since ?? -Infinity)) return
    keep({ ...visit, opened: { ...visit.opened, [id]: at } })
  }

  function mark(file: PersonDocument): FileMark | undefined {
    const visit = state.value
    if (visit === null || visit.since === null) return
    const boundary = Math.max(visit.since, visit.opened[file.id] ?? -Infinity)
    if (file.firstShownAt !== undefined && file.firstShownAt > boundary) return 'New'
    if (file.changedShownAt !== undefined && file.changedShownAt > boundary) return 'Updated'
  }

  return { seen, opened, mark }
}
