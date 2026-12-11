package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"image"
	"image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"go.mau.fi/whatsmeow"
	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

const (
	// A download streams to disk, so the cap bounds disk use and time, not memory.
	mediaMaxBytes  = 500 << 20
	mediaWireLimit = mediaMaxBytes + 1<<20
	// Only a photo this small is read into memory to make the preview.
	previewMaxInput = 25 << 20
	previewSide     = 1600
	previewBytes    = 1 << 20
)

var (
	mediaMessageID = regexp.MustCompile(`^[0-9A-Za-z_-]{5,64}$`)
	mediaOutName   = regexp.MustCompile(`^[0-9a-f]{16}_[0-9A-Za-z_-]{5,64}\.[a-z0-9]{1,10}$`)
	errNoMedia     = errors.New("no media")
)

// MediaDownloader implements whatsmeow.DownloadableMessage for a stored message row.
type MediaDownloader struct {
	URL           string
	DirectPath    string
	MediaKey      []byte
	FileLength    uint64
	FileSHA256    []byte
	FileEncSHA256 []byte
	MediaType     whatsmeow.MediaType
}

func (d *MediaDownloader) GetDirectPath() string             { return d.DirectPath }
func (d *MediaDownloader) GetURL() string                    { return d.URL }
func (d *MediaDownloader) GetMediaKey() []byte               { return d.MediaKey }
func (d *MediaDownloader) GetFileLength() uint64             { return d.FileLength }
func (d *MediaDownloader) GetFileSHA256() []byte             { return d.FileSHA256 }
func (d *MediaDownloader) GetFileEncSHA256() []byte          { return d.FileEncSHA256 }
func (d *MediaDownloader) GetMediaType() whatsmeow.MediaType { return d.MediaType }

// mediaDirectPath is the path AND query of the stored media URL; without the query the CDN refuses the download.
func mediaDirectPath(rawURL string) string {
	parts := strings.SplitN(rawURL, ".net/", 2)
	if len(parts) < 2 || parts[1] == "" {
		return rawURL
	}
	return "/" + parts[1]
}

// Every media response goes through this transport: a declared length over the limit is refused unread, and the body can
// never deliver more than the limit.
var errMediaTooLarge = errors.New("media response larger than the limit")

type limitedBody struct {
	body      io.ReadCloser
	remaining int64
}

func (b *limitedBody) Read(p []byte) (int, error) {
	if b.remaining <= 0 {
		var probe [1]byte
		n, err := b.body.Read(probe[:])
		if n > 0 {
			return 0, errMediaTooLarge
		}
		return 0, err
	}
	if int64(len(p)) > b.remaining {
		p = p[:b.remaining]
	}
	n, err := b.body.Read(p)
	b.remaining -= int64(n)
	return n, err
}

func (b *limitedBody) Close() error { return b.body.Close() }

type limitedTransport struct {
	base  http.RoundTripper
	limit int64
}

func (t limitedTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	resp, err := t.base.RoundTrip(r)
	if err != nil {
		return nil, err
	}
	if resp.ContentLength > t.limit {
		_ = resp.Body.Close()
		return nil, errMediaTooLarge
	}
	resp.Body = &limitedBody{body: resp.Body, remaining: t.limit}
	return resp, nil
}

func boundedMediaClient() *http.Client {
	return &http.Client{Transport: limitedTransport{base: http.DefaultTransport.(*http.Transport).Clone(), limit: mediaWireLimit}}
}

type mediaRequest struct {
	ID   string `json:"id"`
	Chat string `json:"chat"`
	Out  string `json:"out"`
}

type mediaResult struct {
	Kind    string `json:"kind"`
	Mime    string `json:"mime"`
	Size    int    `json:"size"`
	Path    string `json:"path"`
	Preview string `json:"preview,omitempty"`
}

// mediaKindAt reads the file type from its bytes and keeps unknown files as documents.
func mediaKindAt(r io.ReaderAt, size int64, fileName string) (kind, mime, ext string) {
	var buf [12]byte
	n, _ := r.ReadAt(buf[:], 0)
	head := buf[:n]
	switch {
	case bytes.HasPrefix(head, []byte{0xff, 0xd8, 0xff}):
		return "image", "image/jpeg", "jpg"
	case bytes.HasPrefix(head, []byte("\x89PNG\r\n\x1a\n")):
		return "image", "image/png", "png"
	case len(head) >= 12 && string(head[:4]) == "RIFF" && string(head[8:12]) == "WEBP":
		return "image", "image/webp", "webp"
	case bytes.HasPrefix(head, []byte("%PDF-")):
		return "pdf", "application/pdf", "pdf"
	}
	if t, ok := sniffAttachment(r, size, fileName); ok {
		return t.Kind, t.Mime, t.Ext
	}
	_, ext = nameParts(fileName)
	if !genericExt.MatchString(ext) {
		ext = "bin"
	}
	return "document", mimeOctet, ext
}

