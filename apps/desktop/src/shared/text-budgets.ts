/**
 * How long text, files and answers may be: every budget BroCrew keeps on them, in one place.
 *
 * The rule: a reply, an answer, a brief, a done condition, a question, its options or a message is
 * never refused for its length. A text past {@link INLINE_TEXT_CHARS} is kept whole as a file, and
 * the message holds its start and points to the file. A row or a screen that shows a long text
 * shows its first {@link PREVIEW_CHARS} and marks it cut.
 *
 * Short fields keep a cap and refuse past it: a status line, a server's `reaches` and a person's
 * note at {@link PREVIEW_CHARS}, current rules at {@link CURRENT_RULES_CHARS}, a reply's saved-method
 * report at {@link SAVED_METHOD_CHARS}. The other numbers here are real bounds on a path, on a
 * message's attachments and on what a launch prompt carries.
 */

/** Past this many UTF-16 units, a text is kept as a file and the message holds its start. */
export const INLINE_TEXT_CHARS = 2_000

/** What is on the person's screen, told to their assistant beside their words. */
export const ON_SCREEN_CHARS = 6_000

/** What a tool's description says about {@link INLINE_TEXT_CHARS}. */
export const LONG_TEXT_SAID = `Anything over ${INLINE_TEXT_CHARS.toLocaleString('en-US')} characters arrives as a file the reader is pointed to.`

/**
 * How much of a long text a stored row or a screen holds, in UTF-16 units: an answer's card, a
 * message's words, a status line. A cut one is marked `clipped`; the whole text is kept elsewhere.
 */
export const PREVIEW_CHARS = 1_280

/** How long a reply's own report of a saved method may be. */
export const SAVED_METHOD_CHARS = 200

/** How long a conversation's current rules may be: every turn's footer shows them. */
export const CURRENT_RULES_CHARS = 320

/** How many paths one message may carry: a bound on the wire and on its stored row. */
export const MAX_HANDED_PATHS = 10

/** How long one handed path may be: a bound on the wire. */
export const MAX_PATH_CHARS = 4096
