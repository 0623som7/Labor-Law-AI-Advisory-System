# 任务 C：附了合同却没读到正文时，让模型说对话（只改提示词层）

> 交付对象：开发窗口（可直接整段粘贴）
> 状态：已按两轮核对修正，行号均为 `main` 实测（2026-12-04）

## 0. 问题

线上实测：用户在对话页附一份 PDF 合同、问「帮我看看这份合同有没有风险」，模型回「我无法看到、读取或分析你手上的合同文本，系统不支持文件上传」。

模型没说错，是系统没给它东西。四处已核实的事实：

1. `internal/prompt/consult.go:94-97` — `ContractContext` 第一句就是 `if doc == nil { return "" }`，返回空串，一个字的交代都没有。
2. `internal/agent/consult.go:26-27` — 组装点：
   ```go
   systemContent := prompt.ConsultWithStatutes(hits) +
       prompt.ContractContext(req.Parsed, req.Review, req.Findings)
   ```
   合同读不到时等于只拼了法条。
3. `consultSystem`（`internal/prompt/consult.go`）里没有任何一句描述「附件」这件事，模型只能自由发挥。
4. `internal/api/chat.go:318-320` — `contractContext()` 末尾是
   ```go
   if len(pages) == 0 && review == nil {
       return nil, nil, nil
   }
   ```
   只要 `review != nil` 就放行；而 `pages` 读失败时 `contractDoc` 仍是 `&ParsedDoc{Pages: nil}`。于是 `ContractContext` 会输出「合同上下文」标题 + 审查结论、没有正文。**「没读到正文」与「没有审查结果」不是同一件事**，文案必须区分。

线上版本另有一条：生产冻结在 `6d76a65`（11-28），不含 `4a5e591`（11-29 的合同上下文注入），所以这条改动**上线后**才对用户可见，答辩现场不要指望它生效。

## 1. 铁律

- 只改四个文件：`internal/prompt/consult.go`、`internal/prompt/consult_test.go`、`internal/agent/consult.go`、`internal/agent/runner_test.go`。
- 不改 `internal/port`、不改任何 HTTP 契约、不改前端、不改 `internal/rules`、不改 `consultSystem` 里已有的任何一句。
- 不新增依赖；不调整评测集、不重跑评测基线。
- 合同正常读到时的注入内容与行为逐字不变。

## 2. 改法

### 2.1 `internal/prompt/consult.go` — 新增常量（放在 `noStatuteNotice` 之后）

`strings` 已在第 10 行 import，不需要加。

```go
// noContractNotice 是"用户附了合同、但系统这次没读到正文"时追加的说明。
//
// 为什么必须显式说：附件卡片照常显示，用户会自然认为模型已经看过合同；
// 而 ContractContext 读不到时返回空串，模型只能自己猜，实测会答"系统不支持文件上传"——
// 这句话是假的（系统支持），但没有任何一条指令告诉它该怎么诚实地说。
// 第二句必须留着：审查结论可能在库里（contractContext 只看 review 是否非 nil 就放行），
// 让模型改口说"没有审查结果"同样是不实陈述。
const noContractNotice = "\n\n# 附件状态\n用户附了一份合同文件，但系统这次没有读到它的正文（可能还在解析，或这份 PDF 是扫描件、抽不出文字）。请明确告诉用户你没有读到合同正文，不要臆测、不要编造合同内容；如果上面的「合同上下文」区块里已经给出了审查结论，以审查结论为准并向用户说明；如果没有，建议用户点击这条消息上的文件卡片，进入「合同审查」页查看自动审查结果。\n"
```

### 2.2 同一文件 — 新增 `ContractNotice`（放在 `ContractContext` 之后）

```go
// ContractNotice 在"附了文件但没读到正文"时返回明确口径，其余情况返回空串。
//
// 判据不能只看 doc == nil：解析成功但一个文字块都没有的 PDF（纯图片扫描件）
// 同样让模型无从下手，所以正文为空也算"没读到"。
func ContractNotice(fileID string, doc *port.ParsedDoc) string {
	if strings.TrimSpace(fileID) == "" {
		return ""
	}
	if doc != nil && strings.TrimSpace(contractText(doc)) != "" {
		return ""
	}
	return noContractNotice
}
```

### 2.3 同一文件 — 给 `ContractContext` 去掉空标题区块

函数开头改成（`text` 提前算一次，避免重复遍历）：

```go
func ContractContext(doc *port.ParsedDoc, review *port.Review, findings []port.Finding) string {
	if doc == nil {
		return ""
	}
	text := contractText(doc)
	// 正文抽不出来、也没有审查结论时，这个区块只剩一个标题，
	// 不如整块不输出，交给 ContractNotice 说明"没读到正文"。
	// 有审查结论时仍然输出（结论本身有价值，只是没有正文）。
	if strings.TrimSpace(text) == "" && review == nil && len(findings) == 0 {
		return ""
	}
```

