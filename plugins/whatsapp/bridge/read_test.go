package main

import (
	"encoding/binary"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// zoneFile is a zone file whose clock is always this far from UTC.
func zoneFile(east time.Duration) []byte {
	block := func() []byte {
		header := append([]byte("TZif2"), make([]byte, 15)...)
		for _, count := range []uint32{0, 0, 0, 0, 1, 4} {
			header = binary.BigEndian.AppendUint32(header, count)
		}
		kind := binary.BigEndian.AppendUint32(nil, uint32(int32(east.Seconds())))
		return append(append(append(header, kind...), 0, 0), "LMT\x00"...)
	}
	return append(append(block(), block()...), "\n\n"...)
}

func TestATimeWithoutAZoneIsOnTheComputersClock(t *testing.T) {
	kept := computerZoneFile
	t.Cleanup(func() { computerZoneFile = kept })
	computerZoneFile = filepath.Join(t.TempDir(), "localtime")
	read := func(body string) listQuery {
		t.Helper()
		var q listQuery
		if err := json.Unmarshal([]byte(body), &q); err != nil {
			t.Fatal(err)
		}
		return q
	}
	// No two of these agree, so this runtime's own zone can't pass for the file's.
	for _, east := range []time.Duration{-5*time.Hour - 30*time.Minute, 9 * time.Hour} {
		if err := os.WriteFile(computerZoneFile, zoneFile(east), 0o600); err != nil {
			t.Fatal(err)
		}
		q := read(`{"after":"2026-12-28T00:00:00","before":"2026-12-28T10:00:00"}`)
		midnight := time.Date(2026, 12, 28, 0, 0, 0, 0, time.UTC).Add(-east).Unix()
		if int64(q.After) != midnight || int64(q.Before) != midnight+10*3600 {
			t.Fatalf("clock %v from UTC: after %d, before %d, midnight there is %d", east, q.After, q.Before, midnight)
		}
	}
	if q := read(`{"after":1800000000}`); q.After != 1_800_000_000 || q.Before != 0 {
		t.Fatalf("a time in seconds changed: %+v", q)
	}
	if err := json.Unmarshal([]byte(`{"after":"yesterday"}`), new(listQuery)); err == nil {
		t.Fatal("text that is no time was taken")
	}
	// Without the file, as on Windows, it is the system's own zone.
	if err := os.Remove(computerZoneFile); err != nil {
		t.Fatal(err)
	}
	if computerZone() != time.Local {
		t.Fatal("no zone file, and not the system's zone")
	}
}
