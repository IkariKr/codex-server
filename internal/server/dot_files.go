package server

import (
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"strings"
	"unicode"
	"unicode/utf8"
)

type dotFileRef struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	MIME string `json:"mime"`
}
type dotUpload struct {
	Name string `json:"name"`
	MIME string `json:"mime"`
	Data []byte `json:"data"`
}

const maxDotBytes = 10 << 20

func readDotFiles(w http.ResponseWriter, r *http.Request, req *dotRequest, maxMiB int64) ([]dotUpload, int) {
	limit := int64(maxDotBytes)
	if maxMiB > 0 && maxMiB < 10 {
		limit = maxMiB << 20
	}
	r.Body = http.MaxBytesReader(w, r.Body, limit+(128<<10))
	// Keep the bounded payload in memory, including when multipart parsing fails.
	if err := r.ParseMultipartForm(limit + (128 << 10)); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			return nil, 413
		}
		return nil, 400
	}
	form := r.MultipartForm
	defer form.RemoveAll()
	headers := form.File["files"]
	if len(headers) > 4 {
		return nil, 413
	}
	if len(headers) == 0 || len(form.File) != 1 || len(form.Value["name"]) != 1 || len(form.Value["text"]) > 1 {
		return nil, 400
	}
	req.Name = form.Value["name"][0]
	if values := form.Value["text"]; len(values) > 0 {
		req.Text = strings.TrimSpace(strings.ReplaceAll(values[0], "\r\n", "\n"))
		if req.Text != "" && (!utf8.ValidString(req.Text) || !validDotText(req.Text)) {
			return nil, 400
		}
	}
	var files []dotUpload
	for _, h := range headers {
		if h.Size > limit {
			return nil, 413
		}
		limit -= h.Size
		if h.Size == 0 || !validDotID(h.Filename) || !utf8.ValidString(h.Filename) || strings.TrimSpace(h.Filename) == "" {
			return nil, 400
		}
		f, err := h.Open()
		if err != nil {
			return nil, 400
		}
		data, err := io.ReadAll(f)
		f.Close()
		if err != nil {
			return nil, 400
		}
		typ, _, err := mime.ParseMediaType(h.Header.Get("Content-Type"))
		if err != nil || typ == "application/octet-stream" {
			typ = http.DetectContentType(data)
			typ, _, _ = mime.ParseMediaType(typ)
		}
		files = append(files, dotUpload{h.Filename, typ, data})
	}
	return files, 200
}

func writeDotDownload(w http.ResponseWriter, name string, raw []byte) {
	var file dotUpload
	if json.Unmarshal(raw, &file) != nil || file.Name != name || len(file.Data) == 0 || len(file.Data) > maxDotBytes {
		w.WriteHeader(502)
		return
	}
	typ := http.DetectContentType(file.Data)
	disposition := "attachment"
	switch typ {
	case "image/jpeg", "image/png", "image/webp", "image/gif":
		disposition = "inline"
	default:
		typ, _, _ = mime.ParseMediaType(file.MIME)
		if typ == "" || strings.IndexFunc(typ, unicode.IsControl) >= 0 || strings.HasPrefix(typ, "image/") {
			typ = "application/octet-stream"
		}
	}
	w.Header().Set("Content-Type", typ)
	w.Header().Set("Content-Disposition", disposition)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	w.Write(file.Data)
}
