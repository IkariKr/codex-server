package server

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/IkariKr/codex-server/internal/appserver"
	"github.com/pelletier/go-toml/v2"
	rrule "github.com/teambition/rrule-go"
	_ "modernc.org/sqlite"
)

// Desktop owns scheduling. Only its v1 local task files are editable. The
// scheduler database is read-only and may still contain removed tasks.
type scheduledTask struct {
	ID          string    `json:"id" toml:"id"`
	Kind        string    `json:"kind" toml:"kind"`
	Name        string    `json:"name" toml:"name"`
	Prompt      string    `json:"prompt" toml:"prompt"`
	Status      string    `json:"status" toml:"status"`
	Rule        string    `json:"rrule" toml:"rrule"`
	Target      string    `json:"targetThreadId" toml:"target_thread_id"`
	Cwds        []string  `json:"cwds" toml:"cwds"`
	Notify      string    `json:"notificationPolicy" toml:"notification_policy"`
	Model       string    `json:"model" toml:"model"`
	Effort      string    `json:"reasoningEffort" toml:"reasoning_effort"`
	Environment string    `json:"executionEnvironment" toml:"execution_environment"`
	Updated     int64     `json:"updatedAt" toml:"updated_at"`
	Next        *int64    `json:"nextRunAt" toml:"-"`
	Last        *int64    `json:"lastRunAt" toml:"-"`
	Runs        []taskRun `json:"runs" toml:"-"`
}
type taskRun struct {
	Thread string `json:"threadId"`
	Status string `json:"status"`
	At     int64  `json:"createdAt"`
}
type taskRequest struct {
	Action string        `json:"action"`
	Task   scheduledTask `json:"task"`
}

var taskID = regexp.MustCompile(`^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,159}$`)
var rruleZeroInterval = regexp.MustCompile(`(?i)(?:^|;)INTERVAL=0*(?:;|$)`)
var changedTask = errors.New("任务已变化，请刷新后重试")

func taskFile(id string) string { return filepath.Join(id, "automation.toml") }
func readTask(root *os.Root, id string) (scheduledTask, []byte, error) {
	var t scheduledTask
	if !taskID.MatchString(id) || !filepath.IsLocal(id) {
		return t, nil, changedTask
	}
	info, err := root.Lstat(id)
	if err != nil || !info.IsDir() {
		return t, nil, changedTask
	}
	info, err = root.Lstat(taskFile(id))
	if err != nil || !info.Mode().IsRegular() || info.Size() > 1<<20 {
		return t, nil, changedTask
	}
	b, err := root.ReadFile(taskFile(id))
	var meta struct{ Version int }
	if err != nil || toml.Unmarshal(b, &meta) != nil || meta.Version != 1 || toml.Unmarshal(b, &t) != nil || t.ID != id ||
		(t.Kind != "heartbeat" && t.Kind != "cron") || (t.Status != "ACTIVE" && t.Status != "PAUSED") {
		return t, nil, changedTask
	}
	if t.Kind == "cron" && t.Environment == "" {
		t.Environment = "worktree"
	}
	if t.Cwds == nil {
		t.Cwds = []string{}
	}
	t.Runs = []taskRun{}
	return t, b, nil
}

func taskDB(home string) (*sql.DB, error) {
	path := filepath.ToSlash(filepath.Join(home, "sqlite", "codex.db"))
	if !strings.HasPrefix(path, "/") {
		path = "/" + path
	}
	u := url.URL{Scheme: "file", Path: path, RawQuery: "mode=ro&_pragma=busy_timeout(5000)"}
	return sql.Open("sqlite", u.String())
}

