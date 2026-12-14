# Messages from plugins

The `conversation-messages-v1` host feature lets a plugin send a message to a conversation. It uses the plugin's existing Node IPC channel and the app's existing supervisor connection. The app delivers the words through ordinary conversation messaging: a busy recipient holds them, a stopped recipient can be started, and the person's Stop and pause rules still apply.

Tool calls carry host-supplied caller context in `_meta['brocrew/conversation']`: the workspace, conversation id and display label. The managed route replaces caller-provided values. Plugins should use this context when an action belongs to the calling conversation.

```ts
import {
  conversationContext,
  conversationMessages,
} from '../../shared/conversation-messages.js'

const messages = conversationMessages()
const caller = conversationContext(request.params._meta)
if (caller) {
  await messages.send({ ...caller, id: event.id, text: event.note })
}
```

The host supplies the sending plugin's identity. The app records the note as a plugin message, with the plugin named in its words. The returned `{ accepted: true }` means ordinary delivery accepted the message; it does not mean the recipient has read it or finished a turn. The ordinary mailbox cancellation and startup-abandonment rules still apply; acceptance does not promise delivery through a crash after admission.

A plugin owns the state of any feature that produces messages, including what remains to be delivered after closure. A disconnected workspace rejects delivery. `messages.onWorkspaceConnected(workspace => ...)` reports when an app reconnects, so a plugin can resume its pending sends without polling. A plugin also resumes its pending work on its own start. It keeps pending state until acceptance, and closes its message handle when it shuts down. A stable event id makes retries after a lost acceptance reply the same recorded message. The ordinary conversation record supplies replay evidence, including conversations replaced by another conversation.

This interface adds no source-specific subscription list or event interpretation to the app.
