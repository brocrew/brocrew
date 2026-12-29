<script setup lang="ts">
import { computed } from 'vue'
import ProgressBar from './ProgressBar.vue'
import ListFilters from './ListFilters.vue'
import LoadingCards from './LoadingCards.vue'
import SearchBox from './SearchBox.vue'
import { useClientApi } from '../client-provider/injection'
import { usePluginJobs } from '../composables/usePluginJobs'
import { usePluginsPage } from '../composables/usePlugins'
import {
  pluginMutationAllowed,
  pluginUnavailableNotice,
  pluginMutationNotice,
  PLUGIN_DISCLOSURE_WORDS as words,
  type PluginsClient,
} from '../../../shared/plugin-settings'
const props = defineProps<{ client?: PluginsClient }>()
const {
  cards,
  query,
  job,
  removalNotice,
  busy,
  starting,
  reviews,
  preparation,
  reviewProgress,
  progressLabel,
  access,
  selected,
  confirmation,
  section,
  stage,
  configurationState,
  shown: found,
  refreshFailed,
  listMessage,
  listRetryable,
  failedRetries,
  updating,
  cannotStart,
  needsReview,
  retryable,
  errorNotice,
  runAction,
  retry,
  readListAgain,
  cancel,
  configure,
  retirePreparation,
  askUninstall,
  cancelReview,
  start,
  change,
  listState,
} = usePluginsPage(props.client ?? useClientApi().plugins)
const { jobs, ofJob, whoDoesIt } = usePluginJobs(cards, job)
const shown = computed(() => found.value.filter(ofJob))
</script>
<template>
  <section
    ref="section"
    class="plugins-section"
    :class="{ configuring: selected }"
    :aria-busy="listState === null"
    data-cy="plugins-section"
  >
    <ListFilters
      v-if="jobs.length && !selected"
      v-model="job"
      label="What plugins are for"
      :options="jobs.map((one) => ({ key: one, label: one }))"
      cy="plugins-job"
    />
    <SearchBox v-if="!selected">
      <input
        v-model="query"
        type="search"
        maxlength="128"
        placeholder="Search plugins"
        aria-label="Search plugins"
        data-cy="plugins-search"
      />
    </SearchBox>
    <LoadingCards v-if="listState === null" :count="3" data-cy="plugins-list-loading" />
    <p
      v-if="listMessage"
      role="status"
      class="plugin-error plugins-list-message"
      data-cy="plugins-list-status"
    >
      {{ listMessage }}
      <button
        v-if="listRetryable"
        class="bb-button"
        type="button"
        :disabled="busy"
        data-cy="plugins-list-retry"
        @click="readListAgain"
      >
        Try again
      </button>
    </p>
    <p
      v-if="refreshFailed && !selected"
      role="status"
      class="plugin-trust plugins-list-message"
      data-cy="plugins-refresh-notice"
    >
      Couldn't check for updates. Check your connection.
      <button
        class="bb-button"
        type="button"
        :disabled="busy"
        data-cy="plugins-refresh-retry"
        @click="readListAgain"
      >
        Try again
      </button>
    </p>
    <p v-if="errorNotice" role="status" class="plugin-error" data-cy="plugins-error">
      {{ errorNotice }}
    </p>
    <p v-if="removalNotice" role="status" class="plugin-trust" data-cy="plugins-removal-notice">
      {{ removalNotice }}
    </p>
    <div v-if="selected" class="plugin-configuration" data-cy="plugin-configuration">
      <header>
        <h2>{{ selected.name }}</h2>
        <button class="bb-button" type="button" data-cy="plugin-close" @click="cancel">Done</button>
      </header>
      <div
        ref="stage"
        class="plugin-stage"
        data-cy="plugin-stage"
        :aria-busy="configurationState === 'loading'"
      >
        <div v-if="configurationState !== 'ready'" class="plugin-configuration-message">
          <p v-if="configurationState === 'loading'" role="status" data-cy="plugin-loading">
            Loading…
          </p>
          <template v-else>
            <button
              class="bb-button"
              type="button"
              data-cy="plugin-configuration-retry"
              @click="configure(selected)"
            >
              Try again
            </button>
          </template>
        </div>
      </div>
    </div>
    <div v-else class="plugin-cards">
      <p v-if="whoDoesIt" class="plugin-trust" data-cy="plugins-who-does-it">
        <template v-if="whoDoesIt.inUse"
          >In use: <strong>{{ whoDoesIt.inUse }}</strong
          >.</template
        >
        <template v-else>Nothing chosen yet.</template>
        {{ whoDoesIt.more }}
      </p>
      <p
        v-if="query.trim() && cards.length && !shown.length"
        role="status"
        class="plugin-trust"
        data-cy="plugins-no-match"
      >
        No matches
      </p>
      <article
        v-for="card in shown"
        :key="card.id"
        class="plugin-card"
        :data-plugin="card.id"
        data-cy="plugin-card"
      >
        <div class="plugin-card-copy">
          <div class="plugin-name">
            <h2>{{ card.name }}</h2>
            <span v-if="card.kinds?.length" data-cy="plugin-kinds">{{
              card.kinds.join(' · ')
            }}</span>
          </div>
          <p v-if="card.description" data-cy="plugin-description">{{ card.description }}</p>
          <span v-if="!updating(card)" class="plugin-state"
            ><span data-cy="plugin-state">{{ card.state }}</span
            ><span v-if="card.installed && card.installedVersion" data-cy="plugin-version">
              · {{ card.installedVersion }}</span
            ></span
          >
          <p
            v-if="card.state === 'Running' && card.toolsPending"
            role="status"
            data-cy="plugin-tools-pending"
          >
            {{ card.toolsCause ? 'Retrying' : 'Starting' }} agent tools: {{ card.toolsPending }}.
            <template v-if="card.toolsCause">Last attempt: {{ card.toolsCause }}.</template>
          </p>
          <p
            v-if="card.state === 'Running' && card.toolsUnavailable"
            role="status"
            data-cy="plugin-tools-unavailable"
          >
            Agents can't use {{ card.name }} right now.
            {{ card.toolsCause }}
          </p>
          <p v-if="card.updatesUnavailable" role="status" data-cy="plugin-updates-unavailable">
            Updates aren’t available for this version of BroCrew.
          </p>
          <p
            v-if="cannotStart(card)"
            class="plugin-trust"
            role="status"
            data-cy="plugin-start-error"
          >
            {{ card.name }} can't start right now.
            {{
              card.toolsCause && !card.unavailableReason
                ? `${card.toolsCause}.`
                : pluginUnavailableNotice(card.unavailableReason)
            }}
            <span
              v-if="
                failedRetries.has(card.id) &&
                card.unavailableReason !== 'owner-window-open' &&
                card.unavailableReason !== 'restart-required' &&
                card.unavailableReason !== 'previous-service-stopping'
              "
              data-cy="plugin-restart-hint"
              >Restart BroCrew if this keeps happening.</span
            >
          </p>
        </div>
        <div
          v-if="starting === card.id || updating(card)"
          class="plugin-review-transfer"
          role="status"
          data-cy="plugin-starting"
        >
          <p>{{ card.installed ? 'Updating…' : 'Installing…' }}</p>
          <ProgressBar
            phase="checking"
            :received="0"
            :aria-label="card.installed ? 'Updating' : 'Installing'"
          />
        </div>
        <div
          v-else-if="preparation?.id === card.id"
          class="plugin-review-transfer"
          data-cy="plugin-review-transfer"
        >
          <p
            :id="`${preparation.requestId}-progress`"
            role="status"
            data-cy="plugin-review-progress-label"
          >
            {{ progressLabel }}
          </p>
          <ProgressBar
            v-if="reviewProgress"
            :phase="reviewProgress.phase"
            :received="reviewProgress.receivedBytes"
            :total="reviewProgress.totalBytes"
            :aria-labelledby="`${preparation.requestId}-progress`"
            data-cy="plugin-review-progress"
          />
          <button
            class="bb-button"
            type="button"
            data-cy="plugin-prepare-cancel"
            @click="retirePreparation(true)"
          >
            Cancel
          </button>
        </div>
        <div
          v-else-if="reviews.get(card.id)"
          class="plugin-review-transfer"
          data-cy="plugin-review-details"
        >
          <template v-for="review in [reviews.get(card.id)!]" :key="review.consent.reviewId">
            <p>
              <bdi dir="auto">{{ review.details.version }}</bdi> · {{ words.by }}
              <bdi dir="auto">{{ review.details.authors?.join(', ') }}</bdi
              ><template v-if="review.action === 'update' && review.installed">
                ·
                {{ review.changes.permissions ? words.accessChanged : words.sameAccess }}
                <template v-if="review.changes.authors">{{ words.authorsChanged }}</template>
              </template>
            </p>
            <template
              v-if="review.action === 'install' || review.changes.permissions || !review.installed"
            >
              <p
                v-for="resource in review.details.permissions.resources"
                :key="resource.id"
                data-cy="plugin-review-access"
              >
                {{ access(resource) }}: <bdi dir="auto">{{ resource.label }}</bdi>
              </p>
            </template>
            <div class="plugin-actions">
              <button
                class="bb-button bb-button--primary"
                type="button"
                :disabled="busy || !pluginMutationAllowed(card, review.action, review)"
                data-cy="plugin-review-confirm"
                @click="change(review.action, card)"
              >
                {{ review.action === 'install' ? 'Install' : 'Update' }}
              </button>
              <button
                class="bb-button"
                type="button"
                :disabled="busy"
                data-cy="plugin-review-cancel"
                @click="cancelReview"
              >
                {{ words.cancel }}
              </button>
            </div>
          </template>
        </div>
        <div v-else class="plugin-actions">
          <button
            v-if="retryable(card)"
            :disabled="busy"
            type="button"
            class="bb-button bb-button--primary"
            data-cy="plugin-retry"
            @click="retry(card)"
          >
            Try again
          </button>
          <button
            v-else-if="card.installed === false"
            :disabled="busy || cannotStart(card) || !!card.mutationBlocked"
            type="button"
            class="bb-button bb-button--primary"
            :data-cy="needsReview(card) ? 'plugin-review-install' : 'plugin-install'"
            @click="start('install', card)"
          >
            Install
          </button>
          <template v-else-if="card.installed"
            ><button
              v-if="card.updateVersion"
              class="bb-button bb-button--primary"
              :disabled="busy || cannotStart(card) || !!card.mutationBlocked"
              type="button"
              :data-cy="needsReview(card) ? 'plugin-review-update' : 'plugin-update'"
              @click="start('update', card)"
            >
              Update to {{ card.updateVersion }}</button
            ><button
              :disabled="busy || card.state === 'Unavailable'"
              type="button"
              class="bb-button"
              :class="{ 'bb-button--primary': !card.updateVersion }"
              data-cy="plugin-configure"
              @click="configure(card)"
            >
              Configure
            </button></template
          ><button
            v-if="card.action"
            class="bb-button"
            type="button"
            :disabled="busy"
            data-cy="plugin-restart"
            @click="runAction(card)"
          >
            {{ card.action.label }}</button
          ><button
            v-if="card.installed && !retryable(card)"
            class="bb-button"
            :disabled="busy"
            type="button"
            data-cy="plugin-uninstall"
            @click="askUninstall(card)"
          >
            Uninstall
          </button>
        </div>
        <p v-if="card.mutationBlocked" class="plugin-trust" role="status">
          {{ pluginMutationNotice(card.mutationBlocked) }}
        </p>
        <div
          v-if="confirmation?.id === card.id"
          class="plugin-confirmation"
          role="alertdialog"
          :aria-label="`Uninstall ${card.name}`"
          data-cy="plugin-confirmation"
        >
          <p v-if="card.uninstallDeletesData">
            Uninstall {{ card.name }} from all workspaces and delete its local data, including any
            files agents saved with it.
          </p>
          <p v-else>Uninstall {{ card.name }} from all workspaces. Its data will be kept.</p>
          <p v-if="card.uninstallNote">{{ card.uninstallNote }}</p>
          <button
            class="bb-button"
            type="button"
            @click="change('uninstall', card)"
            data-cy="plugin-uninstall-confirm"
          >
            Uninstall</button
          ><button class="bb-button" type="button" @click="confirmation = null">Cancel</button>
        </div>
      </article>
    </div>
  </section>