func listTasks(ctx context.Context, root *os.Root, db *sql.DB) ([]scheduledTask, error) {
	entries, err := os.ReadDir(root.Name())
	if err != nil {
		return nil, err
	}
	tasks := []scheduledTask{}
	index := map[string]int{}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		t, _, err := readTask(root, entry.Name())
		if err != nil {
			continue
		}
		index[t.ID] = len(tasks)
		tasks = append(tasks, t)
	}
	rows, err := db.QueryContext(ctx, "SELECT id, next_run_at, last_run_at, status FROM automations WHERE account_id IS NULL")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, status string
		var next, last *int64
		if err := rows.Scan(&id, &next, &last, &status); err != nil {
			return nil, err
		}
		if i, ok := index[id]; ok {
			if tasks[i].Status == "ACTIVE" && status == "ACTIVE" {
				tasks[i].Next = next
			}
			tasks[i].Last = last
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	runs, err := db.QueryContext(ctx, "SELECT automation_id,coalesce(thread_id,''),status,created_at FROM automation_runs ORDER BY created_at DESC")
	if err != nil {
		return nil, err
	}
	defer runs.Close()
	for runs.Next() {
		var id string
		var run taskRun
		if err := runs.Scan(&id, &run.Thread, &run.Status, &run.At); err != nil {
			return nil, err
		}
		if i, ok := index[id]; ok {
			tasks[i].Runs = append(tasks[i].Runs, run)
		}
	}
	// A heartbeat can have a dispatch timestamp but no separate inbox run.
	for i := range tasks {
		t := &tasks[i]
		if t.Kind == "heartbeat" && t.Last != nil && len(t.Runs) == 0 {
			t.Runs = append(t.Runs, taskRun{t.Target, "TRIGGERED", *t.Last})
		}
	}
	sort.Slice(tasks, func(i, j int) bool {
		a, b := tasks[i], tasks[j]
		if a.Next != nil && b.Next != nil && *a.Next != *b.Next {
			return *a.Next < *b.Next
		}
		if (a.Next == nil) != (b.Next == nil) {
			return a.Next != nil
		}
		return a.Updated > b.Updated
	})
	return tasks, runs.Err()
}

func validateTask(t scheduledTask) error {
	if strings.TrimSpace(t.Name) == "" || len(t.Name) > 600 || strings.TrimSpace(t.Prompt) == "" || len(t.Prompt) > 40000 {
		return errors.New("请检查名称和说明，说明最多 40000 字节")
	}
	if t.Status != "ACTIVE" && t.Status != "PAUSED" || t.Notify != "" && t.Notify != "failed_runs_only" {
		return errors.New("无效任务设置")
	}
	rule := strings.TrimSpace(t.Rule)
	if len(rule) >= 6 && strings.EqualFold(rule[:6], "RRULE:") {
		rule = rule[6:]
	}
	ruleUpper := strings.ToUpper(rule)
	if len(rule) > 512 || strings.ContainsAny(rule, "\r\n") || !strings.HasPrefix(ruleUpper, "FREQ=") || rruleZeroInterval.MatchString(ruleUpper) {
		return errors.New("无效时间规则")
	}
	opt, err := rrule.StrToROption(ruleUpper)
	if err != nil || len(opt.Bysecond) > 1 || opt.Freq == rrule.SECONDLY || opt.Interval < 0 || opt.Interval > 100000 || opt.Count < 0 {
		return errors.New("请检查时间规则，最短间隔为一分钟")
	}
	if _, err := rrule.NewRRule(*opt); err != nil {
		return errors.New("无效时间规则")
	}
	switch t.Kind {
	case "heartbeat":
		if !taskID.MatchString(t.Target) {
			return errors.New("请选择目标会话")
		}
	case "cron":
		if len(t.Cwds) == 0 || t.Environment != "local" && t.Environment != "worktree" {
			return errors.New("请选择运行环境和目录")
		}
		for _, dir := range t.Cwds {
			if strings.TrimSpace(dir) != dir || dir == "" || strings.ContainsAny(dir, "\r\n\x00") || !filepath.IsAbs(dir) || strings.HasPrefix(dir, `\\`) {
				return errors.New("请使用本机绝对路径")
			}
		}
		switch t.Effort {
		case "", "none", "minimal", "low", "medium", "high", "xhigh":
		default:
			return errors.New("无效推理强度")
		}
	default:
		return errors.New("无效任务类型")
	}
	return nil
}

// Keep unknown fields from Desktop. Never accept arbitrary TOML or paths from an action.
func taskDocument(t scheduledTask, old []byte) ([]byte, error) {
	doc := map[string]any{"version": 1, "id": t.ID, "created_at": t.Updated}
	if old != nil {
		if err := toml.Unmarshal(old, &doc); err != nil {
			return nil, err
		}
	}
	if doc["prompt"] != t.Prompt {
		delete(doc, "model_prompt_sha256")
	}
	doc["name"], doc["prompt"], doc["kind"], doc["updated_at"], doc["status"], doc["rrule"] = t.Name, t.Prompt, t.Kind, t.Updated, t.Status, t.Rule
	delete(doc, "notification_policy")
	if t.Notify != "" {
		doc["notification_policy"] = t.Notify
	}
	if t.Kind == "heartbeat" {
		doc["target_thread_id"] = t.Target
		for _, k := range []string{"cwds", "model", "reasoning_effort", "execution_environment", "local_environment_config_path", "target"} {
			delete(doc, k)
		}
	} else {
		delete(doc, "target_thread_id")
		if !bytes.Equal(queueJSON(doc["cwds"]), queueJSON(t.Cwds)) {
			delete(doc, "target")
			delete(doc, "local_environment_config_path")
		}
		doc["cwds"], doc["execution_environment"] = t.Cwds, t.Environment
		for k, v := range map[string]string{"model": t.Model, "reasoning_effort": t.Effort} {
			if v != "" {
				doc[k] = v
			} else {
				delete(doc, k)
			}
		}
	}
	return toml.Marshal(doc)
}