末尾原来那段

```go
	if text := contractText(doc); text != "" {
```

改成直接用前面的变量：

```go
	if strings.TrimSpace(text) != "" {
```

其余一行不动。

### 2.4 `internal/agent/consult.go:26-27`

```go
	systemContent := prompt.ConsultWithStatutes(hits) +
		prompt.ContractContext(req.Parsed, req.Review, req.Findings) +
		prompt.ContractNotice(req.FileID, req.Parsed)
```

`req.FileID` 已由 `internal/api/chat.go:258` 的 `strings.TrimSpace(req.FileID)` 传入（257 `Input:` / **258 `FileID:`** / 259 `Parsed:`；`grep -n` 与 `git show HEAD:internal/api/chat.go` 双向核对一致），不动 port。第 24-25 行「system 内容只算一次」的注释仍然成立（三个拼接都是纯函数）。

### 2.5 `internal/prompt/consult_test.go` — 末尾新增四条

1. `TestContractNoticeWhenAttachmentUnread`：`fileID="01ABC"`、`doc=nil` → 返回值非空，且必须包含「没有读到」「合同审查」「不要臆测」；同时断言**不含**「不支持上传」（那是错误说法）。
2. `TestContractNoticeSilentWithoutAttachment`：`fileID=""`、`doc=nil` → 返回 `""`。
3. `TestContractNoticeSilentWhenTextPresent`：`doc` 有一页一个 `TextBlock{Text: "试用期三个月"}` → 返回 `""`。
4. `TestContractNoticeWhenDocHasNoText`：`doc` 非 nil、`Pages` 为空 → 返回值非空。

最小 doc 构造（字段已核实，别自己编）：

```go
doc := &port.ParsedDoc{
	FileID:    "01ABC",
	PageCount: 1,
	Pages: []port.ParsedPage{{
		Index:  0,
		Width:  595,
		Height: 842,
		Blocks: []port.TextBlock{{ID: "b1", Page: 0, Text: "试用期三个月"}},
	}},
}
```

### 2.6 `internal/agent/runner_test.go` — 防回归

**注意：`internal/agent/consult_test.go` 不存在**，编排用例都在 `runner_test.go`。把新用例放在 `TestConsultInjectsContractContext`（**第 617 行**起，618 行是它的第一句 `client := &recordingClient{…}`）之后，照它的写法（`recordingClient` + `client.got.Messages[0].Content`）：

- `req := port.Request{Scene: SceneConsult, Input: "看看这份合同", FileID: "01ABC", Parsed: nil, Review: nil, Findings: nil}` → 断言 system 里同时出现「参考资料」与「附件状态」两个区块；
- 再跑一次 `FileID: ""` → 断言不含「附件状态」。

这条能把「改回空串」钉死。

## 3. 闸门（全绿才提交，任何一条红就停下报原文）

```bash
gofmt -l ./internal/prompt ./internal/agent
go vet ./...
go test ./internal/prompt/ ./internal/agent/ -count=1
go test ./... -count=1
```

## 4. 提交

```
feat(chat): 附了合同却没读到正文时给出明确口径

ContractContext 读不到正文时返回空串，系统提示词也没有任何附件说明，模型被问
「看看这份合同」时只能自由发挥，实测答出「系统不支持文件上传」。新增 ContractNotice，
在 fileID 非空且正文为空时注入一段口径；同时让 ContractContext 在没有正文也没有
审查结论时不再输出空标题区块。

附四条单测与一条编排回归。不改 port、不改 HTTP 契约、不动 consultSystem 已有约束；
合同正常读到时的注入内容与行为完全不变。
```

## 5. 验收口径

- `go test ./...` 19 个包全绿，Test 函数 **603 → 607**（只增不减）。
- 合同有正文时 `ContractContext` 输出与改动前逐字相同：`git stash` 前后各跑一次 `go test ./internal/prompt/ -run TestContractContext -count=1` 对比。
- 这条改动只有上线后才对用户可见：生产冻结在 `6d76a65`（11-28），不含 `4a5e591`。**答辩现场不要指望它生效，也不要用它演示。**

## 6. 报告格式

1. 四个文件的 `git diff --stat`
2. 闸门四条原始输出（`gofmt` 空、`vet` 无输出、两个 test 的 ok 行）
3. Test 函数总数：改前 603、改后 ?
4. `git stash` 对比 `TestContractContext` 是否逐字一致（贴两次输出）
5. 异常：无则写「无」
