package server

import (
	"bytes"
	"encoding/json"
	"mime/multipart"
	"net/http/httptest"
	"testing"
)

func TestDotAttachmentAccess(t *testing.T) {
	t.Setenv("CODEX_DOT_EXE", "configured")
	t.Setenv("CODEX_DOT_DIR", "configured")
	for _, tc := range []struct {
		open           bool
		method, origin string
		want           int
	}{
		{false, "GET", "", 401}, {true, "GET", "https://other.invalid", 403},
		{true, "POST", "", 403}, {true, "POST", "http://other.invalid", 403},
		{true, "GET", "", 400}, {true, "POST", "http://127.0.0.1", 400},
	} {
		s, _, _ := newTestServer(t, tc.open, 1)
		req := httptest.NewRequest(tc.method, "http://127.0.0.1/api/dot/attachments?name=EVA&id=..", nil)
		req.Header.Set("Origin", tc.origin)
		w := httptest.NewRecorder()
		s.Handler().ServeHTTP(w, req)
		if w.Code != tc.want {
			t.Errorf("%+v got %d", tc, w.Code)
		}
	}
}

func TestDotMultipart(t *testing.T) {
	for _, tc := range []struct{ count, size, want int }{{0, 1, 400}, {1, 0, 400}, {2, 1, 200}, {5, 1, 413}, {2, 600000, 413}} {
		var body bytes.Buffer
		form := multipart.NewWriter(&body)
		form.WriteField("name", "EVA")
		form.WriteField("text", "附件\r\n测试")
		for i := 0; i < tc.count; i++ {
			part, err := form.CreateFormFile("files", "同名.txt")
			if err != nil {
				t.Fatal(err)
			}
			part.Write(bytes.Repeat([]byte{byte('A' + i)}, tc.size))
		}
		form.Close()
		req := httptest.NewRequest("POST", "/", &body)
		req.Header.Set("Content-Type", form.FormDataContentType())
		var payload dotRequest
		files, status := readDotFiles(httptest.NewRecorder(), req, &payload, 1)
		if status != tc.want {
			t.Fatalf("%+v got %d", tc, status)
		}
		if status == 200 && (payload.Name != "EVA" || payload.Text != "附件\n测试" || len(files) != 2 || files[0].Name != "同名.txt" || files[1].MIME != "text/plain" || string(files[1].Data) != "B") {
			t.Fatal("lost message or duplicate filename")
		}
	}
}

func TestDotDownload(t *testing.T) {
	for _, tc := range []struct {
		name, body, disposition string
		status                  int
	}{
		{"EVA", "\x89PNG\r\n\x1a\n", "inline", 200},
		{"EVA", "<script>alert(1)</script>", "attachment", 200},
		{"Other", "hello", "", 502},
	} {
		raw, _ := json.Marshal(dotUpload{Name: tc.name, MIME: "image/png", Data: []byte(tc.body)})
		w := httptest.NewRecorder()
		writeDotDownload(w, "EVA", raw)
		if w.Code != tc.status || w.Header().Get("Content-Disposition") != tc.disposition {
			t.Errorf("bad response for %+v: %d", tc, w.Code)
		}
		if w.Code == 200 && (w.Body.String() != tc.body || w.Header().Get("X-Content-Type-Options") != "nosniff") {
			t.Fatal("corrupt or unsafe response")
		}
	}
}