func replaceTask(root *os.Root, id string, old, data []byte) error {
	path := taskFile(id)
	if old == nil {
		if err := root.Mkdir(id, 0700); err != nil {
			return changedTask
		}
		defer root.Remove(id) // removes only an empty directory after failed creation
	}
	tmp := filepath.Join(id, ".tmp-"+rand.Text())
	f, err := root.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer root.Remove(tmp)
	_, err = f.Write(data)
	if err == nil {
		err = f.Sync()
	}
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		return err
	}
	if old != nil {
		if _, current, err := readTask(root, id); err != nil || !bytes.Equal(current, old) {
			return changedTask
		}
	}
	return root.Rename(tmp, path)
}

type taskCall func(context.Context, string, json.RawMessage) (json.RawMessage, *appserver.RPCError, error)

func runTask(ctx context.Context, t scheduledTask, call taskCall) (string, error) {
	// Never redirect a worktree or a multi-root task to the user's working tree.
	method := "thread/resume"
	params := map[string]any{"threadId": t.Target, "excludeTurns": true}
	if t.Kind == "cron" {
		if t.Environment != "local" || len(t.Cwds) != 1 || strings.TrimSpace(t.Cwds[0]) == "" {
			return "", errors.New("请在桌面端立即运行工作树或多目录任务")
		}
		method = "thread/start"
		params = map[string]any{"cwd": t.Cwds[0]}
		if t.Model != "" {
			params["model"] = t.Model
		}
	}
	raw, rpcErr, err := call(ctx, method, queueJSON(params))
	var data struct{ Thread queueThread }
	if err != nil || rpcErr != nil || json.Unmarshal(raw, &data) != nil || data.Thread.ID == "" || t.Kind == "heartbeat" && data.Thread.ID != t.Target {
		return "", errors.New("无法打开目标会话")
	}
	if data.Thread.Status.Type != "idle" {
		return "", errors.New("会话忙碌或未就绪，请稍后重试")
	}
	turn := map[string]any{"threadId": data.Thread.ID, "input": []any{map[string]any{"type": "text", "text": t.Prompt, "text_elements": []any{}}}}
	if t.Kind == "cron" && t.Effort != "" {
		turn["effort"] = t.Effort
	}
	raw, rpcErr, err = call(ctx, "turn/start", queueJSON(turn))
	var out struct{ Turn queueTurn }
	if err != nil || rpcErr != nil || json.Unmarshal(raw, &out) != nil || out.Turn.ID == "" {
		return "", errors.New("未确认运行结果，请先检查目标会话，避免重复执行")
	}
	return data.Thread.ID, nil
}

// Restart has to span two Desktop sync cycles. Restore the active file even
// if the browser disconnects while Desktop is processing the pause.
func waitTask(ctx context.Context, db *sql.DB, task scheduledTask) bool {
	deadline := time.Now().Add(6 * time.Second)
	timer := time.NewTimer(0)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return false
		case <-timer.C:
		}
		var state string
		var updated int64
		err := db.QueryRowContext(ctx, "SELECT status,updated_at FROM automations WHERE id = ? AND account_id IS NULL", task.ID).Scan(&state, &updated)
		if err == nil && state == task.Status && updated >= task.Updated {
			return true
		}
		if time.Now().After(deadline) {
			return false
		}
		timer.Reset(200 * time.Millisecond)
	}
}

func (t scheduledTask) sameSettings(v scheduledTask) bool {
	return t.Kind == v.Kind && t.Name == v.Name && t.Prompt == v.Prompt && t.Status == v.Status &&
		t.Rule == v.Rule && t.Notify == v.Notify && t.Target == v.Target && t.Environment == v.Environment &&
		t.Model == v.Model && t.Effort == v.Effort && slices.Equal(t.Cwds, v.Cwds)
}

