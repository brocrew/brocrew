export interface UpdateWorkspaceId {
  readonly folder: string
  readonly pid: number
}

export interface UpdateWorkspace extends UpdateWorkspaceId {
  readonly executable: string
  readonly name: string
  readonly startedAt: number
  readonly ready: boolean
  readonly owner: UpdateWorkspaceId | null
  /** The person asked this workspace to quit while an update held that quit back; absent at startup. */
  readonly quitHeld?: boolean
}

export type WorkspaceUpdateRequest =
  | { readonly kind: 'update'; readonly installer: UpdateWorkspaceId; readonly version: string }
  | { readonly kind: 'prepare' | 'quit' | 'cancel'; readonly owner: UpdateWorkspaceId }
  | {
      readonly kind: 'install'
      readonly owner: UpdateWorkspaceId
      readonly version: string
      readonly folders: readonly string[]
    }

interface WorkspaceUpdateDeps {
  readonly self: Omit<UpdateWorkspace, 'owner' | 'ready' | 'quitHeld'>
  ready(): boolean
  discover(): Promise<readonly UpdateWorkspace[]>
  request(peer: UpdateWorkspace, request: WorkspaceUpdateRequest): Promise<void>
  prepare(): Promise<void>
  /** Start this workspace again on the version it runs, once preparation has closed it down. */
  reopen(): void
  /** Tell the person this workspace stopped its agents for an update another workspace ended. */
  stayStopped(): void
  /** Whether the person's own quit of this workspace is under way. */
  quitting(): boolean
  remember(version: string, folders: readonly string[]): void
  /** Take back what {@link remember} wrote, for an update that did not happen. */
  forget(): void
  report(error: unknown): void
  quit(): void
  install(): void
}

const same = (a: UpdateWorkspaceId, b: UpdateWorkspaceId): boolean =>
  a.folder === b.folder && a.pid === b.pid

