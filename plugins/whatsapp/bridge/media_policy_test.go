package main

import (
	"bytes"
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
)

func TestDownloadedMediaIncludesOtherFiles(t *testing.T) {
	for _, c := range []struct {
		name, kind, mime, ext string
		data                  []byte
	}{
		{"audio", "audio", "audio/mpeg", "mp3", []byte("ID3\x04\x00\x00\x00\x00\x00\x00")},
		{"video", "video", "video/mp4", "mp4", fakeFtyp("mp42")},
		{"archive", "document", "application/zip", "zip", makeZip(t, "notes.txt")},
		{"unknown", "document", mimeOctet, "bin", []byte("fictional file bytes")},
	} {
		t.Run(c.name, func(t *testing.T) {
			kind, mime, ext := mediaKind(c.data)
			if kind != c.kind || mime != c.mime || ext != c.ext {
				t.Fatalf("got %q %q %q", kind, mime, ext)
			}
		})
	}
}

func TestAudioAndVideoKeepDownloadFields(t *testing.T) {
	key := []byte("fictional media key")
	for _, c := range []struct {
		name string
		msg  *waE2E.Message
	}{
		{"audio", &waE2E.Message{AudioMessage: &waE2E.AudioMessage{URL: proto.String("https://example.invalid/audio"), MediaKey: key}}},
		{"video", &waE2E.Message{VideoMessage: &waE2E.VideoMessage{URL: proto.String("https://example.invalid/video"), MediaKey: key}}},
	} {
		t.Run(c.name, func(t *testing.T) {
			info := extractMedia(c.msg)
			if info.URL == "" || !bytes.Equal(info.MediaKey, key) {
				t.Fatalf("download fields lost: %+v", info)
			}
		})
	}
}
