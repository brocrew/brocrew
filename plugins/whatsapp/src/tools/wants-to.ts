/**
 * What each tool does, in the words a person reads when an agent has to ask: "BroBot wants to …".
 * They have to be true for every call of the tool; what exactly is asked stands below them.
 */
export const WANTS_TO: Readonly<Record<string, string>> = {
  list_chats: 'see your WhatsApp chats',
  read_messages: 'read messages in a WhatsApp chat',
  search_messages: 'search your WhatsApp messages',
  search_contacts: 'search your WhatsApp contacts',
  get_media: 'save a photo or file from a WhatsApp chat',
  list_groups: 'see which WhatsApp groups it may write to',
  send_to_group: 'send a message to a WhatsApp group',
  subscribe_group: 'be told about new messages in a WhatsApp group',
  unsubscribe_group: 'stop being told about new messages in a WhatsApp group',
}