// A tombstone is filtered out of Desktop sync. Skip the pause handshake only
// when Desktop already has the same local revision and cannot schedule a run.
func taskAlreadyStopped(ctx context.Context, db *sql.DB, saved scheduledTask, now int64) bool {
	var status string
	var updated int64
	var next *int64
	var rule sql.NullString
	err := db.QueryRowContext(ctx, "SELECT status,updated_at,next_run_at,rrule FROM automations WHERE id = ? AND account_id IS NULL", saved.ID).Scan(&status, &updated, &next, &rule)
	if err != nil || updated != saved.Updated {
		return false
	}
	if status == "PAUSED" {
		return true
	}
	if status != "ACTIVE" || next != nil || !rule.Valid || rule.String != saved.Rule {
		return false
	}
	var expired bool
	seen := false
	for _, field := range strings.Split(strings.TrimPrefix(strings.ToUpper(saved.Rule), "RRULE:"), ";") {
		if value, ok := strings.CutPrefix(field, "UNTIL="); ok {
			if seen {
				return false
			}
			seen = true
			deadline, err := time.Parse("20060102T150405Z", value)
			expired = err == nil && deadline.UnixMilli() < now
		}
	}
	return expired
}

func changeTask(ctx context.Context, root *os.Root, db *sql.DB, req taskRequest, call taskCall) (string, error) {
	t := req.Task
	var old []byte
	var stopped bool
	now := time.Now().UnixMilli()
	if t.ID == "" {
		if req.Action != "save" {
			return "", changedTask
		}
		t.ID = hex.EncodeToString(makeRandomID())
		t.Updated = now
	} else {
		saved, raw, err := readTask(root, t.ID)
		if err != nil || t.Updated != saved.Updated {
			return "", changedTask
		}
		old = raw
		stopped = req.Action == "delete" && taskAlreadyStopped(ctx, db, saved, now)
		if req.Action == "save" && t.sameSettings(saved) {
			return "", nil
		}
		if req.Action != "save" {
			t = saved
		}
		t.Updated = max(now, saved.Updated+1)
	}
	switch req.Action {
	case "save":
		if err := validateTask(t); err != nil {
			return "", err
		}
	case "run":
		return runTask(ctx, t, call)
	case "pause":
		t.Status = "PAUSED"
	case "restart", "resume", "delete":
		// Desktop filters tombstones out of its sync loop. Confirm the pause
		// before deleting so a stale scheduler row cannot trigger the task.
		if (req.Action == "delete" && !stopped) || (req.Action == "restart" && t.Status == "ACTIVE") {
			t.Status = "PAUSED"
			paused, err := taskDocument(t, old)
			if err != nil {
				return "", err
			}
			if err = replaceTask(root, t.ID, old, paused); err != nil {
				return "", err
			}
			// Keep waiting even if the client disconnects so we restore old on timeout.
			if !waitTask(context.WithoutCancel(ctx), db, t) {
				if err = replaceTask(root, t.ID, paused, old); err != nil {
					return "", err
				}
				return "", errors.New("桌面端未确认暂停，已恢复原配置")
			}
			old = paused
			t.Updated = max(t.Updated+1, time.Now().UnixMilli())
		}
		t.Status = "ACTIVE"
		if req.Action == "delete" {
			t.Status = "DELETED"
		}
	default:
		return "", errors.New("未知操作")
	}
	doc, err := taskDocument(t, old)
	if err != nil {
		return "", err
	}
	if err = replaceTask(root, t.ID, old, doc); err != nil {
		return "", err
	}
	if t.Status != "DELETED" && !waitTask(ctx, db, t) {
		return "", errors.New("配置已写入，桌面端尚未确认状态，请刷新核对")
	}
	return "", nil
}

func makeRandomID() []byte {
	b := make([]byte, 16)
	rand.Read(b)
	return b
}

