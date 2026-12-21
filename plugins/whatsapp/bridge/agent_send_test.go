package main

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
)

type recordingAgentSender struct {
	ids  []string
	next int
}

func (s *recordingAgentSender) GenerateMessageID() types.MessageID {
	s.next++
	return fmt.Sprintf("3EB0%018X", s.next)
}

func (s *recordingAgentSender) SendMessage(_ context.Context, _ types.JID, _ *waE2E.Message, extra ...whatsmeow.SendRequestExtra) (whatsmeow.SendResponse, error) {
	id := extra[0].ID
	s.ids = append(s.ids, id)
	return whatsmeow.SendResponse{ID: id}, nil
}

func TestEveryAgentSendPartCarriesOriginAndFreshNonce(t *testing.T) {
	origin := strings.Repeat("A1", 16)
	client := &recordingAgentSender{}
	jid, _ := groupJID("120363000000000001@g.us")
	parts := []*waE2E.Message{{}}
	for _, kind := range []string{"image", "video", "document", "audio"} {
		parts = append(parts, buildMediaMessages(attachment{Kind: kind}, "Caption", whatsmeow.UploadResponse{})...)
	}
	for _, message := range parts {
		response, err := sendAgentMessage(t.Context(), client, jid, message, origin)
		if err != nil || response.ID != client.ids[len(client.ids)-1] {
			t.Fatalf("send response lost: %+v %v", response, err)
		}
	}
	seen := map[string]bool{}
	for _, id := range client.ids {
		if len(id) != 58 || !strings.HasPrefix(id, "3EB0BC01"+origin) || seen[id] {
			t.Fatalf("origin or fresh nonce lost: %q", id)
		}
		seen[id] = true
	}
	response, err := sendAgentMessage(t.Context(), client, jid, &waE2E.Message{}, "")
	if err != nil || !strings.HasPrefix(response.ID, "3EB0BC01"+strings.Repeat("0", 32)) {
		t.Fatalf("send without caller was not agent-marked: %+v %v", response, err)
	}
}

func TestAgentOriginSurvivesOtherDeviceStoreBeforeLocalFlag(t *testing.T) {
	client := &recordingAgentSender{}
	jid, _ := groupJID("120363000000000001@g.us")
	response, err := sendAgentMessage(t.Context(), client, jid, &waE2E.Message{}, strings.Repeat("A1", 16))
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		store := fictionalStore(t)
		if err := store.StoreMessage(storedMessage{ID: response.ID, ChatJID: jid.String(), FromMe: true, Content: "Boats are booked"}); err != nil {
			t.Fatal(err)
		}
		page, err := store.messageEvents(t.Context(), messageEventsQuery{Chat: jid.String(), After: 4})
		if err != nil || len(page.Messages) != 1 || page.Messages[0].ID != response.ID {
			t.Fatalf("wire identity lost in other device store: %+v %v", page, err)
		}
	}
}
