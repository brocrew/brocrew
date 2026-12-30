import { computed, ref, watch, type ComputedRef } from 'vue'
import { DEFAULT_CONVERSATION_PROVIDER } from '@brobot2/shared'
import { useSignInOfConversation, type ProfileSignIn } from './useProfileSignIn'
import { useClientApi } from '../client-provider/injection'
import { useProviderNames } from './useProviderNames'
import { useProviderSetup } from './useProviderSetup'
import { useServerSignIn } from './useServerSignIn'
import { profileItRunsAs, type SessionRecord } from '../lib/session-record'
import type { NoticeItem } from '../lib/transcript'
import { reopeningHeldBy, reopeningSays } from '../lib/reopening'

/**
 * A conversation's sign-in as `ConversationPane` shows it: whether the machine sign-in moved on,
 * the profile it runs as, renewing it, and what the Reopen bar says (S01, moved out of
 * `ConversationPane.vue` unchanged).
 */
export function useConversationSignIn(
  props: { readonly record: SessionRecord; readonly desktopActions?: boolean },
  transcript: ComputedRef<SessionRecord['transcript']>,
  control: ComputedRef<SessionRecord['control']>,
  emit: (event: 'reopenSignIn') => void,
) {
  /**
   * The machine Claude sign-in has moved on without this conversation (147).
   *
   * ⚠️ **Read from `meta.liveness`, and NOT folded flat onto `meta` like its neighbours.** The fold in
   * `acceptLiveness` exists for disclosures with a same-named reader already on `meta` — approval,
   * plan, settings, queued all have one — and its whole purpose is to stop there being two answers.
   * This has exactly one reader, so flattening it would create the second copy that pattern exists to
   * prevent rather than removing one.
   *
   * `=== true` rather than `?? false`: the field is absent on every liveness message published before
   * the session was described, and absent must read as "nothing has moved" rather than as unknown.
   */
  const signInSuperseded = computed(() => props.record.meta?.liveness.signInSuperseded === true)
  /** Probe only for each on-screen refusal; renew this profile here, or null if it runs as nobody. */
  const signInClient = useClientApi()
  const providerName = useProviderNames(signInClient)
  const profileSignIn = computed<ProfileSignIn | null>(() => {
    if (props.desktopActions === false) return null
    const meta = props.record.meta
    const profileId = profileItRunsAs(meta)
    return meta && profileId !== null
      ? useSignInOfConversation(meta, profileId, signInClient)
      : null
  })
  /** The newest such notice since the person's last message. */
  function noticeSince(is: (notice: NoticeItem) => boolean): NoticeItem | null {
    for (let index = transcript.value.items.length - 1; index >= 0; index--) {
      const item = transcript.value.items[index]
      if (item?.kind === 'user') return null
      if (item?.kind === 'notice' && is(item)) return item
    }
    return null
  }
  /** A refusal whose notice carries its own sign-in button. */
  const signInRefused = computed(
    () => noticeSince((item) => item.signIn?.state === 'refused')?.id ?? null,
  )
  /**
   * Whether the refusal shown in the conversation has its own button; else the panel below offers it.
   * While a command runs the button is only briefly away, so the panel does not step in for it.
   */
  const refusalHasItsButton = computed(
    () =>
      signInRefused.value !== null &&
      (props.record.meta?.cannotTakeAMessage ?? null) === null &&
      control.value.ended,
  )
  /** One whose notice only says it: the panel under it offers the sign-in. */
  const signInRefusedInWords = computed(() => noticeSince((item) => item.signInRefused === true))
  const serverSignIn = useServerSignIn(
    () => props.record,
    () => signInRefusedInWords.value?.id ?? null,
    signInClient,
    props.desktopActions !== false,
  )
  const serverNoticeToHide = computed(() => {
    const access = serverSignIn.access.value
    if (access?.authBusy.value === 'checking') return null
    const auth = access?.auth.value
    const notice = signInRefusedInWords.value
    if (!serverSignIn.saysWhy.value || auth?.state !== 'absent' || auth.server !== 'not-signed-in')
      return null
    if (!auth.command) return null
    return notice && !notice.providersWords && !notice.detail ? notice.id : null
  })
  const signInTarget = ref<string | null>(null)
  const signInRenewedFor = ref<string | null>(null)
  const signInSetup = useProviderSetup(
    () => props.record.meta?.provider ?? DEFAULT_CONVERSATION_PROVIDER,
    async (operation) => {
      if (operation !== 'signIn' || signInTarget.value !== props.record.sessionId) return
      const sessionId = props.record.sessionId
      await profileSignIn.value?.check()
      if (sessionId === props.record.sessionId && profileSignIn.value?.auth?.state === 'usable') {
        signInRenewedFor.value = sessionId
        emit('reopenSignIn')
      }
    },
    () => props.desktopActions !== false,
  )
  // A sign-in already running for this provider when the conversation opens is the one it waits for.
  watch(
    () => [signInSetup.state.value?.phase, signInRefused.value] as const,
    ([phase, refused]) => {
      if (phase === 'signing-in' && refused) signInTarget.value = props.record.sessionId
    },
    { immediate: true },
  )
  async function signInAgain(): Promise<void> {
    signInRenewedFor.value = null
    signInTarget.value = props.record.sessionId
    await signInSetup.signIn()
  }
  watch(
    () =>
      [
        profileSignIn.value,
        props.record.error,
        signInRefused.value ?? signInRefusedInWords.value,
        props.record.sessionId,
      ] as const,
    ([signIn, error, refused, sessionId], before) => {
      if (refused !== before?.[2]) signInRenewedFor.value = null
      if (signIn === null || (error === null && !refused)) return
      // Another conversation can show the same error, or its refusal under the same row id.
      const asked = before?.[1] === error && before[2] === refused && before[3] === sessionId
      if (signIn.auth === null || !asked) void signIn.check()
    },
    { immediate: true },
  )
  const PENDING_CAPABILITY = {
    state: 'absent',
    reason: 'Still asking this provider what it can do.',
    checkedAgainst: 'the capability fetch has not returned yet',
  } as const
  const signInNeeded = computed(() => {
    const state = profileSignIn.value?.auth?.state
    return state === 'stale' || state === 'absent'
  })
  // An answer shows that the sign-in works again, also one made elsewhere: what is known is read anew.
  watch(
    () => control.value.status,
    (status, before) => {
      if (before === 'working' && status !== before && signInNeeded.value)
        void profileSignIn.value?.check()
    },
  )
  const signInBoxed = computed(() => signInNeeded.value || serverSignIn.saysWhy.value)
  /**
   * The refused sign-in whose words wait for what is known now: a box has said it, or the person
   * comes back to it and may have put it right meanwhile.
   */
  const waitsForACheck = ref<string | null>(null)
  watch(
    () => [props.record.sessionId, serverSignIn.refusedMessage.value, signInBoxed.value] as const,
    ([sessionId, message, boxed], before) => {
      if (boxed || sessionId !== before?.[0]) waitsForACheck.value = message
      else if (message !== before[1]) waitsForACheck.value = null
    },
    { immediate: true },
  )
  /** Its words stay away while a box says it, while it is checked, and once it works. */
  const refusalLeftToTheBox = computed(() => {
    const message = serverSignIn.refusedMessage.value
    if (props.desktopActions === false || message === null || message !== waitsForACheck.value)
      return false
    const own = profileSignIn.value
    const access = serverSignIn.access.value
    if (own === null && access === null) return serverSignIn.unread.value
    const auth = own?.auth ?? access?.auth.value ?? null
    const asking = (own?.busy ?? access?.authBusy.value) === 'checking'
    return signInBoxed.value || asking || auth === null || auth.state === 'usable'
  })

  /**
   * **What the Reopen button would destroy if it were live right now** (149, from 148 M3).
   *
   * 🔴 **The RULE moved to `lib/reopening.ts` at `470` and nothing about it changed** — see
   * {@link reopeningHeldBy} for the whole of 149's reasoning, which is where it now lives. ⛔ It moved
   * because HO-028 §3 put a second reopen offer on the grant sheet, and a second surface deciding
   * *is this conversation holding work* from its own copy of the rule is `099`/`064`.
   *
   * ⚠️ **It still reads {@link control} and not {@link transcript}**, which is the distinction this
   * component owns: the panel a reader is scrolled away from is not what a press would destroy.
   */
  const signInHeldBy = computed<'question' | 'turn' | null>(() => reopeningHeldBy(control.value))

  /**
   * …and `busy` on top, the same double-click guard {@link canGoAhead} uses, for the same reason —
   * inside a command's bound (739, `A_COMMAND_IS_WAITED_ON_MS`).
   */
  const canReopenSignIn = computed(() => signInHeldBy.value === null && !props.record.busy)

  /**
   * The second line of the bar: what reopening costs, or what it is waiting for (149).
   *
   * 🔴 **The three sentences moved to {@link REOPENING_SAYS} at `470`**, with 149's measurement of
   * what a close-then-resume keeps and loses carried across in the docblock over them. ⛔ **Two of
   * them had to lose their DEIXIS**: they opened *"Answer the question ABOVE first"* and *"THIS
   * conversation is still working"*, which are true of a bar bolted to one conversation and false of
   * a row in a list of them. ⚑ Both open on `It` now — named by the note directly above this line
   * here, and by the row it sits in on the grant sheet.
   *
   * ⚠️ **One of the two needed more than a deictic swap, and `470 · relay 1` is where that was
   * measured.** The turn sentence is *"This"* → *"It"* and nothing else; the question sentence could
   * not be, because dropping *"above"* leaves *"Answer the question first"* naming no question — so
   * it gained a clause that names one: *"It has a question waiting. Answer that first…"*. ⛔ This
   * paragraph said *one word each* until the sweep read the two literals side by side.
   */
  // ⚑ **678 · one sentence for every conversation again** — R26: a reopen keeps the draft of the
  // selected conversation and of every other, so the bar and the grant sheet read the same words.
  const signInBarCost = computed(() => reopeningSays(signInHeldBy.value))
  /** The bar's first line, naming the provider whose sign-in it is where one is recorded. */
  const signInChangedSays = computed(() => {
    const name = props.record.meta && providerName(props.record.meta.provider)
    return `${name ? `The ${name} sign-in` : 'The sign-in'} changed. Reopen to continue.`
  })

  return {
    signInSuperseded,
    signInClient,
    providerName,
    profileSignIn,
    signInRefused,
    refusalHasItsButton,
    serverSignIn,
    serverNoticeToHide,
    refusalLeftToTheBox,
    signInTarget,
    signInRenewedFor,
    signInSetup,
    signInAgain,
    PENDING_CAPABILITY,
    signInNeeded,
    canReopenSignIn,
    signInBarCost,
    signInChangedSays,
  }
}
