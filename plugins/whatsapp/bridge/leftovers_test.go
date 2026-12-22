package main

import (
	"bufio"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

// TestMain runs the bridge itself when a test starts this program as one.
func TestMain(m *testing.M) {
	if os.Getenv("FICTIONAL_BRIDGE") == "1" {
		main()
		return
	}
	os.Exit(m.Run())
}

// A download may run for a minute and quitting waits five seconds, so an exit can leave its ".part" file.
func TestTheNextStartRemovesAMediaDownloadTheLastExitCut(t *testing.T) {
	root := realDir(t)
	cfg := config{Token: "fictional-token-fictional-token-fictional"}
	for name, dir := range map[string]*string{
		"data": &cfg.DataDir, "files": &cfg.FilesDir, "downloads": &cfg.DownloadsDir, "scratch": &cfg.ScratchDir,
	} {
		*dir = filepath.Join(root, name)
		if err := os.Mkdir(*dir, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	saved := []string{"0123456789abcdef_MSG00003.mp4", "a person's own.part"}
	for _, name := range append(saved, "0123456789abcdef_MSG00004.part") {
		if err := os.WriteFile(filepath.Join(cfg.DownloadsDir, name), []byte("bytes"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	bridge := exec.Command(os.Args[0])
	bridge.Env = append(os.Environ(), "FICTIONAL_BRIDGE=1")
	stdin, _ := bridge.StdinPipe()
	stdout, _ := bridge.StdoutPipe()
	if err := bridge.Start(); err != nil {
		t.Fatal(err)
	}
	if err := json.NewEncoder(stdin).Encode(cfg); err != nil {
		t.Fatal(err)
	}
	if line, err := bufio.NewReader(stdout).ReadString('\n'); err != nil {
		t.Fatalf("the bridge did not start: %q %v", line, err)
	}
	entries, _ := os.ReadDir(cfg.DownloadsDir)
	_ = stdin.Close()
	_ = bridge.Wait()
	var left []string
	for _, entry := range entries {
		left = append(left, entry.Name())
	}
	if len(left) != 2 || left[0] != saved[0] || left[1] != saved[1] {
		t.Fatalf("left in downloads: %q", left)
	}
}
