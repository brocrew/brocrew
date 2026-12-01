package main

import "testing"

func TestOutgoingDocumentDoesNotRefuseActivePartsOrMismatchedNames(t *testing.T) {
	for _, c := range []struct {
		name, file, mime, ext string
		data                  []byte
	}{
		{"macro part", "report.docx", mimeDOCX, "docx", makeZip(t, "[Content_Types].xml", "word/document.xml", "word/vbaProject.bin")},
		{"embedded part", "report.xlsx", mimeXLSX, "xlsx", makeZip(t, "[Content_Types].xml", "xl/workbook.xml", "xl/embeddings/chart.bin")},
		{"unknown bytes under a known extension", "report.pdf", mimeOctet, "pdf", []byte("fictional bytes")},
		{"program under a document extension", "report.pdf", mimeOctet, "pdf", fakePE()},
	} {
		t.Run(c.name, func(t *testing.T) {
			got, ok := sniffBytes(c.data, c.file)
			if !ok || got.Kind != "document" || got.Mime != c.mime || got.Ext != c.ext {
				t.Fatalf("got %+v, accepted=%v", got, ok)
			}
		})
	}
}

func TestOfficeZipPathStillRefused(t *testing.T) {
	data := makeZip(t, "[Content_Types].xml", "word/document.xml", "../outside.txt")
	if got, ok := sniffBytes(data, "report.docx"); ok {
		t.Fatalf("traversal accepted: %+v", got)
	}
}
