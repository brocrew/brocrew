import { computed, reactive, watch, type Ref } from 'vue'
import type { ConversationStartChoice } from '../../../shared/runtime-ipc'
import { CHOOSE_CONNECTION, type ModelPickerProps } from '../lib/model-picker-section'
import { ifUsable, theFormStartsOn, type ModelLists, type PickedModel } from '../lib/model-lists'
import type { SessionRecord } from '../lib/session-record'

function waitingForItsModel(record: SessionRecord | null | undefined) {
  const meta = record?.meta
  return record?.phase === 'recorded' &&
    meta?.settings.model === null &&
    (meta.cannotTakeAMessage ?? null) === null
    ? meta
    : null
}

export function useFirstConversationChoice(
  active: Readonly<Ref<SessionRecord | null | undefined>>,
  lists: ModelLists,
) {
  const picks = reactive(new Map<string, PickedModel>())
  const waiting = computed(() => waitingForItsModel(active.value))
  watch(
    waiting,
    (meta) => {
      if (meta !== null) {
        void lists.read(meta.provider, meta.profileId, {
          once: true,
          connectionId: meta.connectionId,
        })
      }
    },
    { immediate: true },
  )

  function shownFor(meta: NonNullable<typeof waiting.value>): PickedModel | null {
    const picked = picks.get(meta.sessionId)
    if (picked !== undefined) {
      const listed = lists.choices(picked.provider, meta.profileId, picked.connectionId)
      return ifUsable(picked, listed)
    }
    const choices = lists.choices(meta.provider, meta.profileId, meta.connectionId)
    const last = theFormStartsOn(choices)
    const connectionId = meta.connectionId ?? choices?.defaultConnectionId
    return last === null || connectionId === undefined
      ? null
      : { ...last, provider: meta.provider, connectionId }
  }

  const picker = computed<ModelPickerProps | null>(() => {
    const meta = waiting.value
    if (meta === null) return null
    const shown = shownFor(meta)
    return {
      providers: [meta.provider],
      profileId: meta.profileId,
      connectionId: shown?.connectionId ?? meta.connectionId,
      chooseConnection: true,
      requireLaunchPair: true,
      shown,
      empty: 'Choose a model',
      takeWords: 'Use this model',
      take: async (pick) => {
        if (pick.connectionId === undefined) return CHOOSE_CONNECTION
        picks.set(meta.sessionId, pick)
        return null
      },
      lists,
    }
  })

  function choiceFor(record: SessionRecord | null): ConversationStartChoice | null {
    const meta = waitingForItsModel(record)
    if (meta === null) return null
    const shown = shownFor(meta)
    return shown?.connectionId === undefined
      ? null
      : {
          connectionId: shown.connectionId,
          model: shown.model,
          ...(shown.effort === null ? {} : { effort: shown.effort }),
        }
  }

  return {
    picker,
    choiceFor,
    needsChoice: (record: SessionRecord | null) => waitingForItsModel(record) !== null,
  }
}
