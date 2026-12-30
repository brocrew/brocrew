import { command } from './runtime-command'
import type { WorkUnder, WorkUnderAsked } from '../shared/work-under'
import type {
  ForestScope,
  ForestReading,
  ForestListed,
  ForestNodesPage,
} from '../shared/the-whole-forest'

export const forestBridge = {
  /** One forest reading (see `ForestReading`); the scope's literal is written here, field by field. */
  forestReading: (scope: ForestScope): Promise<ForestReading> =>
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
  forestNodes: (
    reading: ForestListed,
    conversations: readonly string[],
  ): Promise<ForestNodesPage> =>
    command({
      kind: 'forestNodes',
      drawn: [...reading.members.admitted, ...reading.context, ...reading.behind],
      conversations: [...conversations],
    }),
  /** One page of a level of given work (see `WorkUnder`). */
  workUnder: ({ level, of, list, past, limit }: WorkUnderAsked): Promise<WorkUnder> =>
    command({
      kind: 'workUnder',
      level,
      of,
      list,
      ...(past === undefined ? {} : { past }),
      limit,
    }),
}
