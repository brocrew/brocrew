package main

import (
	"context"
	"strings"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types/events"
)

// change finds the earlier message that an edit or a deletion names, and what it says now; the key is nil for any other
// message. After an edit the content also holds the file, if there is one.
func change(client *whatsmeow.Client, msg *events.Message) (key *waCommon.MessageKey, words string, content *waE2E.Message) {
	content = unwrapped(msg.Message)
	sealed := content.GetSecretEncryptedMessage()
	switch sealed.GetSecretEncType() {
	case waE2E.SecretEncryptedMessage_MESSAGE_EDIT, waE2E.SecretEncryptedMessage_EVENT_EDIT, waE2E.SecretEncryptedMessage_POLL_EDIT:
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		opened, _ := client.DecryptSecretEncryptedMessage(ctx, &events.Message{Info: msg.Info, Message: content})
		content = unwrapped(opened)
		if inner := content.GetProtocolMessage().GetEditedMessage(); inner != nil {
			content = unwrapped(inner)
		}
		words = extractText(content)
		if words == "" && extractMedia(content).MediaType == "" {
			words = phoneOnly
		}
		return sealed.GetTargetMessageKey(), strings.TrimSpace(edited + " " + words), content
	}
	protocol := content.GetProtocolMessage()
	switch {
	case protocol.GetKey().GetID() == "":
	case protocol.GetType() == waE2E.ProtocolMessage_REVOKE:
		return protocol.GetKey(), deleted, nil
	case protocol.GetType() == waE2E.ProtocolMessage_MESSAGE_EDIT:
		content = unwrapped(protocol.GetEditedMessage())
		words = extractText(content)
		// Without either, it is WhatsApp's own: the sharper copy of a photo that has arrived.
		if words != "" || extractMedia(content).MediaType != "" {
			return protocol.GetKey(), strings.TrimSpace(edited + " " + words), content
		}
	}
	return nil, "", nil
}

// keep stores a message, or what an edit or a deletion makes of an earlier one.
func (s *session) keep(client *whatsmeow.Client, m storedMessage, msg *events.Message) {
	key, words, content := change(client, msg)
	if key == nil {
		content = unwrapped(msg.Message)
		words = extractText(content)
	}
	media := extractMedia(content)
	m.Content, m.MediaType, m.FileName, m.URL, m.MediaKey = words, media.MediaType, media.FileName, media.URL, media.MediaKey
	m.FileSHA256, m.FileEncSHA256, m.FileLength = media.FileSHA256, media.FileEncSHA256, media.FileLength
	switch {
	case key == nil:
		_ = s.store.StoreMessage(m)
	case words == deleted:
		m.ID = key.GetID()
		if !key.GetFromMe() && key.GetParticipant() != "" && key.GetParticipant() != m.Sender {
			// An admin deleted it.
			m.Sender, m.SenderName, m.FromMe = key.GetParticipant(), "", false
		}
		_ = s.store.deleteMessage(m)
	default:
		m.ID = key.GetID()
		_ = s.store.editMessage(m)
	}
}

// editMessage changes the words of a message already here, without a notice. One that isn't here arrives as edited.
func (store *MessageStore) editMessage(m storedMessage) error {
	done, err := store.db.Exec(`UPDATE messages SET content = ? WHERE id = ? AND chat_jid = ? AND content != ? AND content NOT LIKE ?`,
		m.Content, m.ID, m.ChatJID, deleted, missed+"%")
	if err != nil {
		return err
	}
	if n, err := done.RowsAffected(); n > 0 || err != nil {
		return err
	}
	return store.StoreMessage(m)
}

// deleteMessage forgets what a message said and its file. One that isn't here yet is kept as deleted, in case it still comes.
func (store *MessageStore) deleteMessage(m storedMessage) error {
	_, err := store.db.Exec(`INSERT INTO messages (id, chat_jid, sender, sender_name, content, timestamp, is_from_me)
		VALUES (?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id, chat_jid) DO UPDATE SET content = excluded.content, media_type = '', filename = '', url = '',
			media_key = NULL, file_sha256 = NULL, file_enc_sha256 = NULL, file_length = 0`,
		m.ID, m.ChatJID, m.Sender, m.SenderName, m.Content, m.Time.Unix(), m.FromMe)
	return err
}
