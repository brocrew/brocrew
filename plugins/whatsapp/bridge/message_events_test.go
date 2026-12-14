package main

import (
	"fmt"
	"path/filepath"
	"testing"
	"time"
)

func TestMessageEventsSurviveClosureAndPreserveArrivalOrder(t *testing.T) {
	file := filepath.Join(realDir(t), "messages.db")
	store, err := openMessageStore(file)
	if err != nil {
		t.Fatal(err)
	}
	group := "120363000000000001@g.us"
	if err := store.StoreChat(group, "Rowing", time.Now()); err != nil {
		t.Fatal(err)
	}
	insert := func(id string, stamp int64) {
		t.Helper()
		if err := store.StoreMessage(storedMessage{ID: id, ChatJID: group, Content: "fictional", Time: time.Unix(stamp, 0)}); err != nil {
			t.Fatal(err)
		}
	}
	insert("FIRST001", 200)
	head, err := store.messageEvents(t.Context(), messageEventsQuery{Chat: group, Head: true})
	if err != nil || head.Cursor != 1 {
		t.Fatalf("head: %+v %v", head, err)
	}
	insert("FIRST001", 201) // Updating a known message is not a new arrival.
	insert("LATE0001", 100) // Offline history can carry an older timestamp.
	select {
	case <-store.changed:
	default:
		t.Fatal("no insertion signal")
	}
	if err := store.Close(); err != nil {
		t.Fatal(err)
	}
	store, err = openMessageStore(file)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	page, err := store.messageEvents(t.Context(), messageEventsQuery{Chat: group, After: head.Cursor})
	if err != nil || len(page.Messages) != 1 || page.Messages[0].ID != "LATE0001" {
		t.Fatalf("catch-up: %+v %v", page, err)
	}
	for i := 0; i < 101; i++ {
		insert(fmt.Sprintf("PAGE%04d", i), int64(i))
	}
	first, err := store.messageEvents(t.Context(), messageEventsQuery{Chat: group, After: page.Cursor})
	if err != nil || len(first.Messages) != 100 {
		t.Fatalf("first page: %d %v", len(first.Messages), err)
	}
	last, err := store.messageEvents(t.Context(), messageEventsQuery{Chat: group, After: first.Cursor})
	if err != nil || len(last.Messages) != 1 || last.Messages[0].ID != "PAGE0100" {
		t.Fatalf("last page: %+v %v", last, err)
	}
}