/** All workspace requests use the existing presence connection and normal quit preparation. */
export function workspaceUpdate(deps: WorkspaceUpdateDeps) {
  let owner: UpdateWorkspaceId | null = null
  let operation: Promise<void> | null = null
  let preparation: Promise<void> | null = null
  let installChosen = false
  let installed = false
  let quitChosen = false
  let installRequested = false
  /** Preparation began here: its teardown closes sessions and the database for good. */
  let stopped = false
  /** Updates the person asked for here and not yet answered: each reports its own failure. */
  let asking = 0
  /** The person asked this workspace to quit while an update held that quit back. */
  let quitHeld = false
  /** This workspace accepted an install and wrote its reopen set; the install is carried out by the quit that follows the others'. */
  let accepted = false

  const quit = (): void => {
    if (quitChosen) return
    quitChosen = true
    deps.quit()
  }

  const details = (): UpdateWorkspace => ({ ...deps.self, ready: deps.ready(), owner, quitHeld })
  const participants = async (): Promise<readonly UpdateWorkspace[]> => {
    const peers = await deps.discover()
    if (!peers.some((peer) => same(peer, deps.self))) {
      throw new Error('This workspace could not be found among the running copies of BroCrew')
    }
    return peers
  }
  const call = (peer: UpdateWorkspace, request: WorkspaceUpdateRequest): Promise<void> =>
    same(peer, deps.self) ? receive(request) : deps.request(peer, request)

  async function receive(request: WorkspaceUpdateRequest): Promise<void> {
    if (request.kind === 'update') {
      if (owner !== null && !same(owner, deps.self)) {
        throw new Error('Another workspace is already preparing the update')
      }
      owner = deps.self
      operation ??= perform(request.installer, request.version).catch((error: unknown) => {
        if (!installRequested) {
          operation = null
          owner = null
        }
        throw error
      })
      return operation
    }
    if (owner !== null && !same(owner, request.owner)) {
      throw new Error('This workspace is already preparing an update with another workspace')
    }
    if (request.kind === 'cancel') {
      owner = null
      if (accepted) {
        accepted = false
        try {
          deps.forget()
        } catch (error) {
          deps.report(error)
        }
      }
      // The person's own quit, held back for the update: it is carried out as theirs, so a quit
      // they then abandon leaves nothing behind that would stop a later update from quitting.
      if (quitHeld) {
        quitHeld = false
        deps.quit()
        return
      }
      // The person is quitting this workspace, so it is neither reopened nor kept open. A quit the
      // update itself asked for does not count: that workspace reopens like any other it stopped.
      if (deps.quitting() && !quitChosen) return
      // A workspace with the update ready installs it as it exits, so it cannot reopen.
      if (stopped && !deps.ready()) deps.reopen()
      else if (stopped && asking === 0) deps.stayStopped()
      return
    }
    owner = request.owner
    stopped = true
    preparation ??= deps.prepare().catch((error: unknown) => {
      preparation = null
      throw error
    })
    await preparation
    if (request.kind === 'prepare') return
    if (request.kind === 'install') {
      if (!deps.ready()) throw new Error('The chosen workspace no longer has the update ready')
      // Accepted and written, not acted on: the others are told to quit only once this answer has
      // come back, so a refusal or a failed write still finds every one of them running to hear
      // the cancel.
      deps.remember(request.version, request.folders)
      accepted = true
      return
    }
    if (accepted) {
      accepted = false
      installChosen = true
    }
    quit()
  }

  async function perform(installer: UpdateWorkspaceId, version: string): Promise<void> {
    let peers: readonly UpdateWorkspace[] = []
    try {
      peers = await participants()
      const chosen = peers.find((peer) => same(peer, installer))
      if (chosen === undefined || !chosen.ready) {
        throw new Error('The workspace with the downloaded update could not be reached')
      }
      // A workspace with the update ready cannot reopen after a failure, so those stop last and
      // the installer last of all: a failure before them leaves them untouched.
      const others = peers.filter((peer) => !same(peer, chosen))
      for (const group of [
        others.filter((peer) => !peer.ready),
        others.filter((peer) => peer.ready),
        [chosen],
      ]) {
        await Promise.all(group.map((peer) => call(peer, { kind: 'prepare', owner: deps.self })))
      }
      // Read once more now that every workspace is stopped: one the person quit meanwhile is carried
      // out as their quit and not reopened, as a cancelled update does. The new version opens the
      // first one still wanted, and none at all when the person quit every one.
      const theyQuit = new Set(
        (await participants()).filter((peer) => peer.quitHeld).map((peer) => peer.folder),
      )
      const folders = [chosen, ...peers.filter((peer) => !same(peer, chosen))]
        .map((peer) => peer.folder)
        .filter((folder) => !theyQuit.has(folder))
      // The installer accepts first, and only a confirmed acceptance goes on: a workspace that has
      // quit cannot hear a cancel and reopen.
      await call(chosen, { kind: 'install', owner: deps.self, version, folders })
      for (const peer of peers) {
        if (!same(peer, deps.self) && !same(peer, chosen)) {
          await call(peer, { kind: 'quit', owner: deps.self })
        }
      }
      installRequested = true
      try {
        await call(chosen, { kind: 'quit', owner: deps.self })
      } catch (error) {
        if (!(error as { updateRequestSent?: boolean }).updateRequestSent) {
          installRequested = false
          throw error
        }
        // The installer may already be waiting for this owner to exit.
        deps.report(error)
      }
      if (!same(chosen, deps.self)) quit()
    } catch (error) {
      if (!installRequested) {
        // This workspace hears its own cancel last: reopening ends it, so the others hear first.
        await Promise.allSettled(
          peers
            .filter((peer) => !same(peer, deps.self))
            .map((peer) => call(peer, { kind: 'cancel', owner: deps.self })),
        )
        await receive({ kind: 'cancel', owner: deps.self })
      }
      throw error
    }
  }

  return {
    details,
    /** The person asked to quit: true holds it until the update ends, which then carries it out. */
    holdQuit: (): boolean => {
      const held = owner !== null && !quitChosen
      if (held) quitHeld = true
      return held
    },
    /** Whether this workspace stopped its agents for an update that did not happen. */
    stoppedWithoutUpdate: () => stopped && owner === null && !quitChosen,
    receive,
    plan: participants,
    restart: async (version: string): Promise<void> => {
      asking += 1
      try {
        const peers = await participants()
        const active = peers.find((peer) => peer.owner !== null)?.owner
        if (active && peers.some((peer) => peer.owner !== null && !same(peer.owner, active))) {
          throw new Error('The running workspaces disagree about which update is in progress')
        }
        const leader =
          active === undefined || active === null
            ? [...peers].sort(
                (a, b) => a.startedAt - b.startedAt || a.folder.localeCompare(b.folder),
              )[0]!
            : peers.find((peer) => same(peer, active))
        if (leader === undefined)
          throw new Error('The workspace preparing the update is no longer reachable')
        await call(leader, { kind: 'update', installer: deps.self, version })
      } finally {
        asking -= 1
      }
    },
    finishQuit: (): boolean => {
      if (!installChosen) return false
      if (!installed) {
        installed = true
        deps.install()
      }
      return true
    },
  }
}
