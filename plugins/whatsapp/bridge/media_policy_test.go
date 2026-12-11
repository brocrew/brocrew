package main

import (
	"bytes"
	"testing"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
)

func TestDownloadedMediaIncludesOtherFiles(t *testing.T) {
	for _, c := range []struct {
		name, file, kind, mime, ext string
		data                        []byte
	}{
		{"audio", "voice.mp3", "audio", "audio/mpeg", "mp3", []byte("ID3\x04\x00\x00\x00\x00\x00\x00")},
		{"video", "clip.mp4", "video", "video/mp4", "mp4", fakeFtyp("mp42")},
		{"archive", "notes.zip", "document", "application/zip", "zip", makeZip(t, "notes.txt")},
		{"unknown", "mystery.csv", "document", mimeOctet, "csv", []byte{1, 2, 3, 4}},
		{"unnamed", "", "document", mimeOctet, "bin", []byte{1, 2, 3, 4}},
	} {
		t.Run(c.name, func(t *testing.T) {
			kind, mime, ext := mediaKindAt(bytes.NewReader(c.data), int64(len(c.data)), c.file)
			if kind != c.kind || mime != c.mime || ext != c.ext {
				t.Fatalf("got %q %q %q", kind, mime, ext)
			}
		})
	}
}

func TestAudioAndVideoKeepDownloadFields(t *testing.T) {
	key := []byte("fictional media key")
	sha := []byte("fictional file hash")
	encSHA := []byte("fictional encrypted hash")
	for _, c := range []struct {
		name string
		msg  *waE2E.Message
	}{
		{"audio", &waE2E.Message{AudioMessage: &waE2E.AudioMessage{URL: proto.String("https://example.invalid/audio"), MediaKey: key,
			FileSHA256: sha, FileEncSHA256: encSHA, FileLength: proto.Uint64(42)}}},
		{"video", &waE2E.Message{VideoMessage: &waE2E.VideoMessage{URL: proto.String("https://example.invalid/video"), MediaKey: key,
			FileSHA256: sha, FileEncSHA256: encSHA, FileLength: proto.Uint64(42)}}},
	} {
		t.Run(c.name, func(t *testing.T) {
			info := extractMedia(c.msg)
			if info.URL == "" || !bytes.Equal(info.MediaKey, key) || !bytes.Equal(info.FileSHA256, sha) ||
				!bytes.Equal(info.FileEncSHA256, encSHA) || info.FileLength != 42 {
				t.Fatalf("download fields lost: %+v", info)
			}
		})
	}
}

func TestDownloadOutputNameAcceptsOtherExtensions(t *testing.T) {
	if !mediaOutName.MatchString("0123456789abcdef_MSG00003.mp3") {
		t.Fatal("an audio download output name was refused")
	}
}