// preview is the photo scaled to at most 1600 pixels a side as a JPEG of at most 1 MB; a re-encode keeps no metadata.
func preview(data []byte) string {
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return ""
	}
	bounds := img.Bounds()
	w, h := bounds.Dx(), bounds.Dy()
	if w <= 0 || h <= 0 || w > 20000 || h > 20000 {
		return ""
	}
	if w > previewSide || h > previewSide {
		if w >= h {
			h, w = h*previewSide/w, previewSide
		} else {
			w, h = w*previewSide/h, previewSide
		}
	}
	scaled := image.NewRGBA(image.Rect(0, 0, max(w, 1), max(h, 1)))
	draw.ApproxBiLinear.Scale(scaled, scaled.Bounds(), img, bounds, draw.Src, nil)
	for _, quality := range []int{82, 65, 45} {
		var out bytes.Buffer
		if jpeg.Encode(&out, scaled, &jpeg.Options{Quality: quality}) == nil && out.Len() <= previewBytes {
			return base64.StdEncoding.EncodeToString(out.Bytes())
		}
	}
	return ""
}

// downloadMedia fetches a stored message's media and writes it, exclusively, under the plugin's downloads folder.
func (s *session) downloadMedia(ctx context.Context, request mediaRequest) (mediaResult, string) {
	if !mediaMessageID.MatchString(request.ID) || len(request.Chat) > 128 || filepath.Dir(request.Out) != s.cfg.DownloadsDir ||
		!mediaOutName.MatchString(filepath.Base(request.Out)) {
		return mediaResult{}, "invalid_request"
	}
	info, err := s.store.GetMediaInfo(request.ID, request.Chat)
	if errors.Is(err, errNoMessage) {
		return mediaResult{}, "not_found"
	}
	if err != nil || info.URL == "" || len(info.MediaKey) == 0 {
		return mediaResult{}, "no_media"
	}
	if info.FileLength == 0 {
		return mediaResult{}, "no_media"
	}
	if info.FileLength > mediaMaxBytes {
		return mediaResult{}, "too_large"
	}
	client := s.currentClient()
	if client == nil || !s.linked() {
		return mediaResult{}, "not_connected"
	}
	var kind whatsmeow.MediaType
	switch info.MediaType {
	case "image":
		kind = whatsmeow.MediaImage
	case "video":
		kind = whatsmeow.MediaVideo
	case "audio":
		kind = whatsmeow.MediaAudio
	case "document":
		kind = whatsmeow.MediaDocument
	default:
		return mediaResult{}, "no_media"
	}
	media := &MediaDownloader{
		URL: info.URL, DirectPath: mediaDirectPath(info.URL), MediaKey: info.MediaKey, FileLength: info.FileLength,
		FileSHA256: info.FileSHA256, FileEncSHA256: info.FileEncSHA256, MediaType: kind,
	}
	return fetchMedia(ctx, func(ctx context.Context, file whatsmeow.File) error {
		return client.DownloadToFile(ctx, media, file)
	}, info.FileName, request.Out)
}

// unallocated hides that the file is an *os.File: whatsmeow then skips its optional space reservation, which fails the whole
// download on a filesystem that does not support it.
type unallocated struct{ whatsmeow.File }

// fetchMedia streams the download into a ".part" file next to out, names the finished file by what its bytes are, and moves it
// there. The ".part" file is created exclusively and never through a link, and it is removed on any failure.
func fetchMedia(ctx context.Context, download func(context.Context, whatsmeow.File) error, fileName, out string) (mediaResult, string) {
	part := strings.TrimSuffix(out, filepath.Ext(out)) + ".part"
	file, err := openNoFollow(part, os.O_RDWR|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return mediaResult{}, "download_failed"
	}
	fail := func() (mediaResult, string) {
		_ = file.Close()
		_ = os.Remove(part)
		return mediaResult{}, "download_failed"
	}
	if err := download(ctx, unallocated{file}); err != nil {
		return fail()
	}
	stat, err := file.Stat()
	if err != nil || stat.Size() == 0 || stat.Size() > mediaMaxBytes {
		return fail()
	}
	found, mime, ext := mediaKindAt(file, stat.Size(), fileName)
	result := mediaResult{Kind: found, Mime: mime, Size: int(stat.Size())}
	if found == "image" && stat.Size() <= previewMaxInput {
		data := make([]byte, stat.Size())
		if _, err := file.ReadAt(data, 0); err == nil {
			result.Preview = preview(data)
		}
	}
	if err := file.Close(); err != nil {
		_ = os.Remove(part)
		return mediaResult{}, "download_failed"
	}
	result.Path = strings.TrimSuffix(out, filepath.Ext(out)) + "." + ext
	if err := os.Rename(part, result.Path); err != nil {
		_ = os.Remove(part)
		return mediaResult{}, "download_failed"
	}
	return result, ""
}
