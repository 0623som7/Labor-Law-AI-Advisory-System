package api

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"laborlaw/internal/id"
	"laborlaw/internal/port"
)

// reviewTaskType 是审查任务的类型标识，与 openapi Task.type 的示例一致。
const reviewTaskType = "review.run"

// reviewAttempts 是审查任务的总尝试次数（首次 + 2 次重试）。
//
// 这个数字不是抄来的：port/worker.go 的契约写明"返回 *AppError 时按
// Code.Retryable 决定重试，最多 2 次"。编排层拿不到尝试次数，只能在这里
// 依据同一份契约判断"这次失败是不是终局"——判错的代价是任务行永远停在 running。
const reviewAttempts = 3

// createReviewRequest 对应 openapi 的 ReviewRequest。
type createReviewRequest struct {
	FileID    string   `json:"file_id"`
	RuleScope []string `json:"rule_scope"`
	// WorkLocation 允许用户覆盖合同抽取的工作地，用于匹配当地最低工资。
	WorkLocation string `json:"work_location"`
	// Async 目前被忽略：链路只有异步一种跑法。保留字段是为了让前端
	// 按契约传 async=false 时也不会 400——但响应始终是 202 Accepted。
	// 契约已同步标注（openapi 的 async description 与 200 响应说明）：
	// 一次审查实测 50–110 秒，同步等人会被网关掐断，这个分支不做。
	Async bool `json:"async"`
}

// reviewTaskPayload 是写进 tasks.payload 的任务载荷。
//
// 字段名必须与 internal/agent.ReviewPayload 逐字一致；两处各定义一份是刻意的：
// api 不该 import 编排层，否则整个依赖方向会反过来（api → agent → store → port）。
type reviewTaskPayload struct {
	ReviewID     string   `json:"review_id"`
	FileID       string   `json:"file_id"`
	UserID       string   `json:"user_id"`
	RuleScope    []string `json:"rule_scope,omitempty"`
	WorkLocation string   `json:"work_location,omitempty"`
}

