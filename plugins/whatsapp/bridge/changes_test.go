package main

import (
	"context"
	"crypto/hkdf"
	"crypto/sha256"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	wastore "go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"go.mau.fi/whatsmeow/util/gcmutil"
	"google.golang.org/protobuf/proto"
)

func text(words string) *waE2E.Message { return &waE2E.Message{Conversation: &words} }

func photo(caption string) *waE2E.Message {
	return &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Caption: &caption, URL: proto.String("https://example.invalid/photo"), MediaKey: []byte{1}}}
}

func names(id string) *waCommon.MessageKey {
	return &waCommon.MessageKey{ID: &id, FromMe: proto.Bool(true)}
}

// edit is as WhatsApp sends it, and as its library then hands it over.
func edit(id string, now *waE2E.Message) *waE2E.Message {
	sent := &waE2E.Message{EditedMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{
		Key: names(id), Type: waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(), EditedMessage: now}}}}
	return (&events.Message{RawMessage: sent}).UnwrapRaw().Message
}

func deletion(id string) *waE2E.Message {
	return &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{Key: names(id), Type: waE2E.ProtocolMessage_REVOKE.Enum()}}
}

func TestAnEditOrADeletionChangesTheMessage(t *testing.T) {
	type step struct {
		id  string
		msg *waE2E.Message
	}
	for name, c := range map[string]struct {
		steps       []step
		text, media string
		notices     int
	}{
		"edited":            {[]step{{"FIRST", text("We meet at 10")}, {"E1", edit("FIRST", text("We meet at 11\nBring oars"))}}, "[Edited] We meet at 11\nBring oars", "", 1},
		"edited twice":      {[]step{{"FIRST", text("10")}, {"E1", edit("FIRST", text("11"))}, {"E2", edit("FIRST", text("12"))}}, "[Edited] 12", "", 1},
		"a caption":         {[]step{{"FIRST", photo("Tuesday")}, {"E1", edit("FIRST", photo("Thursday"))}}, "[Edited] Thursday", "image", 1},
		"a caption removed": {[]step{{"FIRST", photo("Tuesday")}, {"E1", edit("FIRST", photo(""))}}, "[Edited]", "image", 1},
		"a sharper copy is no edit": {[]step{{"FIRST", photo("Tuesday")}, {"E1", edit("FIRST", &waE2E.Message{
			AssociatedChildMessage: &waE2E.FutureProofMessage{Message: photo("")}})}}, "Tuesday", "image", 1},
		"the edit comes first":     {[]step{{"E1", edit("FIRST", text("11"))}, {"FIRST", text("10")}}, "[Edited] 11", "", 1},
		"deleted":                  {[]step{{"FIRST", text("10")}, {"D1", deletion("FIRST")}}, "[Deleted message]", "", 0},
		"a photo deleted":          {[]step{{"FIRST", photo("Tuesday")}, {"D1", deletion("FIRST")}}, "[Deleted message]", "", 0},
		"edited, then deleted":     {[]step{{"FIRST", text("10")}, {"E1", edit("FIRST", text("11"))}, {"D1", deletion("FIRST")}}, "[Deleted message]", "", 0},
		"the deletion comes first": {[]step{{"D1", deletion("FIRST")}, {"FIRST", photo("Tuesday")}, {"E1", edit("FIRST", photo("11"))}}, "[Deleted message]", "", 0},
	} {
		t.Run(name, func(t *testing.T) {
			s := emptyChat(t)
			for i, one := range c.steps {
				s.handleEvent(nil, arrival(one.id, seenAt.Add(time.Duration(i)*time.Second), one.msg))
			}
			rows, notices := arrived(t, s)
			if len(rows) != 1 || notices != c.notices || rows[0].ID != "FIRST" || rows[0].Text != c.text || rows[0].Media != c.media {
				t.Fatalf("%d notices, read as %+v", notices, rows)
			}
			if info, err := s.store.GetMediaInfo("FIRST", boatClub.String()); err != nil || (info.URL != "") != (c.media != "") || (info.MediaKey != nil) != (c.media != "") {
				t.Fatalf("the file: %+v %v", info, err)
			}
		})
	}
}

func TestAChangeGivesNoNoticeAndIsFound(t *testing.T) {
	s := emptyChat(t)
	s.handleEvent(nil, arrival("FIRST", seenAt, text("10")))
	s.handleEvent(nil, arrival("SECOND", seenAt, text("Fine")))
	head, err := s.store.messageEvents(t.Context(), messageEventsQuery{Chat: boatClub.String(), Head: true})
	if err != nil {
		t.Fatal(err)
	}
	s.handleEvent(nil, arrival("E1", seenAt, edit("FIRST", text("11"))))
	s.handleEvent(nil, arrival("D1", seenAt, deletion("SECOND")))
	s.handleEvent(nil, arrival("D2", seenAt, deletion("NEVERSEEN")))
	after := func() int {
		t.Helper()
		page, err := s.store.messageEvents(t.Context(), messageEventsQuery{Chat: boatClub.String(), After: head.Cursor})
		if err != nil {
			t.Fatal(err)
		}
		return len(page.Messages)
	}
	if n := after(); n != 0 {
		t.Fatalf("%d notices", n)
	}
	for words, wanted := range map[string]int{"10": 0, "11": 1, "Fine": 0} {
		if found, err := s.store.listMessages(t.Context(), listQuery{Query: words}); err != nil || len(found) != wanted {
			t.Fatalf("searching %q: %+v %v", words, found, err)
		}
	}
	s.handleEvent(nil, arrival("THIRD", seenAt, text("Next")))
	if n := after(); n != 1 {
		t.Fatalf("the next message: %d notices", n)
	}
}