func (s *Server) handleTasks(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	fail := func(code int, msg string) { writeJSON(w, code, map[string]string{"error": msg}) }
	if s.cfg.Hub == nil {
		fail(503, "Codex 未连接")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 40*time.Second)
	defer cancel()
	epoch, account, online := s.cfg.Hub.SessionKey()
	if !online {
		fail(503, "Codex 未连接")
		return
	}
	linked, err := appserver.DesktopConnection(ctx, s.cfg.Hub.Status().UpstreamURL)
	if err != nil || linked != appserver.DesktopLinked {
		fail(503, "请连接本机 Codex 桌面端")
		return
	}
	home := os.Getenv("CODEX_HOME")
	if home == "" {
		user, err := os.UserHomeDir()
		if err != nil {
			fail(503, "无法定位 Codex")
			return
		}
		home = filepath.Join(user, ".codex")
	}
	if !filepath.IsAbs(home) {
		fail(503, "Codex 目录无效")
		return
	}
	db, err := taskDB(home)
	if err != nil {
		fail(503, "无法读取调度记录")
		return
	}
	defer db.Close()
	if err = db.PingContext(ctx); err != nil {
		fail(503, "无法连接本机调度库")
		return
	}
	dir := filepath.Join(home, "automations")
	if r.Method == "POST" {
		if !s.taskMu.TryLock() {
			fail(409, "正在处理其他操作，请稍后重试")
			return
		}
		defer s.taskMu.Unlock()
		if err = os.Mkdir(dir, 0700); err != nil && !os.IsExist(err) {
			fail(503, "无法打开任务目录")
			return
		}
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		if r.Method == "GET" && os.IsNotExist(err) {
			writeJSON(w, 200, map[string]any{"tasks": []scheduledTask{}})
			return
		}
		fail(503, "无法打开任务目录")
		return
	}
	defer root.Close()
	if r.Method == "GET" {
		tasks, err := listTasks(ctx, root, db)
		if err != nil {
			fail(503, "无法读取调度记录")
			return
		}
		mergeManualRuns(s.cfg.DataDir, tasks)
		writeJSON(w, 200, map[string]any{"tasks": tasks})
		return
	}
	var req taskRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20))
	if dec.Decode(&req) != nil || dec.Decode(new(any)) != io.EOF {
		fail(400, "无效请求")
		return
	}
	if e, a, ok := s.cfg.Hub.SessionKey(); !ok || e != epoch || a != account {
		fail(409, "连接已变化，请刷新")
		return
	}
	thread, err := changeTask(ctx, root, db, req, func(ctx context.Context, m string, p json.RawMessage) (json.RawMessage, *appserver.RPCError, error) {
		return s.cfg.Hub.CallInSession(ctx, epoch, account, m, p)
	})
	if err != nil {
		var pathErr *os.PathError
		if errors.As(err, &pathErr) {
			fail(500, "任务文件操作失败")
			return
		}
		fail(409, err.Error())
		return
	}
	if thread != "" {
		recordManualRun(s.cfg.DataDir, req.Task.ID, thread)
	}
	writeJSON(w, 200, map[string]string{"message": "ok", "threadId": thread})
}

// Manual turns are ordinary Codex conversations. Keep only their references,
// never copy prompts or pretend these are scheduler completion reports.
func recordManualRun(dir, id, thread string) {
	if dir == "" || !taskID.MatchString(id) {
		return
	}
	f, err := os.OpenFile(filepath.Join(dir, "manual-task-runs.jsonl"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0600)
	if err != nil {
		return
	}
	defer f.Close()
	_ = json.NewEncoder(f).Encode(struct {
		ID  string
		Run taskRun
	}{id, taskRun{thread, "MANUAL", time.Now().UnixMilli()}})
}
func mergeManualRuns(dir string, tasks []scheduledTask) {
	if dir == "" {
		return
	}
	f, err := os.Open(filepath.Join(dir, "manual-task-runs.jsonl"))
	if err != nil {
		return
	}
	defer f.Close()
	byID := map[string]*scheduledTask{}
	for i := range tasks {
		byID[tasks[i].ID] = &tasks[i]
	}
	scanner := bufio.NewScanner(f)
	scanner.Buffer(make([]byte, 0, 64*1024), 512*1024)
	for scanner.Scan() {
		line := bytes.TrimSpace(scanner.Bytes())
		if len(line) == 0 {
			continue
		}
		var row struct {
			ID  string
			Run taskRun
		}
		if json.Unmarshal(line, &row) != nil {
			continue
		}
		if t := byID[row.ID]; t != nil {
			t.Runs = append(t.Runs, row.Run)
			if t.Last == nil || row.Run.At > *t.Last {
				at := row.Run.At
				t.Last = &at
			}
		}
	}
	for _, t := range byID {
		sort.SliceStable(t.Runs, func(i, j int) bool { return t.Runs[i].At > t.Runs[j].At })
	}
}