// createReview 处理 POST /api/v1/contracts/review。
//
// 顺序：验归属 → 验解析完成 → 复用已有审查 → 建 review + task → 入池。
// 每一步失败都带明确业务码，绝不"先建任务再校验"——那会留下一条永远 pending 的孤儿任务。
func (a *API) createReview(c *gin.Context) {
	ctx := c.Request.Context()
	userID := UserID(c)

	if a.store == nil || a.submitter == nil || a.reviewHandler == nil {
		a.notImplemented("合同审查")(c)
		return
	}

	var req createReviewRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		FailCode(c, port.CodeInvalidArgument, "请求体不是合法的 JSON")
		return
	}
	fileID := strings.TrimSpace(req.FileID)
	if fileID == "" {
		FailCode(c, port.CodeInvalidArgument, "file_id 不能为空")
		return
	}
	if len(req.RuleScope) > 32 {
		FailCode(c, port.CodeInvalidArgument, "rule_scope 最多 32 条")
		return
	}
	scope := make([]string, 0, len(req.RuleScope))
	for _, s := range req.RuleScope {
		if s = strings.TrimSpace(s); s != "" {
			scope = append(scope, s)
		}
	}
	workLocation := strings.TrimSpace(req.WorkLocation)

	// 1. 归属：Get 自带 user_id 条件，别人的文件在这里就是 40401。
	if _, err := a.store.File().Get(ctx, userID, fileID); err != nil {
		if port.IsCode(err, port.CodeNotFound) {
			FailCode(c, port.CodeNotFound, "合同不存在")
			return
		}
		Fail(c, err)
		return
	}

	// 2. 必须解析完成：没有文本块，抽取只能拿到空串，跑完也是 42201。
	if _, err := a.store.File().LoadPages(ctx, fileID); err != nil {
		if port.IsCode(err, port.CodeNotFound) {
			FailCode(c, port.CodeNoTextLayer, "合同尚未解析完成，请稍后再试")
			return
		}
		Fail(c, err)
		return
	}

	// 3. 同一文件不重复审：已成功直接回结果，进行中回任务号，失败则重开一份。
	//
	// "进行中"必须以**任务**状态为准，不能只看 review 的 status：
	// worker 进程被重启/超时打断时，任务被标成 failed，而 review 还停在
	// pending——只看 review 就会把用户引到一个永远不会前进的 task_id 上。
	var reopenExisting *port.Review
	if existing, err := a.store.Review().GetByFile(ctx, userID, fileID); err == nil {
		switch existing.Status {
		case port.TaskSucceeded:
			OK(c, toReviewDTO(existing))
			return
		case port.TaskPending, port.TaskRunning:
			if task, err := a.store.Task().Get(ctx, existing.TaskID); err == nil && !task.Status.Terminal() {
				Accepted(c, reviewAcceptedDTO{
					TaskID:   existing.TaskID,
					ReviewID: existing.ID,
					Status:   string(existing.Status),
				})
				return
			}
			// 任务已经死了，把这份审查收尾成 failed，再重开一份。
			reopenExisting = existing
		}
	} else if !port.IsCode(err, port.CodeNotFound) {
		Fail(c, err)
		return
	}

	// 3.1 旧审查收尾：留着 running/pending 的孤儿记录会让"最近一次审查"永远指向它。
	if reopenExisting != nil {
		_ = a.store.Review().Update(ctx, &port.Review{
			ID:        reopenExisting.ID,
			FileID:    reopenExisting.FileID,
			Status:    port.TaskFailed,
			UpdatedAt: time.Now().UTC(),
		})
	}

	// 4. 建任务与审查主记录。task 先建：review.task_id 要指向它。
	task := &port.Task{
		ID:      id.New(),
		Type:    reviewTaskType,
		Status:  port.TaskPending,
		Payload: mustJSON(reviewTaskPayload{FileID: fileID, UserID: userID, RuleScope: scope}),
	}
	review := &port.Review{
		ID:     id.New(),
		FileID: fileID,
		UserID: userID,
		Status: port.TaskPending,
		TaskID: task.ID,
	}
	// payload 里的 review_id 要在 review 生成后才能写入，这里补一次。
	task.Payload = mustJSON(reviewTaskPayload{
		ReviewID:     review.ID,
		FileID:       fileID,
		UserID:       userID,
		RuleScope:    scope,
		WorkLocation: workLocation,
	})

	if err := a.store.Task().Create(ctx, task); err != nil {
		Fail(c, err)
		return
	}
	if err := a.store.Review().Create(ctx, review); err != nil {
		// 并发重复：两个请求同时过了上面的 GetByFile 查重（查重与建记录不在同一事务里，
		// 中间还夹着建 task），数据库的 uk_reviews_active_file 拦住后插入者。
		// 这里换回已存在的那条，让前端继续轮询它的 task_id——用户看到的是"已经开始了"，
		// 而不是 40901。做法与 files.go 处理 sha256 重复一致。
		if port.CodeOf(err) == port.CodeConflict {
			_ = a.store.Task().Finish(context.WithoutCancel(ctx), task.ID, port.TaskFailed, "并发审查：记录已存在")
			if existing, gerr := a.store.Review().GetByFile(ctx, userID, fileID); gerr == nil {
				Accepted(c, reviewAcceptedDTO{
					TaskID:   existing.TaskID,
					ReviewID: existing.ID,
					Status:   string(existing.Status),
				})
				return
			}
		}
		// 任务已落库但审查没建成：把任务标记失败，不留一条会被人捡起来的孤儿。
		_ = a.store.Task().Finish(context.WithoutCancel(ctx), task.ID, port.TaskFailed, "创建审查记录失败")
		Fail(c, err)
		return
	}

	// 5. 入池。队列满时 42901 会立刻返回，任务行同步标失败，前端重试即可。
	if err := a.submitter.Submit(ctx, task, a.reviewHandlerFor(task.ID)); err != nil {
		_ = a.store.Task().Finish(context.WithoutCancel(ctx), task.ID, port.TaskFailed, "任务排队失败，请重试")
		if updateErr := a.store.Review().Update(context.WithoutCancel(ctx), &port.Review{
			ID:     review.ID,
			FileID: fileID,
			Status: port.TaskFailed,
		}); updateErr != nil {
			a.log.Warn("review mark failed after submit error", "review_id", review.ID, "err", updateErr.Error())
		}
		Fail(c, err)
		return
	}

	Accepted(c, reviewAcceptedDTO{
		TaskID:   task.ID,
		ReviewID: review.ID,
		Status:   string(port.TaskPending),
	})
}

