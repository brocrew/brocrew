package main

import (
	"fmt"
	"regexp"
	"strings"
	"time"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/reflect/protoreflect"
)

// background names what WhatsApp sends as a message but doesn't show as one of its own in the chat: keys, reactions,
// votes, edits, and the parts of a message that arrives by itself.
var background = map[protoreflect.Name]bool{
	"albumMessage": true, "associatedChildMessage": true, "call": true, "encEventResponseMessage": true,
	"encReactionMessage": true, "eventCoverImage": true, "fastRatchetKeySenderKeyDistributionMessage": true,
	"groupRootKeyShare": true, "keepInChatMessage": true, "limitSharingMessage": true, "messageContextInfo": true,
	"messageHistoryBundle": true, "messageHistoryNotice": true, "pinInChatMessage": true, "pollAddOptionMessage": true,
	"pollCreationOptionImageMessage": true, "pollUpdateMessage": true, "protocolMessage": true, "reactionMessage": true,
	"rootSecretDistributeMessage": true, "scheduledCallEditMessage": true, "secretEncryptedMessage": true,
	"senderKeyDistributionMessage": true, "splitPaymentUpdateMessage": true, "stickerSyncRmrMessage": true,
}

const (
	liveLocation = "[Live location, position when sent]"
	missed       = "[Message that didn't come through]"
	edited       = "[Edited]"
	deleted      = "[Deleted message]"
	phoneOnly    = "Open it in WhatsApp; it can't be read here."
)

// unwrapped is the message inside its envelopes, such as those for disappearing messages and for media seen once.
func unwrapped(msg *waE2E.Message) *waE2E.Message {
	for {
		var inner *waE2E.Message
		eachPart(msg, func(_ protoreflect.Name, part any) {
			if envelope, ok := part.(*waE2E.FutureProofMessage); ok && inner == nil {
				inner = envelope.GetMessage()
			}
		})
		if inner == nil {
			return msg
		}
		msg = inner
	}
}

func eachPart(msg *waE2E.Message, do func(protoreflect.Name, any)) {
	msg.ProtoReflect().Range(func(field protoreflect.FieldDescriptor, value protoreflect.Value) bool {
		if field.Message() != nil && !background[field.Name()] {
			do(field.Name(), value.Message().Interface())
		}
		return true
	})
}

// inWords says in one line what a message without text or a file is. A kind this doesn't know is named, never dropped.
func inWords(msg *waE2E.Message) string {
	words := ""
	eachPart(msg, func(name protoreflect.Name, part any) {
		switch m := part.(type) {
		case *waE2E.AudioMessage, *waE2E.VideoMessage:
		case *waE2E.LocationMessage:
			words = line("[Location]", place(m), m.GetComment(), m.GetURL())
		case *waE2E.LiveLocationMessage:
			words = line(liveLocation, position(m.GetDegreesLatitude(), m.GetDegreesLongitude()), m.GetCaption())
		case *waE2E.ContactMessage:
			words = line("[Contact]", contact(m))
		case *waE2E.ContactsArrayMessage:
			all := []string{}
			for _, one := range m.GetContacts() {
				all = append(all, contact(one))
			}
			words = line("[Contacts]", all...)
		case *waE2E.PollCreationMessage:
			options := []string{}
			for _, option := range m.GetOptions() {
				options = append(options, option.GetOptionName())
			}
			words = line("[Poll]", m.GetName(), strings.Join(options, " / "))
		case *waE2E.EventMessage:
			start, where := "", ""
			if m.GetStartTime() > 0 {
				start = time.Unix(m.GetStartTime(), 0).UTC().Format(time.RFC3339)
			}
			if m.GetLocation() != nil {
				where = place(m.GetLocation())
			}
			words = line("[Event]", m.GetName(), start, where, m.GetDescription(), m.GetJoinLink())
		case *waE2E.StickerMessage:
			words = line("[Sticker]", m.GetEmojis(), m.GetAccessibilityLabel())
		case *waE2E.PlaceholderMessage:
			words = "[Message for the phone only] " + phoneOnly
		default:
			words = "[" + kindName(name) + "] " + phoneOnly
		}
	})
	if words == "" && len(msg.ProtoReflect().GetUnknown()) > 0 {
		return "[Message of an unknown kind] " + phoneOnly
	}
	return words
}

// line is a label, if any, and what is known, on one line.
func line(label string, parts ...string) string {
	known := []string{}
	for _, part := range parts {
		if part = strings.Join(strings.Fields(part), " "); part != "" {
			known = append(known, part)
		}
	}
	return strings.TrimSpace(label + " " + strings.Join(known, " · "))
}

func position(latitude, longitude float64) string {
	return fmt.Sprintf("%.6f, %.6f", latitude, longitude)
}

func place(m *waE2E.LocationMessage) string {
	return line("", position(m.GetDegreesLatitude(), m.GetDegreesLongitude()), m.GetName(), m.GetAddress())
}

var telephone = regexp.MustCompile(`(?im)^(?:[\w-]+\.)?TEL[^:\r\n]*:([^\r\n]+)`)

func contact(m *waE2E.ContactMessage) string {
	words := m.GetDisplayName()
	for _, number := range telephone.FindAllStringSubmatch(m.GetVcard(), -1) {
		words += " " + number[1]
	}
	return words
}

var capital = regexp.MustCompile(`[A-Z]`)

// kindName turns "groupInviteMessage" into "Group invite message".
func kindName(name protoreflect.Name) string {
	words := capital.ReplaceAllStringFunc(string(name), func(letter string) string { return " " + strings.ToLower(letter) })
	return strings.ToUpper(words[:1]) + words[1:]
}
