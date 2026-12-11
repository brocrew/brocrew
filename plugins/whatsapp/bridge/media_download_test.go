package main

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/hmac"
	"crypto/sha256"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/store"
)

// encryptedMedia encrypts a video the way WhatsApp stores it: AES-CBC, then a 10-byte MAC.
func encryptedMedia(t *testing.T, plain, mediaKey []byte) []byte {
	t.Helper()
	keys, err := hkdf.Key(sha256.New, mediaKey, nil, "WhatsApp Video Keys", 112)
	if err != nil {
		t.Fatal(err)
	}
	iv, cipherKey, macKey := keys[:16], keys[16:48], keys[48:80]
	pad := aes.BlockSize - len(plain)%aes.BlockSize
	padded := append(append([]byte{}, plain...), bytes.Repeat([]byte{byte(pad)}, pad)...)
	block, err := aes.NewCipher(cipherKey)
	if err != nil {
		t.Fatal(err)
	}
	enc := make([]byte, len(padded))
	cipher.NewCBCEncrypter(block, iv).CryptBlocks(enc, padded)
	mac := hmac.New(sha256.New, macKey)
	mac.Write(iv)
	mac.Write(enc)
	return append(enc, mac.Sum(nil)[:10]...)
}

type serveBlob []byte

func (b serveBlob) RoundTrip(r *http.Request) (*http.Response, error) {
	return &http.Response{
		StatusCode: http.StatusOK, ContentLength: int64(len(b)), Request: r,
		Header: http.Header{}, Body: io.NopCloser(bytes.NewReader(b)),
	}, nil
}

// servedDownload is the whatsmeow download of one stored video, with the WhatsApp servers replaced by blob. It goes by the
// full URL, because the host list that a real download asks the server for is not there in a test.
func servedDownload(blob, plain, key []byte) func(context.Context, whatsmeow.File) error {
	client := whatsmeow.NewClient(&store.Device{}, nil)
	client.SetMediaHTTPClient(&http.Client{Transport: limitedTransport{base: serveBlob(blob), limit: mediaWireLimit}})
	plainSum, blobSum := sha256.Sum256(plain), sha256.Sum256(blob)
	return func(ctx context.Context, file whatsmeow.File) error {
		return client.DangerousInternals().DownloadAndDecryptToFile(ctx, "https://example.invalid/video", key, whatsmeow.MediaVideo,
			blobSum[:], plainSum[:], file)
	}
}

func TestFetchMediaStreamsALargeVideo(t *testing.T) {
	plain := append(fakeFtyp("mp42"), bytes.Repeat([]byte{7}, 30<<20)...)
	key := bytes.Repeat([]byte{3}, 32)
	blob := encryptedMedia(t, plain, key)
	dir := t.TempDir()
	out := filepath.Join(dir, "0123456789abcdef_MSG00003.jpg")

	result, code := fetchMedia(context.Background(), servedDownload(blob, plain, key), "", out)

	if code != "" || result.Kind != "video" || result.Mime != "video/mp4" || result.Size != len(plain) ||
		result.Path != filepath.Join(dir, "0123456789abcdef_MSG00003.mp4") || result.Preview != "" {
		t.Fatalf("got %q %+v", code, result)
	}
	saved, err := os.ReadFile(result.Path)
	if err != nil || !bytes.Equal(saved, plain) {
		t.Fatalf("saved file differs from the video: %v", err)
	}
	if entries, _ := os.ReadDir(dir); len(entries) != 1 {
		t.Fatalf("a partial file was left behind: %d entries", len(entries))
	}
}

func TestFetchMediaLeavesNothingWhenTheDownloadIsCorrupt(t *testing.T) {
	plain := append(fakeFtyp("mp42"), bytes.Repeat([]byte{7}, 1<<10)...)
	key := bytes.Repeat([]byte{3}, 32)
	blob := encryptedMedia(t, plain, key)
	blob[10] ^= 1
	dir := t.TempDir()

	_, code := fetchMedia(context.Background(), servedDownload(blob, plain, key), "", filepath.Join(dir, "0123456789abcdef_MSG00003.jpg"))

	if code != "download_failed" {
		t.Fatalf("got %q", code)
	}
	if entries, _ := os.ReadDir(dir); len(entries) != 0 {
		t.Fatalf("files were left behind: %d entries", len(entries))
	}
}
