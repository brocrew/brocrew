package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func realDir(t *testing.T) string {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return dir
}

func fileRequest(t *testing.T, path string, data []byte, name string) sendFile {
	t.Helper()
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	return sendFile{Path: path, Name: name, Size: int64(len(data))}
}

func TestAnAttachmentComesOnlyFromTheFilesFolder(t *testing.T) {
	root := realDir(t)
	files := filepath.Join(root, "files")
	if err := os.Mkdir(files, 0o700); err != nil {
		t.Fatal(err)
	}
	pdf := []byte("%PDF-1.7\nfictional notes\n")
	inside := fileRequest(t, filepath.Join(files, "notes.pdf"), pdf, "notes.pdf")
	att, code := openAttachment(files, inside)
	if code != "" || att.Mime != "application/pdf" || att.Name != "notes.pdf" {
		t.Fatalf("a PDF in the files folder was refused: %q %+v", code, att)
	}
	att.File.Close()

	outside := fileRequest(t, filepath.Join(root, "elsewhere.pdf"), pdf, "elsewhere.pdf")
	if _, code := openAttachment(files, outside); code != "outside" {
		t.Fatalf("a file outside the folder: %q", code)
	}
	link := filepath.Join(files, "link.pdf")
	if err := os.Symlink(outside.Path, link); err != nil {
		t.Fatal(err)
	}
	if _, code := openAttachment(files, sendFile{Path: link, Name: "link.pdf", Size: inside.Size}); code != "outside" {
		t.Fatalf("a link out of the folder: %q", code)
	}
	if _, code := openAttachment(files, sendFile{Path: files + "/../elsewhere.pdf", Name: "x.pdf", Size: inside.Size}); code != "outside" {
		t.Fatalf("a path that climbs out: %q", code)
	}
	hard := filepath.Join(files, "second-name.pdf")
	if err := os.Link(inside.Path, hard); err != nil {
		t.Fatal(err)
	}
	if _, code := openAttachment(files, inside); code != "invalid_request" {
		t.Fatalf("a hard-linked file: %q", code)
	}
	fake := fileRequest(t, filepath.Join(files, "report.pdf"), []byte("not a pdf at all"), "report.pdf")
	att, code = openAttachment(files, fake)
	if code != "" || att.Mime != mimeOctet || att.Kind != "document" || att.Name != "report.pdf" {
		t.Fatalf("a .pdf that is no PDF: %q %+v", code, att)
	}
	att.File.Close()
}

func TestAQRCodeIsAPatternOnly(t *testing.T) {
	view, err := qrPattern("fictional-pairing-payload,abc,def,ghi", time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	if view.Size < 21 || len(view.Bits) != view.Size*view.Size || strings.Trim(view.Bits, "01") != "" {
		t.Fatalf("not a square bit pattern: size %d, %d bits", view.Size, len(view.Bits))
	}
	if strings.Contains(view.Bits, "fictional") || view.ExpiresAt <= time.Now().UnixMilli() {
		t.Fatal("the pattern carries the payload or no future expiry")
	}
}

func fictionalStore(t *testing.T) *MessageStore {
	t.Helper()
	store, err := openMessageStore(filepath.Join(t.TempDir(), "messages.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	base := time.Unix(1_800_000_000, 0)
	chats := []struct{ jid, name string }{
		{"120363000000000001@g.us", "Harbour Rowing Club"},
		{"15550000001@s.whatsapp.net", "Ines Calder"},
		{"15550000002@s.whatsapp.net", "50% Off Bakery"},
	}
	for i, c := range chats {
		if err := store.StoreChat(c.jid, c.name, base.Add(time.Duration(i)*time.Hour)); err != nil {
			t.Fatal(err)
		}
	}
	messages := []storedMessage{
		{ID: "MSG00001", ChatJID: chats[0].jid, Sender: chats[1].jid, SenderName: "Ines", Content: "Training moves to Thursday", Time: base},
		{ID: "MSG00002", ChatJID: chats[0].jid, Sender: chats[2].jid, Content: "Thursday works", Time: base.Add(time.Minute)},
		{ID: "MSG00003", ChatJID: chats[0].jid, Sender: chats[1].jid, MediaType: "image", Time: base.Add(2 * time.Minute)},
		{ID: "MSG00004", ChatJID: chats[1].jid, Sender: chats[1].jid, Content: "See you at the boathouse", Time: base.Add(3 * time.Minute)},
	}
	for _, m := range messages {
		if err := store.StoreMessage(m); err != nil {
			t.Fatal(err)
		}
	}
	return store
}

func TestReadingTheStore(t *testing.T) {
	store := fictionalStore(t)
	chats, err := store.listChats(t.Context(), listQuery{Query: "rowing"})
	if err != nil || len(chats) != 1 || !chats[0].Group || chats[0].Name != "Harbour Rowing Club" {
		t.Fatalf("chat search: %+v %v", chats, err)
	}
	if chats, _ := store.listChats(t.Context(), listQuery{Query: "%"}); len(chats) != 1 || chats[0].Name != "50% Off Bakery" {
		t.Fatalf("a %% in a search matches only itself: %+v", chats)
	}
	messages, err := store.listMessages(t.Context(), listQuery{Chat: "120363000000000001@g.us"})
	if err != nil || len(messages) != 3 || messages[0].ID != "MSG00003" || messages[2].SenderName != "Ines" {
		t.Fatalf("messages of one chat, newest first: %+v %v", messages, err)
	}
	if messages[1].SenderName != "50% Off Bakery" {
		t.Fatalf("a sender with no name of their own goes by their chat's name: %+v", messages[1])
	}
	found, _ := store.listMessages(t.Context(), listQuery{Query: "thursday"})
	if len(found) != 2 {
		t.Fatalf("search across chats: %+v", found)
	}
	window, _ := store.listMessages(t.Context(), listQuery{Chat: "120363000000000001@g.us", After: 1_800_000_000, Before: 1_800_000_120})
	if len(window) != 1 || window[0].ID != "MSG00002" {
		t.Fatalf("messages between two times: %+v", window)
	}
	if _, err := store.GetMediaInfo("MSG09999", "120363000000000001@g.us"); err != errNoMessage {
		t.Fatalf("an unknown message: %v", err)
	}
	contacts, _ := store.searchContacts(t.Context(), "c")
	for _, c := range contacts {
		if strings.HasSuffix(c.JID, "@g.us") {
			t.Fatal("a group listed as a contact")
		}
	}
}

func TestLocalReadsHonorCanceledContext(t *testing.T) {
	store := fictionalStore(t)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := store.listChats(ctx, listQuery{}); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled chats query: %v", err)
	}
	if _, err := store.listMessages(ctx, listQuery{}); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled messages query: %v", err)
	}
	if _, err := store.searchContacts(ctx, "Ines"); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled contacts query: %v", err)
	}
}

