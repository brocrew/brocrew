package main

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
)

var (
	boatClub = types.NewJID("120363000000000001", types.GroupServer)
	ines     = types.NewJID("15550000001", types.DefaultUserServer)
	seenAt   = time.Unix(1_800_000_000, 0)
)

func arrival(id string, at time.Time, msg *waE2E.Message) *events.Message {
	return &events.Message{Message: msg, Info: types.MessageInfo{ID: id, PushName: "Ines", Timestamp: at,
		MessageSource: types.MessageSource{Chat: boatClub, Sender: ines, IsGroup: true}}}
}

func location(latitude, longitude float64, name, address string) *waE2E.LocationMessage {
	return &waE2E.LocationMessage{DegreesLatitude: &latitude, DegreesLongitude: &longitude, Name: &name, Address: &address}
}

func live(latitude float64) *waE2E.Message {
	return &waE2E.Message{LiveLocationMessage: &waE2E.LiveLocationMessage{DegreesLatitude: &latitude, DegreesLongitude: proto.Float64(-0.5)}}
}

// arrived gives what an agent reads, newest first, and how many notices a watching conversation gets.
func arrived(t *testing.T, s *session) ([]messageRow, int) {
	t.Helper()
	rows, err := s.store.listMessages(t.Context(), listQuery{Chat: boatClub.String(), Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	page, err := s.store.messageEvents(t.Context(), messageEventsQuery{Chat: boatClub.String()})
	if err != nil {
		t.Fatal(err)
	}
	return rows, len(page.Messages)
}

func emptyChat(t *testing.T) *session {
	t.Helper()
	store, err := openMessageStore(t.TempDir() + "/messages.db")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	if err := store.StoreChat(boatClub.String(), "Harbour Rowing Club", seenAt); err != nil {
		t.Fatal(err)
	}
	return &session{store: store}
}

func TestEveryKindOfMessageArrives(t *testing.T) {
	poll := &waE2E.PollCreationMessage{Name: proto.String("Which day?"),
		Options: []*waE2E.PollCreationMessage_Option{{OptionName: proto.String("Tuesday")}, {OptionName: proto.String("Thursday")}}}
	bo := &waE2E.ContactMessage{DisplayName: proto.String("Bo Ferris"),
		Vcard: proto.String("BEGIN:VCARD\r\nFN:Bo Ferris\r\nitem1.TEL;waid=15550000002:+1 555 000 0002\r\nEND:VCARD")}
	unknown := &waE2E.Message{}
	if err := proto.Unmarshal([]byte{0xfa, 0x7f, 0x01, 0x61}, unknown); err != nil {
		t.Fatal(err)
	}
	for name, c := range map[string]struct {
		msg         *waE2E.Message
		text, media string
	}{
		"location": {&waE2E.Message{LocationMessage: location(51.25, -0.5, "Harbour Café", "1 Quay Street\nExampleton")},
			"[Location] 51.250000, -0.500000 · Harbour Café · 1 Quay Street Exampleton", ""},
		"location without a place": {&waE2E.Message{LocationMessage: location(-3.5, 0, "", "")}, "[Location] -3.500000, 0.000000", ""},
		"live location":            {live(51.25), "[Live location, position when sent] 51.250000, -0.500000", ""},
		"contact":                  {&waE2E.Message{ContactMessage: bo}, "[Contact] Bo Ferris +1 555 000 0002", ""},
		"contacts": {&waE2E.Message{ContactsArrayMessage: &waE2E.ContactsArrayMessage{Contacts: []*waE2E.ContactMessage{bo, {DisplayName: proto.String("Cy Dell")}}}},
			"[Contacts] Bo Ferris +1 555 000 0002 · Cy Dell", ""},
		"poll":                  {&waE2E.Message{PollCreationMessageV3: poll}, "[Poll] Which day? · Tuesday / Thursday", ""},
		"event":                 {&waE2E.Message{EventMessage: &waE2E.EventMessage{Name: proto.String("Regatta"), StartTime: proto.Int64(1_800_000_000), Location: location(51.25, -0.5, "Boathouse", "")}}, "[Event] Regatta · 2027-01-15T08:00:00Z · 51.250000, -0.500000 · Boathouse", ""},
		"sticker":               {&waE2E.Message{StickerMessage: &waE2E.StickerMessage{Emojis: proto.String("🚣")}}, "[Sticker] 🚣", ""},
		"voice":                 {&waE2E.Message{AudioMessage: &waE2E.AudioMessage{PTT: proto.Bool(true)}}, "", "audio"},
		"round video":           {&waE2E.Message{PtvMessage: &waE2E.VideoMessage{}}, "", "video"},
		"group invitation":      {&waE2E.Message{GroupInviteMessage: &waE2E.GroupInviteMessage{}}, "[Group invite message] " + phoneOnly, ""},
		"for the phone only":    {&waE2E.Message{PlaceholderMessage: &waE2E.PlaceholderMessage{}}, "[Message for the phone only] " + phoneOnly, ""},
		"newer than the plugin": {unknown, "[Message of an unknown kind] " + phoneOnly, ""},
		"in an envelope": {&waE2E.Message{EphemeralMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{LocationMessage: location(1, 2, "", "")}}},
			"[Location] 1.000000, 2.000000", ""},
		"with a key": {&waE2E.Message{SenderKeyDistributionMessage: &waE2E.SenderKeyDistributionMessage{}, LocationMessage: location(1, 2, "", "")},
			"[Location] 1.000000, 2.000000", ""},
	} {
		t.Run(name, func(t *testing.T) {
			s := emptyChat(t)
			s.handleEvent(nil, arrival("KIND0001", seenAt, c.msg))
			rows, notices := arrived(t, s)
			if len(rows) != 1 || notices != 1 || rows[0].Text != c.text || rows[0].Media != c.media {
				t.Fatalf("%d notices, read as %+v", notices, rows)
			}
		})
	}
}

func TestWhatIsNoMessageStaysQuiet(t *testing.T) {
	fields := (&waE2E.Message{}).ProtoReflect().Descriptor().Fields()
	for name := range background {
		if fields.ByName(name) == nil {
			t.Errorf("WhatsApp has no %s", name)
		}
	}
	s := emptyChat(t)
	for i, msg := range []*waE2E.Message{
		nil,
		{},
		{ReactionMessage: &waE2E.ReactionMessage{Text: proto.String("👍")}},
		{PollUpdateMessage: &waE2E.PollUpdateMessage{}},
		{ProtocolMessage: &waE2E.ProtocolMessage{}},
		{SenderKeyDistributionMessage: &waE2E.SenderKeyDistributionMessage{}, MessageContextInfo: &waE2E.MessageContextInfo{}},
	} {
		s.handleEvent(nil, arrival(fmt.Sprintf("QUIET%03d", i), seenAt, msg))
	}
	if rows, notices := arrived(t, s); len(rows) != 0 || notices != 0 {
		t.Fatalf("%d notices: %+v", notices, rows)
	}
}

func TestAMovingLocationIsOneMessage(t *testing.T) {
	s := emptyChat(t)
	for i := range 30 {
		s.handleEvent(nil, arrival(fmt.Sprintf("LIVE%04d", i), seenAt.Add(time.Duration(i)*time.Minute), live(float64(i))))
	}
	rows, notices := arrived(t, s)
	if len(rows) != 1 || notices != 1 || !strings.Contains(rows[0].Text, "29.000000") {
		t.Fatalf("%d notices: %+v", notices, rows)
	}
	s.handleEvent(nil, arrival("LATER001", seenAt.Add(2*time.Hour), live(60)))
	if _, notices := arrived(t, s); notices != 2 {
		t.Fatalf("shared again two hours later: %d notices", notices)
	}
}

func TestAMessageThatDoesNotComeThroughIsSeen(t *testing.T) {
	s := emptyChat(t)
	info := arrival("MISSED01", seenAt, nil).Info
	info.MediaType = "livelocation"
	cursor := int64(0)
	next := func(step, text string, notices int) {
		t.Helper()
		page, err := s.store.messageEvents(t.Context(), messageEventsQuery{Chat: boatClub.String(), After: cursor})
		if err != nil || len(page.Messages) != notices {
			t.Fatalf("%s: %d notices instead of %d %v", step, len(page.Messages), notices, err)
		}
		cursor = page.Cursor
		for _, row := range first(arrived(t, s)) {
			if row.ID == "MISSED01" && row.Text != text {
				t.Fatalf("%s: read as %q", step, row.Text)
			}
		}
	}
	line := missed + " livelocation · " + phoneOnly
	s.storeMissed(nil, info)
	next("missed", line, 1)
	s.storeMissed(nil, info)
	next("missed again", line, 0)
	s.handleEvent(nil, arrival("OTHER001", seenAt, &waE2E.Message{Conversation: proto.String("Meanwhile")}))
	next("another message", line, 1)
	late := arrival("MISSED01", seenAt, &waE2E.Message{Conversation: proto.String("Here after all")})
	s.handleEvent(nil, late)
	next("its content comes late", "Here after all", 1)
	s.storeMissed(nil, info)
	s.handleEvent(nil, late)
	next("nothing new", "Here after all", 0)
	if rows, _ := arrived(t, s); len(rows) != 2 {
		t.Fatalf("%+v", rows)
	}
}

func first(rows []messageRow, _ int) []messageRow { return rows }

func TestOnlyAVisibleMessageIsMissed(t *testing.T) {
	before := secondTry
	secondTry = 0
	t.Cleanup(func() { secondTry = before })
	s := emptyChat(t)
	hidden := &events.UndecryptableMessage{Info: arrival("HIDDEN01", seenAt, nil).Info, DecryptFailMode: events.DecryptFailHide}
	s.handleEvent(nil, hidden)
	s.handleEvent(nil, &events.UndecryptableMessage{Info: arrival("SHOWN001", seenAt, nil).Info, IsUnavailable: true})
	for range 100 {
		if _, notices := arrived(t, s); notices > 0 {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if rows, _ := arrived(t, s); len(rows) != 1 || rows[0].ID != "SHOWN001" {
		t.Fatalf("%+v", rows)
	}
}

func TestHistoryKeepsEveryKind(t *testing.T) {
	s := emptyChat(t)
	stamp := uint64(seenAt.Unix())
	s.handleEvent(&whatsmeow.Client{}, &events.HistorySync{Data: &waHistorySync.HistorySync{Conversations: []*waHistorySync.Conversation{{
		ID: proto.String(boatClub.String()),
		Messages: []*waHistorySync.HistorySyncMsg{{Message: &waWeb.WebMessageInfo{
			Key: &waCommon.MessageKey{ID: proto.String("PAST0001"), Participant: proto.String(ines.String())}, MessageTimestamp: &stamp,
			Message: &waE2E.Message{EphemeralMessage: &waE2E.FutureProofMessage{Message: &waE2E.Message{LocationMessage: location(1, 2, "", "")}}},
		}}},
	}}}})
	if rows, _ := arrived(t, s); len(rows) != 1 || rows[0].Text != "[Location] 1.000000, 2.000000" {
		t.Fatalf("%+v", rows)
	}
}
