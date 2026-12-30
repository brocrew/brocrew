interface NoticeFix {
  label: string
  press: () => void
}

/** A reason Send can't go, in a person's words, with the presses that fix it when there are any. */
export interface SendBlock {
  words: string
  /** Gone again in a moment: said on the button alone, with no line above the box. */
  brief?: boolean
  fixes?: readonly NoticeFix[]
}
