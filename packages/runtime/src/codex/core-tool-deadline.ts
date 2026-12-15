const CORE_APPROVAL_WAIT_MS = 24 * 60 * 60 * 1000
// Only a response grace period; it never extends the person's approval window.
const CORE_TOOL_REPLY_GRACE_SECONDS = 60
export const CORE_TOOL_WAIT_SECONDS = CORE_APPROVAL_WAIT_MS / 1000 + CORE_TOOL_REPLY_GRACE_SECONDS
