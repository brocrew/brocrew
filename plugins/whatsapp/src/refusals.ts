import { PublicToolError } from './shared/toolServer.js'

export const REFUSALS = Object.freeze({
  'read-off':
    'Reading WhatsApp is turned off. The person can turn on Read conversations in Settings → Plugins → WhatsApp.',
  'cannot-write':
    "You can't write to this group. Use list_groups to see the groups you can write to; the person can allow others in Settings → Plugins → WhatsApp.",
  'no-connection':
    "WhatsApp can't be reached right now. Try again in a minute; if it stays like this, the person can check the internet connection.",
  'not-linked':
    "WhatsApp isn't linked. The person can link a phone in Settings → Plugins → WhatsApp.",
  'two-groups': "Two groups have this name. Use the group's id from list_groups.",
  'file-type': "This file can't be sent: its type isn't allowed.",
  'no-media': 'Media unavailable. Try another message.',
  'media-not-fetched':
    "This photo or file couldn't be fetched from WhatsApp. Try again in a minute; if it stays like this, WhatsApp may no longer have it.",
  'cannot-answer': "WhatsApp can't answer that right now. Try again in a minute.",
  busy: 'Plugin busy. Try again.',
  'not-sent':
    "This message was not sent: it didn't get through to WhatsApp. Try again in a minute; if it stays like this, the person can check the internet connection.",
  'maybe-sent':
    "It isn't known whether this message was sent. Look in the group, or ask the person, before you send it again.",
})
export type RefusalCode = keyof typeof REFUSALS | 'file'

/** What goes with an empty list of groups. */
export const NO_GROUP =
  'No group can be written to yet. The person can turn on "Can write" for a group in Settings → Plugins → WhatsApp.'

/** The file line names the folder an agent can put files in. */
export const fileRefusal = (folder: string): string => `Only files in ${folder} can be sent.`

export function createRefusal(files: string) {
  return (code: RefusalCode): PublicToolError =>
    new PublicToolError(code === 'file' ? fileRefusal(files) : REFUSALS[code])
}
