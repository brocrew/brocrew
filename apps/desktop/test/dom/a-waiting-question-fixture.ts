import { combinedPersonsQueue } from '../helpers/combined-persons-queue'
import { askedOfAPerson, routedProviderQuestion } from '../helpers/queue-fixtures'
import { installRuntimeScreenFixture, runtime } from './runtime-screen-fixture'

const prompt = 'Which sample report should I use?'

/** One fictional question for a person, with two options, as Waiting on you lists it. */
export const sampleQuestion = routedProviderQuestion(
  askedOfAPerson({ requestId: 'req_sample', askedBy: 'sess_sample' }),
  () => 'Ada',
  undefined,
  {
    raisedBy: 'this-app',
    asked: {
      prompt,
      context: null,
      passedUp: false,
      parts: [{ id: 'answer', prompt, options: [{ label: 'First' }, { label: 'Second' }] }],
    },
  },
)

/** The queue answers from the runtime double, and the screen is installed over it. */
export function installAWaitingQuestion(): void {
  runtime.personsQueue.mockReset().mockImplementation(() => combinedPersonsQueue(runtime))
  installRuntimeScreenFixture()
}