func TestScopedReadsFilterBeforePagination(t *testing.T) {
	store := fictionalStore(t)
	token := strings.Repeat("t", 40)
	api := newAPI(config{Token: token}, &session{store: store}, func() {})
	selected := []string{"120363000000000001@g.us"}
	for i := 1; i < 1024; i++ {
		selected = append(selected, fmt.Sprintf("120363%012d@g.us", i+10))
	}
	manyGroups, err := json.Marshal(listQuery{Chats: selected, Limit: 1})
	if err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		route, body string
		want        int
		chat        string
	}{
		{"/chats", `{"limit":1}`, 1, "15550000002@s.whatsapp.net"},
		{"/chats", `{"chats":["120363000000000001@g.us"],"limit":1}`, 1, "120363000000000001@g.us"},
		{"/chats", `{"chats":["120363000000000001@g.us"],"limit":1,"page":1}`, 0, ""},
		{"/chats", `{"chats":[]}`, 0, ""},
		{"/chats", string(manyGroups), 1, "120363000000000001@g.us"},
		{"/chats", `{"chats":["120363000000000001@g.us"],"query":"Ines"}`, 0, ""},
		{"/messages", `{"limit":1}`, 1, "15550000001@s.whatsapp.net"},
		{"/messages", `{"chats":["120363000000000001@g.us"],"limit":1}`, 1, "120363000000000001@g.us"},
		{"/messages", `{"chats":["120363000000000001@g.us"],"query":"Thursday"}`, 2, "120363000000000001@g.us"},
		{"/messages", `{"chats":["120363000000000001@g.us"],"chat":"15550000001@s.whatsapp.net"}`, 0, ""},
		{"/messages", `{"chats":[]}`, 0, ""},
	} {
		t.Run(test.route+test.body, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodPost, test.route, strings.NewReader(test.body))
			request.Header.Set("Authorization", "Bearer "+token)
			request.Header.Set("Content-Type", "application/json")
			reply := httptest.NewRecorder()
			api.ServeHTTP(reply, request)
			if reply.Code != http.StatusOK {
				t.Fatalf("read failed: %d %s", reply.Code, reply.Body.String())
			}
			var result struct {
				Chats    []chatRow    `json:"chats"`
				Messages []messageRow `json:"messages"`
			}
			if err := json.Unmarshal(reply.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			if test.route == "/chats" {
				if len(result.Chats) != test.want {
					t.Fatalf("chats: %+v", result.Chats)
				}
				for _, row := range result.Chats {
					if row.JID != test.chat {
						t.Fatalf("unexpected chat: %+v", row)
					}
				}
			} else {
				if len(result.Messages) != test.want {
					t.Fatalf("messages: %+v", result.Messages)
				}
				for _, row := range result.Messages {
					if row.Chat != test.chat {
						t.Fatalf("unexpected message: %+v", row)
					}
				}
			}
		})
	}
}