// reviewHandlerFor 把编排层 handler 包上一层"任务状态回写"。
//
// 为什么状态回写放在这里而不是 worker 里：worker 只认识 port.Handler，
// 它不该知道任务表长什么样（pool.go 的注释也是这个意思——进度靠 ProgressSink）。
// api 同时持有 store 与 handler，是唯一自然的汇合点。
func (a *API) reviewHandlerFor(taskID string) port.Handler {
	attempt := 0
	return func(ctx context.Context, payload json.RawMessage, progress func(int, string)) error {
		attempt++
		err := a.reviewHandler(ctx, payload, progress)

		// 取消过的任务已经是终态：保留用户的选择，不被后续结果覆盖。
		finCtx := context.WithoutCancel(ctx)
		switch {
		case err == nil:
			a.finishTask(finCtx, taskID, port.TaskSucceeded, "")
		case ctx.Err() != nil:
			// worker 超时或进程停止时会 cancel ctx，此时上游错误码通常是可重试的
			// 5xx，但"还会重试"这条分支不能生效——worker 已经放弃这次执行，
			// 再留着 running 状态，前端会一直转圈到有人手动清理。
			a.finishTask(finCtx, taskID, port.TaskFailed, "任务已中断（超时或服务停止）")
		case port.IsRetryable(err) && attempt < reviewAttempts:
			// 还会重试，先不落终态，否则重试成功的结果会被 409 挡在门外。
		default:
			a.finishTask(finCtx, taskID, port.TaskFailed, port.AsAppError(err).Message)
		}
		return err
	}
}

// finishTask 回写任务终态；409（已被取消或已终态）与 404 只记 Debug。
func (a *API) finishTask(ctx context.Context, taskID string, status port.TaskStatus, message string) {
	err := a.store.Task().Finish(ctx, taskID, status, message)
	if err == nil {
		return
	}
	if port.IsCode(err, port.CodeConflict) || port.IsCode(err, port.CodeNotFound) {
		a.log.Debug("任务状态未回写", "task_id", taskID, "status", status, "err", err.Error())
		return
	}
	a.log.Warn("任务状态回写失败", "task_id", taskID, "status", status, "err", err.Error())
}

// fillReviewFilenames 给列表补文件名。
//
// 2026-11-18 起 store 层已经 LEFT JOIN files 把文件名带进 port.Review，
// 所以这里退化成"兜底"：只补 Filename 还是空串的那些行。之所以不直接删掉，
// 是因为 Detail（GET /reviews/{id}）与部分假实现仍可能给不出文件名，
// 而"列表里少一列文件名"是肉眼可见的缺陷，宁可多一次主键点查。
//
// 一页最多 20 条、全是主键点查，代价可以忽略。
//
// 去重是必须的：同一个文件可能有多条审查记录（失败重试、取消后重发起），
// 不去重就会对同一个 ID 连查二十遍。
//
// 失败一律降级成空串：补不到名字不能把整个列表变成 500——用户还能靠 file_id
// 尾号区分，比什么都看不到强。
func (a *API) fillReviewFilenames(ctx context.Context, userID string, items []port.Review, dtos []reviewDTO) {
	if len(items) != len(dtos) {
		return
	}
	names := make(map[string]string, len(items))
	for _, it := range items {
		if it.Filename != "" {
			// store 已经带出来了，不用再查。
			names[it.FileID] = it.Filename
			continue
		}
		if _, done := names[it.FileID]; done {
			continue
		}
		// 任务书里写的是 Files()，但 port.Store 暴露的是单数 File()（与 FileStore 同名），
		// 这一层没有复数入口，按现有契约写。
		file, err := a.store.File().Get(ctx, userID, it.FileID)
		if err != nil {
			a.log.Warn("list reviews: 读取文件名失败", "file_id", it.FileID, "error", err)
			names[it.FileID] = ""
			continue
		}
		names[it.FileID] = file.Filename
	}
	for i := range dtos {
		dtos[i].Filename = names[items[i].FileID]
	}
}

