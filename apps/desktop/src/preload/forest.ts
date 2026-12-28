import { command } from './runtime-command'
import type { RuntimeBridge } from '../shared/runtime-ipc'

export const forestBridge: Pick<RuntimeBridge, 'forestReading' | 'forestNodes' | 'workUnder'> = {
  /** One forest reading (see `ForestReading`); the scope's literal is written here, field by field. */
  forestReading: (scope) =>
    command({
      kind: 'forestReading',
      scope:
        scope.is === 'the-workspace'
          ? { is: 'the-workspace', window: scope.window }
          : scope.window === undefined
            ? { is: 'the-tree-of', conversation: scope.conversation }
            : { is: 'the-tree-of', conversation: scope.conversation, window: scope.window },
    }),
  /** A later page of a forest reading's nodes (see `ForestNodesPage`). */
  forestNodes: (reading, conversations) =>
    command({
      kind: 'forestNodes',
      drawn: [...reading.members.admitted, ...reading.context, ...reading.behind],
      conversations: [...conversations],
    }),
  /** One page of a level of given work (see `WorkUnder`). */
  workUnder: ({ level, of, list, past, limit }) =>
    command({
      kind: 'workUnder',
      level,
      of,
      list,
      ...(past === undefined ? {} : { past }),
      limit,
    }),
}