</template>
<style scoped>
.plugins-section {
  color: var(--text);
  min-width: 0;
  width: 100%;
  max-width: 960px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.plugin-trust {
  margin: 0;
  max-width: 62ch;
  line-height: 1.6;
}
.plugins-list-message {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.plugin-cards {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.plugin-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 22px;
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-card);
  background: var(--panel);
}
h2 {
  margin: 0;
  font-size: var(--type-heading);
  font-weight: var(--fw-bold);
}
.plugin-card-copy {
  min-width: 0;
}
.plugin-name {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  column-gap: 10px;
}
.plugin-name span {
  color: var(--muted);
  font-size: var(--type-small);
}
.plugin-state {
  display: inline-block;
  margin-top: 10px;
  font-weight: var(--fw-bold);
}
.plugin-card p,
.plugin-configuration p {
  margin: 10px 0 0;
  line-height: 1.5;
}
.plugin-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}
button:disabled {
  cursor: default;
  opacity: 0.55;
}
.plugin-review-transfer {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
}
.plugin-card .plugin-review-transfer p {
  margin: 0;
}
.plugin-review-transfer > progress {
  max-width: 320px;
}
.plugin-confirmation {
  border-top: var(--border-width) solid var(--line);
  padding-top: 14px;
}
.plugin-confirmation button {
  margin: 12px 10px 0 0;
}
.plugins-section.configuring {
  flex: 1;
  min-height: 0;
  max-width: none;
}
.plugin-configuration {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}
.plugin-configuration header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.plugin-stage {
  margin-top: 16px;
  width: 100%;
  flex: 1;
  /* The main process opens no plugin screen shorter than this (settings.ts). */
  min-height: 150px;
  box-sizing: border-box;
  border: var(--border-width) solid var(--line);
  border-radius: var(--radius-card);
  overflow: hidden;
  background: var(--panel);
}
.plugin-error {
  margin: 0;
  color: var(--text);
  font-weight: var(--fw-bold);
}

.plugin-configuration-message {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 150px;
  height: 100%;
  gap: 16px;
  padding: 24px;
  box-sizing: border-box;
}
.plugin-configuration-message p {
  margin: 0;
}
</style>
