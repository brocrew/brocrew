package main

import (
	"context"
	"net/http"
)

type messageEvent struct {
	Cursor int64  `json:"cursor"`
	ID     string `json:"id"`
	Chat   string `json:"chat"`
	Name   string `json:"name"`
}

type messageEventsQuery struct {
	Chat  string `json:"chat"`
	After int64  `json:"after"`
	Head  bool   `json:"head"`
}

type messageEventsPage struct {
	Cursor   int64          `json:"cursor"`
	Messages []messageEvent `json:"messages"`
}

// SQLite's insertion order also covers messages imported from history after an offline period. A deleted message gives no
// notice.
func (store *MessageStore) messageEvents(ctx context.Context, q messageEventsQuery) (messageEventsPage, error) {
	page := messageEventsPage{Cursor: q.After, Messages: []messageEvent{}}
	if q.Head {
		err := store.db.QueryRowContext(ctx, `SELECT COALESCE(MAX(rowid), 0) FROM messages WHERE chat_jid = ?`, q.Chat).Scan(&page.Cursor)
		return page, err
	}
	rows, err := store.db.QueryContext(ctx, `SELECT m.rowid, m.id, m.chat_jid, COALESCE(c.name, '')
		FROM messages m JOIN chats c ON c.jid = m.chat_jid
		WHERE m.chat_jid = ? AND m.rowid > ? AND m.content != ? ORDER BY m.rowid LIMIT 100`, q.Chat, q.After, deleted)
	if err != nil {
		return page, err
	}
	defer rows.Close()
	for rows.Next() {
		var event messageEvent
		if err := rows.Scan(&event.Cursor, &event.ID, &event.Chat, &event.Name); err != nil {
			return page, err
		}
		page.Cursor = event.Cursor
		page.Messages = append(page.Messages, event)
	}
	return page, rows.Err()
}

func (s *session) serveMessageEvents(w http.ResponseWriter, r *http.Request) {
	var query messageEventsQuery
	if code := decodeJSONBody(w, r, &query); code != "" {
		writeCode(w, code)
		return
	}
	page, err := s.store.messageEvents(r.Context(), query)
	if err != nil {
		writeCode(w, "unavailable")
		return
	}
	writeJSON(w, http.StatusOK, page)
}
