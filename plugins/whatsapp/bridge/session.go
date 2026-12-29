package main

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	wastore "go.mau.fi/whatsmeow/store"
	"go.mau.fi/whatsmeow/store/sqlstore"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	waLog "go.mau.fi/whatsmeow/util/log"
	"rsc.io/qr"
)

// The states the settings page shows: not linked, a QR code on screen, connecting, linked.
const (
	stateUnlinked   = "unlinked"
	statePairing    = "pairing"
	stateConnecting = "connecting"
	stateLinked     = "linked"
)

type qrView struct {
	Size      int    `json:"size"`
	Bits      string `json:"bits"`
	ExpiresAt int64  `json:"expiresAt"`
}

type statusView struct {
	State   string  `json:"state"`
	Expired bool    `json:"expired"`
	Account string  `json:"account"`
	QR      *qrView `json:"qr,omitempty"`
}

const maxGroups = 1024

type groupView struct {
	JID  string `json:"jid"`
	Name string `json:"name"`
}

type session struct {
	cfg       config
	container *sqlstore.Container
	store     *MessageStore
	unlinked  func()

	mu      sync.Mutex
	client  *whatsmeow.Client
	state   string
	expired bool
	qr      *qrView
	pairing context.CancelFunc
	groups  []groupView
	// When WhatsApp was asked for the groups, when it is asked again, how long the last refusal made it, and its reason.
	groupAsked  time.Time
	groupNext   time.Time
	groupWait   time.Duration
	groupFailed string
}

func openSession(cfg config, unlinked func()) (*session, error) {
	ctx := context.Background()
	container, err := sqlstore.New(ctx, "sqlite",
		"file:"+filepath.Join(cfg.DataDir, "session.db")+"?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)", waLog.Noop)
	if err != nil {
		return nil, err
	}
	store, err := openMessageStore(filepath.Join(cfg.DataDir, "messages.db"))
	if err != nil {
		_ = container.Close()
		return nil, err
	}
	s := &session{cfg: cfg, container: container, store: store, state: stateUnlinked, unlinked: unlinked}
	device, err := container.GetFirstDevice(ctx)
	if err != nil {
		s.close()
		return nil, err
	}
	s.setClient(device)
	if device.ID != nil {
		s.state = stateConnecting
		go func() { _ = s.currentClient().Connect() }()
	}
	return s, nil
}

func (s *session) setClient(device *wastore.Device) {
	client := whatsmeow.NewClient(device, waLog.Noop)
	// A first connection that fails, say while the Mac is offline, keeps retrying instead of staying down.
	client.InitialAutoReconnect = true
	client.AddEventHandler(func(evt interface{}) { s.handleEvent(client, evt) })
	s.mu.Lock()
	s.client = client
	s.mu.Unlock()
}

func (s *session) currentClient() *whatsmeow.Client {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.client
}

func (s *session) status() statusView {
	s.mu.Lock()
	defer s.mu.Unlock()
	view := statusView{State: s.state, Expired: s.expired}
	if s.state == statePairing && s.qr != nil {
		copied := *s.qr
		view.QR = &copied
	}
	if s.state == stateLinked && s.client != nil && s.client.Store != nil {
		view.Account = s.client.Store.PushName
	}
	return view
}

func (s *session) linked() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.state == stateLinked && s.client != nil && s.client.IsConnected() && s.client.IsLoggedIn()
}

var errBusyState = errors.New("not in a state that allows this")

// pair starts showing QR codes. The code rotates; it never leaves the bridge except as the module pattern to draw.
func (s *session) pair() error {
	s.mu.Lock()
	if s.state != stateUnlinked || s.client == nil || s.client.Store.ID != nil {
		s.mu.Unlock()
		return errBusyState
	}
	client := s.client
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	s.pairing = cancel
	s.state = statePairing
	s.expired = false
	s.qr = nil
	s.mu.Unlock()
	codes, err := client.GetQRChannel(ctx)
	if err == nil {
		err = client.Connect()
	}
	if err != nil {
		cancel()
		s.pairingEnded(client, true)
		return err
	}
	go func() {
		defer cancel()
		for item := range codes {
			switch item.Event {
			case whatsmeow.QRChannelEventCode:
				view, err := qrPattern(item.Code, item.Timeout)
				s.mu.Lock()
				if err == nil && s.client == client && s.state == statePairing {
					s.qr = view
				}
				s.mu.Unlock()
			case whatsmeow.QRChannelSuccess.Event:
				s.mu.Lock()
				if s.client == client {
					s.state, s.qr = stateConnecting, nil
				}
				s.mu.Unlock()
				return
			default:
				s.pairingEnded(client, true)
				return
			}
		}
		s.pairingEnded(client, true)
	}()
	return nil
}

