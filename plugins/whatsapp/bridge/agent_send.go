package main

import (
	"context"
	"strings"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
)

type agentSender interface {
	GenerateMessageID() types.MessageID
	SendMessage(context.Context, types.JID, *waE2E.Message, ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error)
}

// Carry origin to other linked devices without changing the person's optional text prefix.
// Keep the library's fresh nonce. Zero origin marks a send without caller metadata.
func sendAgentMessage(ctx context.Context, client agentSender, jid types.JID, message *waE2E.Message, origin string) (whatsmeow.SendResponse, error) {
	if origin == "" {
		origin = strings.Repeat("0", 32)
	}
	id := "3EB0BC01" + origin + strings.TrimPrefix(client.GenerateMessageID(), whatsmeow.WebMessageIDPrefix)
	return client.SendMessage(ctx, jid, message, whatsmeow.SendRequestExtra{ID: id})
}