func TestAnOwnSendIsRecordedAsSentByAnAgent(t *testing.T) {
	store := fictionalStore(t)
	stamp := time.Unix(1_800_100_000, 0)
	if err := store.StoreMessage(storedMessage{ID: "OWN00001", ChatJID: "120363000000000001@g.us", Sender: "me", Content: "🤖 Boats are booked", FromMe: true, Time: stamp}); err != nil {
		t.Fatal(err)
	}
	if err := store.markSentByAgent("OWN00001", "120363000000000001@g.us", stamp); err != nil {
		t.Fatal(err)
	}
	// A later copy of the same message must not clear the flag.
	if err := store.StoreMessage(storedMessage{ID: "OWN00001", ChatJID: "120363000000000001@g.us", Sender: "me", Content: "🤖 Boats are booked", FromMe: true, Time: stamp}); err != nil {
		t.Fatal(err)
	}
	messages, _ := store.listMessages(t.Context(), listQuery{Chat: "120363000000000001@g.us", Limit: 1})
	if len(messages) != 1 || !messages[0].SentByAgent || !messages[0].FromMe {
		t.Fatalf("own send: %+v", messages)
	}
	chats, _ := store.listChats(t.Context(), listQuery{})
	if chats[0].JID != "120363000000000001@g.us" {
		t.Fatal("the chat did not move to the top")
	}
}

func TestAChosenGroupDoesNotNeedAnotherLookup(t *testing.T) {
	for _, group := range []string{"120363000000000001@g.us", "15550000001-1234567890@g.us"} {
		jid, ok := groupJID(group)
		if !ok || jid.String() != group {
			t.Fatalf("the group chosen by Node was refused: %s", group)
		}
	}
}

func TestAPersonIsNeverAGroup(t *testing.T) {
	for _, jid := range []string{"15550000001@s.whatsapp.net", "15550000001@lid", "status@broadcast", "not a jid", "120363000000000001:2@g.us"} {
		if _, ok := groupJID(jid); ok {
			t.Fatalf("%s was taken for a group", jid)
		}
	}
}

func TestTheAPIAnswersOnlyItsToken(t *testing.T) {
	token := strings.Repeat("t", 40)
	s := &session{state: stateUnlinked}
	api := newAPI(config{Token: token}, s, func() {})
	for _, c := range []struct {
		header, origin string
		want           int
	}{
		{"", "", http.StatusUnauthorized},
		{"Bearer " + strings.Repeat("x", 40), "", http.StatusUnauthorized},
		{"Bearer " + token, "http://example.invalid", http.StatusUnauthorized},
		{"Bearer " + token, "", http.StatusOK},
	} {
		request := httptest.NewRequest(http.MethodGet, "/status", nil)
		if c.header != "" {
			request.Header.Set("Authorization", c.header)
		}
		if c.origin != "" {
			request.Header.Set("Origin", c.origin)
		}
		response := httptest.NewRecorder()
		api.ServeHTTP(response, request)
		if response.Code != c.want {
			t.Fatalf("%q/%q: %d", c.header, c.origin, response.Code)
		}
		if c.want == http.StatusOK {
			var view statusView
			if json.Unmarshal(response.Body.Bytes(), &view) != nil || view.State != stateUnlinked || view.QR != nil {
				t.Fatalf("status: %s", response.Body.String())
			}
		}
	}
	logout := httptest.NewRequest(http.MethodPost, "/unlink", strings.NewReader(`{}`))
	logout.Header.Set("Authorization", "Bearer "+token)
	logout.Header.Set("Content-Type", "application/json")
	answer := httptest.NewRecorder()
	api.ServeHTTP(answer, logout)
	if answer.Code != http.StatusOK || strings.TrimSpace(answer.Body.String()) != `{"confirmed":true,"ok":true}` {
		t.Fatalf("logging out with nothing linked: %d %s", answer.Code, answer.Body.String())
	}
	request := httptest.NewRequest(http.MethodPost, "/send", strings.NewReader(`{"group":"x","text":"hello","extra":1}`))
	request.Header.Set("Authorization", "Bearer "+token)
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()
	api.ServeHTTP(response, request)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("an unknown field: %d", response.Code)
	}
}

func TestOutgoingFileOverFormerSizeCap(t *testing.T) {
	root := realDir(t)
	file := fileRequest(t, filepath.Join(root, "large.pdf"), []byte("%PDF-1.7\n"), "large.pdf")
	file.Size = 101 << 20
	if err := os.Truncate(file.Path, file.Size); err != nil {
		t.Fatal(err)
	}
	att, code := openAttachment(root, file)
	if code != "" {
		t.Fatalf("over-100-MiB outgoing file refused: %q", code)
	}
	defer att.File.Close()
	if att.Size != file.Size || att.Kind != "document" || att.Mime != "application/pdf" {
		t.Fatalf("outgoing file: %+v", att)
	}
}