func (s *session) pairingEnded(client *whatsmeow.Client, expired bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.client != client || s.state != statePairing {
		return
	}
	client.Disconnect()
	s.state, s.qr, s.expired = stateUnlinked, nil, expired
}

func qrPattern(code string, timeout time.Duration) (*qrView, error) {
	encoded, err := qr.Encode(code, qr.L)
	if err != nil {
		return nil, err
	}
	var bits strings.Builder
	bits.Grow(encoded.Size * encoded.Size)
	for y := 0; y < encoded.Size; y++ {
		for x := 0; x < encoded.Size; x++ {
			if encoded.Black(x, y) {
				bits.WriteByte('1')
			} else {
				bits.WriteByte('0')
			}
		}
	}
	return &qrView{Size: encoded.Size, Bits: bits.String(), ExpiresAt: time.Now().Add(timeout).UnixMilli()}, nil
}

// unlink logs this device out on WhatsApp's side, so the phone's Linked devices list drops it; the Node server then deletes
// the data folder. Logout needs a connection, so a bridge that is reconnecting connects first and waits up to 15 seconds.
// When WhatsApp still can't be reached, only this side is cleared. It reports whether WhatsApp confirmed the removal.
func (s *session) unlink() bool {
	s.mu.Lock()
	client := s.client
	if s.pairing != nil {
		s.pairing()
	}
	s.mu.Unlock()
	if client == nil {
		return true
	}
	if client.Store.ID == nil {
		client.Disconnect()
		return true
	}
	if !client.IsLoggedIn() {
		_ = client.Connect()
		for until := time.Now().Add(15 * time.Second); !client.IsLoggedIn() && time.Now().Before(until); {
			time.Sleep(100 * time.Millisecond)
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if client.Logout(ctx) != nil {
		client.Disconnect()
		return false
	}
	return true
}

func (s *session) close() {
	s.mu.Lock()
	client := s.client
	if s.pairing != nil {
		s.pairing()
	}
	s.mu.Unlock()
	if client != nil {
		client.Disconnect()
	}
	if s.store != nil {
		_ = s.store.Close()
	}
	if s.container != nil {
		_ = s.container.Close()
	}
}

func (s *session) handleEvent(client *whatsmeow.Client, evt interface{}) {
	switch v := evt.(type) {
	case *events.Message:
		s.storeIncoming(client, v)
	case *events.UndecryptableMessage:
		if v.DecryptFailMode != events.DecryptFailHide && v.Info.Category != "peer" {
			time.AfterFunc(secondTry, func() { s.storeMissed(client, v.Info) })
		}
	case *events.HistorySync:
		s.storeHistory(client, v)
	case *events.JoinedGroup:
		s.groupChanged(client, v.JID, v.GroupName.Name)
	case *events.GroupInfo:
		if v.Name != nil {
			s.groupChanged(client, v.JID, v.Name.Name)
		}
	case *events.Connected:
		s.mu.Lock()
		if s.client == client {
			s.state, s.qr, s.expired = stateLinked, nil, false
		}
		s.mu.Unlock()
	case *events.Disconnected:
		s.mu.Lock()
		if s.client == client && s.state == stateLinked {
			s.state = stateConnecting
		}
		s.mu.Unlock()
	case *events.LoggedOut:
		// The phone removed this device. The bridge stops, and the Node server deletes this account's messages with the session.
		s.mu.Lock()
		current := s.client == client
		if current {
			s.state, s.qr = stateUnlinked, nil
			s.groups, s.groupFailed, s.groupWait = nil, "", 0
			s.groupAsked, s.groupNext = time.Time{}, time.Time{}
		}
		s.mu.Unlock()
		if current {
			s.unlinked()
		}
	}
}

// groupsFor gives the account's groups, and why WhatsApp last gave none. WhatsApp refuses someone who asks often, so it
// is asked at the start, when the person refreshes (once a minute at most), and once an hour; after a refusal, later
// each time.
func (s *session) groupsFor(ctx context.Context, refresh bool) ([]groupView, string, error) {
	s.mu.Lock()
	client, now := s.client, time.Now()
	due := !now.Before(s.groupNext) || refresh && now.Sub(s.groupAsked) >= time.Minute
	s.mu.Unlock()
	if due {
		if client == nil || !client.IsLoggedIn() {
			return nil, "", errBusyState
		}
		s.mu.Lock()
		s.groupAsked = now
		s.mu.Unlock()
		joined, err := client.GetJoinedGroups(ctx)
		s.groupsAnswered(client, joined, err)
	}
	s.mu.Lock()
	groups, failed := append([]groupView(nil), s.groups...), s.groupFailed
	s.mu.Unlock()
	if len(groups) == 0 && failed != "" {
		// Not read since this start: the groups seen before it.
		groups = s.store.groups()
	}
	return groups, failed, nil
}

func (s *session) groupsAnswered(client *whatsmeow.Client, joined []*types.GroupInfo, err error) {
	groups := make([]groupView, 0, len(joined))
	for _, group := range joined {
		if group == nil || group.JID.Server != types.GroupServer || len(groups) >= maxGroups {
			continue
		}
		groups = append(groups, groupView{JID: group.JID.String(), Name: cleanName(group.Name, group.JID.User)})
		_ = s.store.StoreChat(group.JID.String(), cleanName(group.Name, ""), time.Time{})
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.client != client {
		return
	}
	if err != nil {
		s.groupFailed, s.groupWait = groupsFailure(err), min(max(2*s.groupWait, time.Minute), time.Hour)
		s.groupNext = time.Now().Add(s.groupWait)
		return
	}
	s.groups, s.groupFailed, s.groupWait, s.groupNext = groups, "", 0, time.Now().Add(time.Hour)
}

// groupChanged takes a new group or a new name as WhatsApp tells of it, so nobody has to ask.
func (s *session) groupChanged(client *whatsmeow.Client, jid types.JID, name string) {
	if jid.Server != types.GroupServer || name == "" {
		return
	}
	view := groupView{JID: jid.String(), Name: cleanName(name, jid.User)}
	_ = s.store.StoreChat(view.JID, cleanName(name, ""), time.Time{})
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.client != client || s.groups == nil {
		return
	}
	for at := range s.groups {
		if s.groups[at].JID == view.JID {
			s.groups[at] = view
			return
		}
	}
	if len(s.groups) < maxGroups {
		s.groups = append(s.groups, view)
	}
}

// groupsFailure says why WhatsApp gave no groups, for the log: a reason without names or numbers.
func groupsFailure(err error) string {
	var refused *whatsmeow.IQError
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		return "timeout"
	case errors.As(err, &refused):
		return fmt.Sprintf("whatsapp_%d", refused.Code)
	}
	return "unavailable"
}

// cleanName keeps a name on one line, bounded.
func cleanName(name, fallback string) string {
	name = strings.Join(strings.Fields(name), " ")
	if r := []rune(name); len(r) > 120 {
		name = string(r[:120])
	}
	if name == "" {
		return fallback
	}
	return name
}

func extractText(msg *waE2E.Message) string {
	if msg == nil {
		return ""
	}
	switch {
	case msg.GetConversation() != "":
		return msg.GetConversation()
	case msg.GetExtendedTextMessage() != nil:
		return msg.GetExtendedTextMessage().GetText()
	case msg.GetImageMessage() != nil:
		return msg.GetImageMessage().GetCaption()
	case msg.GetVideoMessage() != nil:
		return msg.GetVideoMessage().GetCaption()
	case msg.GetDocumentMessage() != nil:
		return msg.GetDocumentMessage().GetCaption()
	}
	return inWords(msg)
}

func extractMedia(msg *waE2E.Message) mediaInfo {
	if msg == nil {
		return mediaInfo{}
	}
	if img := msg.GetImageMessage(); img != nil {
		return mediaInfo{MediaType: "image", URL: img.GetURL(), MediaKey: img.GetMediaKey(), FileSHA256: img.GetFileSHA256(),
			FileEncSHA256: img.GetFileEncSHA256(), FileLength: img.GetFileLength()}
	}
	vid := msg.GetVideoMessage()
	if vid == nil {
		vid = msg.GetPtvMessage()
	}
	if vid != nil {
		return mediaInfo{MediaType: "video", URL: vid.GetURL(), MediaKey: vid.GetMediaKey(), FileSHA256: vid.GetFileSHA256(),
			FileEncSHA256: vid.GetFileEncSHA256(), FileLength: vid.GetFileLength()}
	}
	if aud := msg.GetAudioMessage(); aud != nil {
		return mediaInfo{MediaType: "audio", URL: aud.GetURL(), MediaKey: aud.GetMediaKey(), FileSHA256: aud.GetFileSHA256(),
			FileEncSHA256: aud.GetFileEncSHA256(), FileLength: aud.GetFileLength()}
	}
	if doc := msg.GetDocumentMessage(); doc != nil {
		return mediaInfo{MediaType: "document", FileName: cleanName(doc.GetFileName(), "document"), URL: doc.GetURL(),
			MediaKey: doc.GetMediaKey(), FileSHA256: doc.GetFileSHA256(), FileEncSHA256: doc.GetFileEncSHA256(), FileLength: doc.GetFileLength()}
	}
	return mediaInfo{}
}

func ignoredChat(jid types.JID) bool {
	return jid.Server == types.BroadcastServer || jid.Server == types.NewsletterServer
}

func (s *session) storeIncoming(client *whatsmeow.Client, msg *events.Message) {
	if msg == nil || ignoredChat(msg.Info.Chat) {
		return
	}
	chatJID := msg.Info.Chat.String()
	name := s.chatNameFor(client, msg.Info.Chat, "", msg.Info.PushName)
	_ = s.store.StoreChat(chatJID, name, msg.Info.Timestamp)
	content, sender, id := unwrapped(msg.Message), msg.Info.Sender.ToNonAD().String(), msg.Info.ID
	if content.GetLiveLocationMessage() != nil {
		id = firstNonEmpty(s.store.movingLocation(chatJID, sender, msg.Info.Timestamp), id)
	}
	media := extractMedia(content)
	_ = s.store.StoreMessage(storedMessage{
		ID: id, ChatJID: chatJID, Sender: sender, SenderName: cleanName(msg.Info.PushName, ""),
		Content: extractText(content), Time: msg.Info.Timestamp, FromMe: msg.Info.IsFromMe,
		MediaType: media.MediaType, FileName: media.FileName, URL: media.URL, MediaKey: media.MediaKey,
		FileSHA256: media.FileSHA256, FileEncSHA256: media.FileEncSHA256, FileLength: media.FileLength,
	})
}

// secondTry is how long WhatsApp gets to send a message again that didn't come through. Usually it takes seconds.
var secondTry = time.Minute

// storeMissed records that a message arrived without its content.
func (s *session) storeMissed(client *whatsmeow.Client, info types.MessageInfo) {
	words := line(missed, info.MediaType, phoneOnly)
	s.storeIncoming(client, &events.Message{Info: info, Message: &waE2E.Message{Conversation: &words}})
}

// chatNameFor is the stored name, else the group's subject or the contact's name.
func (s *session) chatNameFor(client *whatsmeow.Client, jid types.JID, fromHistory, pushName string) string {
	if name := s.store.chatName(jid.String()); name != "" {
		return name
	}
	if name := cleanName(fromHistory, ""); name != "" {
		return name
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if jid.Server == types.GroupServer {
		if info, err := client.GetGroupInfo(ctx, jid); err == nil && info.Name != "" {
			return cleanName(info.Name, "")
		}
		return "Group " + jid.User
	}
	if contact, err := client.Store.Contacts.GetContact(ctx, jid); err == nil {
		for _, name := range []string{contact.FullName, contact.PushName, contact.BusinessName} {
			if name = cleanName(name, ""); name != "" {
				return name
			}
		}
	}
	if pushName = cleanName(pushName, ""); pushName != "" && jid.Server != types.GroupServer {
		return pushName
	}
	return jid.User
}

func (s *session) storeHistory(client *whatsmeow.Client, sync *events.HistorySync) {
	if sync == nil || sync.Data == nil {
		return
	}
	for _, conversation := range sync.Data.GetConversations() {
		jid, err := types.ParseJID(conversation.GetID())
		if err != nil || ignoredChat(jid) {
			continue
		}
		messages := conversation.GetMessages()
		if len(messages) == 0 || messages[0].GetMessage().GetMessageTimestamp() == 0 {
			continue
		}
		chatJID := jid.String()
		name := s.chatNameFor(client, jid, firstNonEmpty(conversation.GetDisplayName(), conversation.GetName()), "")
		_ = s.store.StoreChat(chatJID, name, time.Unix(int64(messages[0].GetMessage().GetMessageTimestamp()), 0))
		for _, item := range messages {
			info := item.GetMessage()
			if info == nil || info.GetMessageTimestamp() == 0 || info.GetKey().GetID() == "" {
				continue
			}
			key := info.GetKey()
			fromMe := key.GetFromMe()
			sender := jid.String()
			switch {
			case !fromMe && info.GetParticipant() != "":
				sender = info.GetParticipant()
			case !fromMe && key.GetParticipant() != "":
				sender = key.GetParticipant()
			case fromMe && client.Store.ID != nil:
				sender = client.Store.ID.ToNonAD().String()
			}
			content := unwrapped(info.GetMessage())
			media := extractMedia(content)
			_ = s.store.StoreMessage(storedMessage{
				ID: key.GetID(), ChatJID: chatJID, Sender: sender, SenderName: cleanName(info.GetPushName(), ""),
				Content: extractText(content), Time: time.Unix(int64(info.GetMessageTimestamp()), 0), FromMe: fromMe,
				MediaType: media.MediaType, FileName: media.FileName, URL: media.URL, MediaKey: media.MediaKey,
				FileSHA256: media.FileSHA256, FileEncSHA256: media.FileEncSHA256, FileLength: media.FileLength,
			})
		}
	}
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}