func TestAMessageAnAdminDeletedKeepsItsSender(t *testing.T) {
	s := emptyChat(t)
	msg := deletion("FIRST")
	msg.ProtocolMessage.Key.FromMe, msg.ProtocolMessage.Key.Participant = proto.Bool(false), proto.String("15550000009@s.whatsapp.net")
	s.handleEvent(nil, arrival("D1", seenAt, msg))
	if rows, _ := arrived(t, s); len(rows) != 1 || rows[0].Sender != "15550000009@s.whatsapp.net" || rows[0].SenderName != "" {
		t.Fatalf("%+v", rows)
	}
}

func TestAnEditOfAMissedMessageIsItsFirstContent(t *testing.T) {
	s := emptyChat(t)
	s.storeMissed(nil, arrival("FIRST", seenAt, nil).Info)
	s.handleEvent(nil, arrival("OTHER", seenAt, text("Meanwhile")))
	s.handleEvent(nil, arrival("E1", seenAt, edit("FIRST", text("11"))))
	page, err := s.store.messageEvents(t.Context(), messageEventsQuery{Chat: boatClub.String(), After: 2})
	if err != nil || len(page.Messages) != 1 || page.Messages[0].ID != "FIRST" {
		t.Fatalf("%+v %v", page, err)
	}
}

type oneSecret struct {
	wastore.MsgSecretStore
	secret []byte
}

func (s oneSecret) GetMessageSecret(context.Context, types.JID, types.JID, types.MessageID) ([]byte, types.JID, error) {
	return s.secret, ines, nil
}

func TestASealedEditIsRead(t *testing.T) {
	secret := []byte("a made-up secret of thirty-two b")
	client := &whatsmeow.Client{Store: &wastore.Device{MsgSecrets: oneSecret{secret: secret}}}
	seal := func(now *waE2E.Message) *waE2E.Message {
		key, err := hkdf.Key(sha256.New, secret, nil, "FIRST"+ines.String()+ines.String()+string(whatsmeow.EncSecretMessageEdit), 32)
		if err != nil {
			t.Fatal(err)
		}
		plain, err := proto.Marshal(now)
		if err != nil {
			t.Fatal(err)
		}
		iv := []byte("twelve bytes")
		payload, err := gcmutil.Encrypt(key, iv, plain, nil)
		if err != nil {
			t.Fatal(err)
		}
		return &waE2E.Message{SecretEncryptedMessage: &waE2E.SecretEncryptedMessage{TargetMessageKey: names("FIRST"), EncIV: iv, EncPayload: payload,
			SecretEncType: waE2E.SecretEncryptedMessage_MESSAGE_EDIT.Enum()}}
	}
	broken := seal(text("11"))
	broken.SecretEncryptedMessage.EncPayload[0] ^= 1
	for name, c := range map[string]struct {
		msg  *waE2E.Message
		text string
	}{
		"as an edit":         {seal(edit("FIRST", text("11"))), "[Edited] 11"},
		"the words alone":    {seal(text("11")), "[Edited] 11"},
		"it can't be opened": {broken, "[Edited] " + phoneOnly},
	} {
		t.Run(name, func(t *testing.T) {
			s := emptyChat(t)
			s.handleEvent(client, arrival("FIRST", seenAt, text("10")))
			s.handleEvent(client, arrival("E1", seenAt, c.msg))
			if rows, notices := arrived(t, s); len(rows) != 1 || notices != 1 || rows[0].Text != c.text {
				t.Fatalf("%d notices, read as %+v", notices, rows)
			}
		})
	}
}

func TestHistoryHoldsTheLastWords(t *testing.T) {
	s := emptyChat(t)
	stamp := uint64(seenAt.Unix())
	past := func(id string, msg *waE2E.Message) *waHistorySync.HistorySyncMsg {
		return &waHistorySync.HistorySyncMsg{Message: &waWeb.WebMessageInfo{MessageTimestamp: &stamp, Message: msg,
			Key: &waCommon.MessageKey{ID: &id, Participant: proto.String(ines.String())}}}
	}
	gone := past("GONE", nil)
	gone.Message.MessageStubType = waWeb.WebMessageInfo_REVOKE.Enum()
	s.handleEvent(nil, arrival("GONE", seenAt, text("Never mind")))
	s.handleEvent(&whatsmeow.Client{}, &events.HistorySync{Data: &waHistorySync.HistorySync{Conversations: []*waHistorySync.Conversation{{
		ID: proto.String(boatClub.String()), Messages: []*waHistorySync.HistorySyncMsg{past("E1", edit("FIRST", text("11"))), past("FIRST", text("10")), gone},
	}}}})
	rows, _ := arrived(t, s)
	read := map[string]string{}
	for _, row := range rows {
		read[row.ID] = row.Text
	}
	if len(rows) != 2 || read["FIRST"] != "[Edited] 11" || read["GONE"] != deleted {
		t.Fatalf("%+v", rows)
	}
}
