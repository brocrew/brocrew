import { LONG_TEXT_SAID } from './text-budgets'

export const WORK_FIELD_WORDS = {
  brief: 'A short, self-contained brief. ' + LONG_TEXT_SAID,
  condition:
    'What must be true when this is done, and how to check it. Required. ' + LONG_TEXT_SAID,
  required: 'definition_of_done is required: say what done means and how to check it.',
  blank: 'definition_of_done must not be blank.',
} as const
