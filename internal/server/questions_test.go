package server

import "testing"

func TestQuestionPage(t *testing.T) {
	raw := []byte(`{"nextCursor":"next","data":[{"startedAt":7,"items":[
 {"id":"a","type":"agentMessage","text":"answer"},
 {"id":"f","type":"functionCallOutput","content":"tool"},
 {"id":"q","type":"userMessage","content":[{"type":"image","url":"data:image/png;base64,abcd"},{"type":"text","text":"# Files mentioned by the user:\nprivate\n## My request:\n问题"}]},
 {"id":"p","type":"userMessage","startedAtMs":8001,"content":[{"type":"localImage","path":"private"}]}
 ]}]}`)
	rows, next, ok := questionPage(raw)
	if !ok || next != "next" || len(rows) != 2 || rows[0] != (questionPreview{"q", "问题", 7000}) || rows[1] != (questionPreview{"p", "", 8001}) {
		t.Fatal(rows, next, ok)
	}
}
