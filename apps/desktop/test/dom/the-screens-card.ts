import { defineComponent, h, onMounted, ref, watch, type Component, type PropType } from 'vue'
import type { Provider } from '../../src/shared/runtime-ipc'
import ProviderCard from '../../src/renderer/src/components/ProviderCard.vue'
import { useClientProviders } from '../../src/renderer/src/client-provider/injection'
import { signInFact } from '../../src/renderer/src/composables/useProfileSignIn'
import { createProviderAccess } from '../../src/renderer/src/lib/provider-access'

/**
 * The Providers card as the screen hands it down: one access for its provider, read as the card
 * arrives and again each time the case moves its login, with the card told its login moved once
 * that read is done; and a version read that answers at once unless the case passes its own. Every
 * other prop goes to the card as given.
 */
export const ScreenCard: Component = defineComponent({
  inheritAttrs: false,
  props: {
    provider: { type: String as PropType<Provider>, required: true },
    loginMoved: { type: Number, required: true },
  },
  setup(props, { attrs, expose }) {
    const client = useClientProviders()
    const access = createProviderAccess(
      () => props.provider,
      () => {},
      () => client,
      (pair) => signInFact(pair, client),
    )
    const moved = ref(0)
    const read = async (): Promise<void> => {
      await access.readKey()
      await access.check()
      moved.value++
    }
    onMounted(read)
    watch(() => props.loginMoved, read)
    const card = ref<InstanceType<typeof ProviderCard> | null>(null)
    expose({ beginSetup: () => card.value?.beginSetup() })
    return () =>
      h(ProviderCard as never, {
        readVersions: async () => {},
        ...attrs,
        provider: props.provider,
        loginMoved: moved.value,
        access,
        ref: card,
      })
  },
})
