package main

import (
	"context"
	"fmt"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
)

func groupInfo(user, name string) *types.GroupInfo {
	return &types.GroupInfo{JID: types.NewJID(user, types.GroupServer), GroupName: types.GroupName{Name: name}}
}

func groupSession(t *testing.T, file string) *session {
	store, err := openMessageStore(file)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	return &session{store: store}
}

func TestGroupsAreAskedForRarely(t *testing.T) {
	s := groupSession(t, filepath.Join(t.TempDir(), "messages.db"))
	// Nothing read yet, and no linked client to ask.
	if _, _, err := s.groupsFor(context.Background(), false); err == nil {
		t.Fatal("the first reading did not ask")
	}
	for _, want := range []time.Duration{1, 2, 4, 8, 16, 32, 60, 60} {
		s.groupsAnswered(nil, nil, whatsmeow.ErrIQRateOverLimit)
		if wait := time.Until(s.groupNext).Round(time.Second); wait != want*time.Minute {
			t.Fatalf("after a refusal it waits %v, want %v", wait, want*time.Minute)
		}
	}
	s.groupsAnswered(nil, []*types.GroupInfo{groupInfo("120363000000000001", "ATLAS Team")}, nil)
	groups, failed, err := s.groupsFor(context.Background(), false)
	if err != nil || failed != "" || len(groups) != 1 || groups[0].Name != "ATLAS Team" {
		t.Fatalf("within the hour: %v, %q, %v", groups, failed, err)
	}
	if _, _, err := s.groupsFor(context.Background(), true); err == nil {
		t.Fatal("the person's refresh did not ask")
	}
	// However often it is pressed.
	s.groupAsked = time.Now().Add(-59 * time.Second)
	if _, _, err := s.groupsFor(context.Background(), true); err != nil {
		t.Fatalf("a refresh within the minute asked again: %v", err)
	}
	s.groupNext = time.Now()
	if _, _, err := s.groupsFor(context.Background(), false); err == nil {
		t.Fatal("after the hour it did not ask")
	}
	s.groupsAnswered(nil, nil, whatsmeow.ErrIQRateOverLimit)
	if wait := time.Until(s.groupNext).Round(time.Second); wait != time.Minute {
		t.Fatalf("the wait did not start afresh: %v", wait)
	}
}

func TestARestartWhileWhatsAppRefusesKeepsTheGroupsSeen(t *testing.T) {
	file := filepath.Join(t.TempDir(), "messages.db")
	before := groupSession(t, file)
	before.groupsAnswered(nil, []*types.GroupInfo{groupInfo("120363000000000002", "Birch Club"), groupInfo("120363000000000001", "")}, nil)
	_ = before.store.StoreChat("15550000001@s.whatsapp.net", "A fictional person", time.Now())
	_ = before.store.Close()

	s := groupSession(t, file)
	s.groupsAnswered(nil, nil, whatsmeow.ErrIQRateOverLimit)
	groups, failed, err := s.groupsFor(context.Background(), false)
	want := []groupView{{JID: "120363000000000001@g.us", Name: "120363000000000001"}, {JID: "120363000000000002@g.us", Name: "Birch Club"}}
	if err != nil || failed != "whatsapp_429" || !slices.Equal(groups, want) {
		t.Fatalf("after the restart: %v, %q, %v", groups, failed, err)
	}
}

func TestANewGroupOrNameNeedsNoAsking(t *testing.T) {
	s := groupSession(t, filepath.Join(t.TempDir(), "messages.db"))
	s.groupsAnswered(nil, []*types.GroupInfo{groupInfo("120363000000000001", "ATLAS Team")}, nil)
	s.handleEvent(nil, &events.JoinedGroup{GroupInfo: *groupInfo("120363000000000002", "Birch Club")})
	s.handleEvent(nil, &events.GroupInfo{JID: types.NewJID("120363000000000001", types.GroupServer), Name: &types.GroupName{Name: "Atlas  Crew"}})
	groups, _, err := s.groupsFor(context.Background(), false)
	want := []groupView{{JID: "120363000000000001@g.us", Name: "Atlas Crew"}, {JID: "120363000000000002@g.us", Name: "Birch Club"}}
	if err != nil || !slices.Equal(groups, want) || s.store.chatName("120363000000000002@g.us") != "Birch Club" {
		t.Fatalf("after the events: %v, %v", groups, err)
	}
}

func TestGroupsFailureNamesTheReasonOnly(t *testing.T) {
	for want, err := range map[string]error{
		"timeout":      fmt.Errorf("asking: %w", context.DeadlineExceeded),
		"whatsapp_429": fmt.Errorf("asking: %w", whatsmeow.ErrIQRateOverLimit),
		"unavailable":  errBusyState,
	} {
		if got := groupsFailure(err); got != want {
			t.Errorf("%v gives %q, want %q", err, got, want)
		}
	}
}