// listReviews 处理 GET /api/v1/reviews。
func (a *API) listReviews(c *gin.Context) {
	ctx := c.Request.Context()
	if a.store == nil {
		a.notImplemented("审查历史")(c)
		return
	}
	limit, offset, ok := parsePageParams(c)
	if !ok {
		return
	}

	// file_id 是给"进审查页要能看见已有结果"用的：前端只拿得到文件，
	// 拿不到 review_id（那个存在浏览器里，换设备/清缓存就没了）。
	// 底层早就有 GetByFile，这里只是把它接到 HTTP 层，不是新能力。
	if fileID := strings.TrimSpace(c.Query("file_id")); fileID != "" {
		rv, err := a.store.Review().GetByFile(ctx, UserID(c), fileID)
		if err != nil {
			// 没审过不是错误：列表语义下"没有"就是空列表，前端据此显示「开始审查」。
			if port.IsCode(err, port.CodeNotFound) {
				OK(c, toReviewDTOs(nil))
				return
			}
			Fail(c, err)
			return
		}
		items := []port.Review{*rv}
		dtos := toReviewDTOs(items)
		a.fillReviewFilenames(ctx, UserID(c), items, dtos)
		OK(c, dtos)
		return
	}

	// before_id 是 keyset 游标：给了就按 (created_at, id) 继续，不给维持 offset。
	// 两个分支共存不是历史包袱——老客户端（和 curl 脚本）仍在传 offset，
	// 直接把 offset 删掉等于让它们静默拿到第一页。
	if beforeID := strings.TrimSpace(c.Query("before_id")); beforeID != "" {
		items, err := a.listReviewsBefore(ctx, UserID(c), beforeID, limit)
		if err != nil {
			Fail(c, err)
			return
		}
		dtos := toReviewDTOs(items)
		a.fillReviewFilenames(ctx, UserID(c), items, dtos)
		writeReviewList(c, dtos)
		return
	}

	items, err := a.store.Review().ListByUser(ctx, UserID(c), limit, offset)
	if err != nil {
		Fail(c, err)
		return
	}
	dtos := toReviewDTOs(items)
	a.fillReviewFilenames(ctx, UserID(c), items, dtos)
	writeReviewList(c, dtos)
}

// reviewCursorLister 是 reviews 游标翻页的最小接口。
//
// 用局部接口断言而不是往 port.ReviewStore 上加方法：port 是 A/B 两侧共用的契约，
// 加一个只有 HTTP 层用得到的方法，会逼着所有实现（含 api 单测里的假 store）
// 一起改，收益只有一处。
type reviewCursorLister interface {
	ListByUserBefore(ctx context.Context, userID string, beforeCreatedAt time.Time, beforeID string, limit int) ([]port.Review, error)
}

// listReviewsBefore 按游标取一页。
//
// 多一条 SELECT 是为了拿到游标那行的 created_at：客户端只回传 id（它手里就只有 id），
// 而比较需要 (created_at, id) 两列。用 Get 而不是新增存储方法，顺便就把"这条是不是
// 你的"一起校验了——游标里塞别人的 review_id 只会得到 40001。
func (a *API) listReviewsBefore(ctx context.Context, userID, beforeID string, limit int) ([]port.Review, error) {
	// 先验游标再验能力：游标本身是用户输入，属于 40001 的范畴；
	// 能力不足是服务端装配问题，属于 50001。反过来的话，一个不存在的 id
	// 会报成 50001，前端会当成"后端挂了"去重试。
	anchor, err := a.store.Review().Get(ctx, userID, beforeID)
	if err != nil {
		if port.IsCode(err, port.CodeNotFound) {
			// 不静默降级成第一页：游标失效时前端会把老内容当新内容再渲染一遍。
			return nil, port.New(port.CodeInvalidArgument, "before_id 不存在")
		}
		return nil, err
	}
	lister, ok := a.store.Review().(reviewCursorLister)
	if !ok {
		// 报 50001 比悄悄退回第一页安全——后者会让前端无限加载同一页。
		return nil, port.New(port.CodeInternal, "审查历史不支持游标翻页")
	}
	return lister.ListByUserBefore(ctx, userID, anchor.CreatedAt, anchor.ID, limit)
}

// reviewListEnvelope 在统一信封上多带一个游标。
//
// next_before_id 放在信封顶层而不是 data 里：data 是数组，老客户端的解包函数
// 只取 data（GET /reviews?file_id= 也走同一个解包），换成 {items,next_before_id}
// 会让那条调用静默变成空。加一个同级字段对它们是透明的。
type reviewListEnvelope struct {
	Envelope
	// NextBeforeID 是这一页最后一条的 id；空页为空串。
	NextBeforeID string `json:"next_before_id"`
}

