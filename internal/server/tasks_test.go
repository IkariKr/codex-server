package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/IkariKr/codex-server/internal/appserver"
	"github.com/pelletier/go-toml/v2"
)

func TestLocalDesktopTasks(t *testing.T) {
	home := t.TempDir()
	dir := filepath.Join(home, "automations")
	for _, p := range []string{dir, filepath.Join(home, "sqlite")} {
		if err := os.Mkdir(p, 0700); err != nil {
			t.Fatal(err)
		}
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	writer, err := sql.Open("sqlite", filepath.Join(home, "sqlite", "codex.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer writer.Close()
	_, err = writer.Exec("CREATE TABLE automations(id TEXT PRIMARY KEY,status TEXT, updated_at INTEGER, next_run_at INTEGER,last_run_at INTEGER, account_id TEXT,rrule TEXT);CREATE TABLE automation_runs(automation_id TEXT,thread_id TEXT,status TEXT,created_at INTEGER)")
	if err != nil {
		t.Fatal(err)
	}
	db, err := taskDB(home)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec("delete from automations"); err == nil {
		t.Fatal("scheduler must be read only")
	}
	// Stand in for Desktop. No config, database or upstream outside the fixture.
	done := make(chan bool)
	stop := make(chan bool)
	defer func() { close(stop); <-done }()
	go func() {
		defer close(done)
		tick := time.NewTicker(20 * time.Millisecond)
		defer tick.Stop()
		var updated int64
		for {
			select {
			case <-stop:
				return
			case <-tick.C:
				entries, _ := os.ReadDir(dir)
				for _, e := range entries {
					raw, _ := root.ReadFile(taskFile(e.Name()))
					var row scheduledTask
					if toml.Unmarshal(raw, &row) == nil && row.Updated > updated {
						_, err := writer.Exec("INSERT OR REPLACE INTO automations(id,status,updated_at,next_run_at,last_run_at) VALUES(?,?,?,123,12)", row.ID, row.Status, row.Updated)
						if err == nil {
							updated = row.Updated
						}
					}
				}
			}
		}
	}()
	ctx := context.Background()
	save := func(action string, v scheduledTask) scheduledTask {
		t.Helper()
		if _, err := changeTask(ctx, root, db, taskRequest{action, v}, nil); err != nil {
			t.Fatal(action, err)
		}
		rows, err := listTasks(ctx, root, db)
		if err != nil {
			t.Fatal(err)
		}
		if action == "delete" {
			if len(rows) != 0 {
				t.Fatal(rows)
			}
			return scheduledTask{}
		}
		if len(rows) != 1 {
			t.Fatal(rows)
		}
		return rows[0]
	}
	v := save("save", scheduledTask{Kind: "heartbeat", Target: "threadA", Status: "ACTIVE", Rule: "FREQ=DAILY;BYHOUR=8;BYMINUTE=30", Notify: "failed_runs_only", Name: "测试", Prompt: "多行\n'内容'"})
	if v.Next == nil || *v.Next != 123 || v.Notify != "failed_runs_only" {
		t.Fatal(v)
	}
	before := v
	v = save("pause", v)
	if v.Next != nil || v.Status != "PAUSED" {
		t.Fatal(v)
	}
	if _, err := changeTask(ctx, root, db, taskRequest{"delete", before}, nil); err == nil {
		t.Fatal("stale delete")
	}
	v = save("resume", v)
	v = save("restart", v)
	if v.Next == nil || v.Target != "threadA" {
		t.Fatal(v)
	}
	v.Kind = "cron"
	v.Target = ""
	v.Cwds = []string{home}
	v.Environment = "local"
	v.Prompt = "new"
	v.Effort = "high"
	v = save("save", v)
	if v.Target != "" || v.Prompt != "new" || v.Effort != "high" {
		t.Fatal(v)
	}
	recordManualRun(home, v.ID, "manual")
	items := []scheduledTask{v}
	mergeManualRuns(home, items)
	if len(items[0].Runs) != 1 || items[0].Runs[0].Thread != "manual" {
		t.Fatal(items)
	}
	save("delete", v)
}

func TestTaskGuards(t *testing.T) {
	root, err := os.OpenRoot(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	for _, id := range []string{"../other", "a/b", "..", "x:y", "."} {
		if _, _, err := readTask(root, id); err == nil {
			t.Fatal(id)
		}
	}
	v := scheduledTask{Kind: "heartbeat", Target: "threadA", Name: "a", Prompt: "abc", Status: "ACTIVE"}
	for _, rule := range []string{"", "FREQ=SECONDLY", "FREQ=MINUTELY;INTERVAL=0", "FREQ=DAILY;BYHOUR=99", "FREQ=ABC"} {
		v.Rule = rule
		if validateTask(v) == nil {
			t.Fatal(rule)
		}
	}
	for _, rule := range []string{"RRULE:FREQ=MINUTELY;INTERVAL=10", "rrule:freq=minutely;interval=5"} {
		v.Rule = rule
		if err = validateTask(v); err != nil {
			t.Fatal(rule, err)
		}
	}
	cronTask := scheduledTask{Kind: "cron", Name: "c", Prompt: "p", Status: "ACTIVE", Rule: "FREQ=DAILY;BYHOUR=9;BYMINUTE=0", Environment: "local", Cwds: []string{" " + t.TempDir()}}
	if validateTask(cronTask) == nil {
		t.Fatal("leading space cwd must fail")
	}
	b, err := taskDocument(v, []byte("unknown = 2\nprompt = 'other'\nmodel_prompt_sha256 = 'old'"))
	if err != nil || !strings.Contains(string(b), "unknown = 2") || strings.Contains(string(b), "sha256") {
		t.Fatal(string(b), err)
	}
	// Corrupted line in manual-task-runs.jsonl must not drop valid subsequent rows.
	logDir := t.TempDir()
	logPath := filepath.Join(logDir, "manual-task-runs.jsonl")
	if err := os.WriteFile(logPath, []byte("{bad json\n"), 0600); err != nil {
		t.Fatal(err)
	}
	recordManualRun(logDir, "task1", "th-ok")
	items := []scheduledTask{{ID: "task1"}}
	mergeManualRuns(logDir, items)
	if len(items[0].Runs) != 1 || items[0].Runs[0].Thread != "th-ok" {
		t.Fatal(items[0].Runs)
	}
}
func TestTaskManualRun(t *testing.T) {
	for _, kind := range []string{"cron", "heartbeat"} {
		for _, state := range []string{"active", "idle"} {
			task := scheduledTask{Kind: kind, Target: "a", Cwds: []string{"dir"}, Environment: "local", Prompt: "hello"}
			sent := 0
			id, err := runTask(context.Background(), task, func(ctx context.Context, method string, p json.RawMessage) (json.RawMessage, *appserver.RPCError, error) {
				if method == "turn/start" {
					sent++
					if !strings.Contains(string(p), `"threadId":"a"`) || !strings.Contains(string(p), `"text":"hello"`) {
						t.Fatal(string(p))
					}
					return json.RawMessage(`{"turn":{"id":"turn"}}`), nil, nil
				}
				if kind == "cron" && method != "thread/start" || kind == "heartbeat" && method != "thread/resume" {
					t.Fatal(method)
				}
				return json.RawMessage(`{"thread":{"id":"a","status":{"type":"` + state + `"}}}`), nil, nil
			})
			if state == "active" && (sent > 0 || err == nil) || state == "idle" && (sent != 1 || err != nil || id != "a") {
				t.Fatal(kind, state, err, sent)
			}
		}
	}
}

func TestTaskEndpointGuards(t *testing.T) {
	protected, _, _ := newTestServer(t, false, 1)
	local, _, _ := newTestServer(t, true, 1)
	for _, tc := range []struct {
		srv            *Server
		method, origin string
		want           int
	}{
		{protected, "GET", "", 401},
		{protected, "POST", "", 401},
		{local, "POST", "https://example.org", 403},
		{local, "POST", "", 503},
	} {
		req := httptest.NewRequest(tc.method, "http://127.0.0.1/api/tasks", strings.NewReader("{}"))
		req.Header.Set("Content-Type", "application/json")
		if tc.origin != "" {
			req.Header.Set("Origin", tc.origin)
		}
		rec := httptest.NewRecorder()
		tc.srv.Handler().ServeHTTP(rec, req)
		if rec.Code != tc.want {
			t.Fatalf("%s %s got %d, expected %d", tc.method, tc.origin, rec.Code, tc.want)
		}
	}
}

func TestDeleteStoppedTasksWithoutDesktopRewrite(t *testing.T) {
	const past = "FREQ=DAILY;BYHOUR=2;BYMINUTE=38;BYSECOND=56;UNTIL=20261227T184356Z"
	for _, status := range []string{"ACTIVE", "PAUSED"} {
		t.Run(status, func(t *testing.T) {
			root, err := os.OpenRoot(t.TempDir())
			if err != nil {
				t.Fatal(err)
			}
			defer root.Close()
			db, err := sql.Open("sqlite", ":memory:")
			if err != nil {
				t.Fatal(err)
			}
			defer db.Close()
			ctx := context.Background()
			task := scheduledTask{ID: "local", Kind: "heartbeat", Target: "threadA", Name: "test", Prompt: "test", Updated: 7, Status: status, Rule: past}
			if status == "PAUSED" {
				task.Rule = "RRULE:FREQ=MINUTELY;INTERVAL=10"
			}
			raw, err := taskDocument(task, nil)
			if err != nil {
				t.Fatal(err)
			}
			if err = replaceTask(root, task.ID, nil, raw); err != nil {
				t.Fatal(err)
			}
			if _, err = db.Exec("CREATE TABLE automations(id TEXT,status TEXT,updated_at INTEGER,next_run_at INTEGER,account_id TEXT,rrule TEXT)"); err != nil {
				t.Fatal(err)
			}
			if _, err = db.Exec("INSERT INTO automations VALUES('local',?,7,NULL,NULL,?)", status, task.Rule); err != nil {
				t.Fatal(err)
			}
			if status == "ACTIVE" {
				if taskAlreadyStopped(ctx, db, task, 1) {
					t.Fatal("future deadline")
				}
				for _, change := range []string{"next_run_at=1", "updated_at=8", "rrule='FREQ=DAILY'", "account_id='other'"} {
					if _, err = db.Exec("UPDATE automations SET " + change); err != nil {
						t.Fatal(err)
					}
					if taskAlreadyStopped(ctx, db, task, time.Now().UnixMilli()) {
						t.Fatal(change)
					}
					if _, err = db.Exec("UPDATE automations SET next_run_at=NULL,updated_at=7,rrule=?,account_id=NULL", past); err != nil {
						t.Fatal(err)
					}
				}
			}
			if _, err = changeTask(ctx, root, db, taskRequest{"delete", task}, nil); err != nil {
				t.Fatal(err)
			}
			data, err := root.ReadFile(taskFile(task.ID))
			var after scheduledTask
			if err != nil || toml.Unmarshal(data, &after) != nil || after.Status != "DELETED" {
				t.Fatal("missing tombstone", err)
			}
		})
	}
}
