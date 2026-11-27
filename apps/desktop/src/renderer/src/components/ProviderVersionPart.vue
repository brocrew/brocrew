<script setup lang="ts">
import type { ProviderVersion } from '../../../shared/runtime-ipc'
import { A_STANDING_IN_A_WORD, A_STANDING_WARNS } from '../../../shared/runtime-ipc'
import ProviderPartHead from './ProviderPartHead.vue'

/** A provider card's Version part: which program runs, from where, and how it stands. */
const props = defineProps<{
  open: boolean
  bodyId: string
  /** The program's version, `null` before the read lands. */
  version: ProviderVersion | null
  /** The provider is ready or at its limit, so a tested program still shows its word. */
  configured: boolean
}>()

const emit = defineEmits<{ toggle: [] }>()
</script>

<template>
  <section class="part" data-cy="provider-version" :data-open="open">
    <div class="program-heading">
      <ProviderPartHead
        icon="#i-folder"
        title="Version"
        :open="open"
        :controls="bodyId"
        @toggle="emit('toggle')"
      />
      <span
        v-if="props.version?.program && (props.version.program.standing !== 'tested' || configured)"
        class="bb-chip bb-chip--pill"
        :class="
          A_STANDING_WARNS[props.version.program.standing] ? 'bb-chip--waiting' : 'bb-chip--success'
        "
      >
        {{ A_STANDING_IN_A_WORD[props.version.program.standing] }}
      </span>
    </div>
    <div v-show="open" :id="bodyId" class="part-body">
      <p v-if="props.version === null" class="line quiet">Reading…</p>
      <template v-else-if="props.version.program">
        <dl
          v-if="props.version.program.version || props.version.program.from"
          class="program-facts"
        >
          <div v-if="props.version.program.version">
            <dt>Version</dt>
            <dd>{{ props.version.program.version }}</dd>
          </div>
          <div v-if="props.version.program.from">
            <dt>From</dt>
            <dd>
              {{
                {
                  given: 'Given to this launch',
                  'development-checkout': 'Development checkout',
                  'native-installer':
                    props.version.program.installerLabel ?? props.version.program.from,
                  homebrew: 'Homebrew',
                  winget: 'WinGet',
                  npm: 'npm',
                  path: 'PATH',
                  carried: 'Comes with BroCrew',
                }[props.version.program.from]
              }}
            </dd>
          </div>
        </dl>
        <details v-if="props.version.program.path" class="program-location">
          <summary :title="props.version.program.path">
            Location <code>{{ props.version.program.path }}</code>
          </summary>
          <div class="program-full-path">
            <span>Full path</span>
            <code>{{ props.version.program.path }}</code>
          </div>
        </details>
        <p v-if="props.version.program.tested" class="line quiet program-range">
          Tested with {{ props.version.program.tested.oldest }}–{{
            props.version.program.tested.newest
          }}
        </p>
        <div
          class="bb-notice program-next"
          :class="{ 'bb-notice--waiting': A_STANDING_WARNS[props.version.program.standing] }"
        >
          <p
            class="line"
            :class="{ warn: A_STANDING_WARNS[props.version.program.standing] }"
            data-cy="provider-version-said"
            :data-standing="props.version.program.standing"
          >
            {{ props.version.program.said }}
          </p>
          <!-- An update a person made, seen to land: said until the next one. -->
          <p
            v-if="props.version.program.updatedFrom !== null && props.version.program.version"
            class="line"
            data-cy="provider-version-updated"
            role="status"
          >
            Updated to {{ props.version.program.version }}, from
            {{ props.version.program.updatedFrom }}.
          </p>
          <a
            v-if="props.version.program.help"
            class="bb-button"
            :class="{ 'bb-button--primary': props.version.program.standing === 'missing' }"
            :href="props.version.program.help.url"
            target="_blank"
            rel="noopener"
            data-cy="provider-version-help"
          >
            {{ props.version.program.help.label }}
          </a>
        </div>
        <!-- The other copies on this computer, which a launch does not run: why updating one of
           them can change nothing here. -->
        <details v-if="props.version.program.others.length > 0" data-cy="provider-version-others">
          <summary>
            {{ props.version.program.others.length }} other
            {{ props.version.program.others.length === 1 ? 'copy' : 'copies' }} found
          </summary>
          <ul class="others">
            <li
              v-for="copy in props.version.program.others"
              :key="copy.path"
              class="line quiet"
              data-cy="provider-version-other"
            >
              {{ copy.said }}
            </li>
          </ul>
        </details>
      </template>
      <p
        v-else-if="props.version.version === null"
        class="line warn"
        data-cy="provider-version-said"
      >
        {{ props.version.reason }}
      </p>
    </div>
  </section>
</template>

<style scoped src="./ProviderCard.css"></style>