// writeReviewList 写审查列表：数组照旧在 data，游标在同级。
func writeReviewList(c *gin.Context, dtos []reviewDTO) {
	next := ""
	if n := len(dtos); n > 0 {
		next = dtos[n-1].ID
	}
	c.JSON(http.StatusOK, reviewListEnvelope{
		Envelope: Envelope{
			Code:    int(port.CodeOK),
			Message: "ok",
			Data:    dtos,
			TraceID: TraceID(c),
		},
		NextBeforeID: next,
	})
}

// getReview 处理 GET /api/v1/reviews/{reviewId}。
func (a *API) getReview(c *gin.Context) {
	ctx := c.Request.Context()
	if a.store == nil {
		a.notImplemented("审查详情")(c)
		return
	}
	reviewID := strings.TrimSpace(c.Param("reviewId"))
	if reviewID == "" {
		FailCode(c, port.CodeInvalidArgument, "审查 ID 不能为空")
		return
	}
	rv, err := a.store.Review().Get(ctx, UserID(c), reviewID)
	if err != nil {
		if port.IsCode(err, port.CodeNotFound) {
			FailCode(c, port.CodeNotFound, "审查记录不存在")
			return
		}
		Fail(c, err)
		return
	}
	OK(c, toReviewDTO(rv))
}

// listFindings 处理 GET /api/v1/reviews/{reviewId}/findings。
//
// 先 Get 一次审查：findings 表没有 user_id 列，归属只能靠父记录验证。
// 少这一步就是"知道 review_id 就能看别人的风险清单"。
func (a *API) listFindings(c *gin.Context) {
	ctx := c.Request.Context()
	if a.store == nil {
		a.notImplemented("风险清单")(c)
		return
	}
	reviewID := strings.TrimSpace(c.Param("reviewId"))
	if reviewID == "" {
		FailCode(c, port.CodeInvalidArgument, "审查 ID 不能为空")
		return
	}
	if _, err := a.store.Review().Get(ctx, UserID(c), reviewID); err != nil {
		if port.IsCode(err, port.CodeNotFound) {
			FailCode(c, port.CodeNotFound, "审查记录不存在")
			return
		}
		Fail(c, err)
		return
	}

	severity := strings.TrimSpace(c.Query("severity"))
	if severity != "" {
		switch port.Severity(severity) {
		case port.SeverityHigh, port.SeverityMedium, port.SeverityLow:
		default:
			FailCode(c, port.CodeInvalidArgument, "severity 只能是 high、medium 或 low")
			return
		}
	}

	items, err := a.store.Review().ListFindings(ctx, reviewID)
	if err != nil {
		Fail(c, err)
		return
	}
	if severity != "" {
		filtered := make([]port.Finding, 0, len(items))
		for _, f := range items {
			if string(f.Severity) == severity {
				filtered = append(filtered, f)
			}
		}
		items = filtered
	}
	OK(c, toFindingDTOs(items))
}

// parsePageParams 解析 limit / offset；非法时直接写 40001 并返回 ok=false。
//
// 与 /statutes 的 top_k 保持一致的处理口径：非法参数一律 40001，
// 不做"悄悄退回默认值"——前端传错时应当立刻看到，而不是困惑于"为什么只返回 20 条"。
func parsePageParams(c *gin.Context) (limit, offset int, ok bool) {
	// limit 交给 parseLimitParam 解析：两套手写的解析迟早会在边界上分叉
	// （一处 <=0 报错、一处悄悄退回默认），而前端只会看到"有时 400、有时正常"。
	// 默认值与上限刻意保持原样（20 / 100），行为不变。
	limit, ok = parseLimitParam(c, 20, 100)
	if !ok {
		return 0, 0, false
	}
	offset = 0
	if raw := strings.TrimSpace(c.Query("offset")); raw != "" {
		v, err := strconv.Atoi(raw)
		if err != nil || v < 0 {
			FailCode(c, port.CodeInvalidArgument, "offset 必须是不小于 0 的整数")
			return 0, 0, false
		}
		offset = v
	}
	return limit, offset, true
}

// mustJSON 序列化任务载荷；失败只可能来自不可序列化的类型，这里给空对象兜底。
func mustJSON(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		return []byte("{}")
	}
	return b
}
