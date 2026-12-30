"""Apply the approved message-box wording where the paused-queue change meets the prior trial."""

COMPOSER = 'apps/desktop/src/renderer/src/components/PromptComposer.vue'
FOOT_TEST = 'apps/desktop/test/dom/words-typed-during-a-turn-say-not-sent-yet.dom.test.ts'


def replace_exact(text, before, after):
    if text.count(before) != 1:
        raise ValueError(f'expected one occurrence of {before[:90]!r}')
    return text.replace(before, after)


def composer(current):
    if "import { everyoneIsPaused } from '../composables/usePause'" not in current:
        current = replace_exact(
            current,
            "import { useMessageBoxOnScreen } from '../composables/useMessageBoxOnScreen'",
            "import { useMessageBoxOnScreen } from '../composables/useMessageBoxOnScreen'\n"
            "import { everyoneIsPaused } from '../composables/usePause'",
        )
    return replace_exact(
        current,
        """          <template v-if="busyChoices"
            >Not sent yet · Queue sends it when {{ who }} finishes.
          </template>
          <template v-else-if="text.trim()">Not sent yet · Answer above first. </template>
          <template v-if="canInterrupt && !touch"><strong>Esc</strong> stops the agent.</template>""",
        """          <template v-if="busyChoices && everyoneIsPaused"
            >Not sent yet · Queue sends it after Resume</template
          >
          <template v-else>
            <template v-if="state === 'frozen' && text.trim()"
              >Not sent yet · Answer above first.
            </template>
            <template v-if="canInterrupt && !touch"><strong>Esc</strong> stops the agent.</template>
          </template>""",
    )


def test(incoming):
    text = replace_exact(
        incoming,
        "import { agentName } from '../../src/shared/runtime-ipc'\n",
        '',
    )
    text = replace_exact(
        text,
        "const WHO = agentName(META.profileId, null)\nconst NOT_SENT = `Not sent yet · Queue sends it when ${WHO} finishes`",
        "const RUNNING_HINT = 'Esc stops the agent.'",
    )
    return text.replace('NOT_SENT', 'RUNNING_HINT').replace(
        'the foot says they are not sent yet, in one line drawn whole',
        'the Escape hint is drawn whole while the agent works',
    ).replace(
        'the not-sent-yet line',
        'the Escape hint',
    )
