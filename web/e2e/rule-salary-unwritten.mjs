// R-SALARY-UNWRITTEN 的回归脚本：一条命令验「合同没写工资金额」会被报出来。
//
//   node web/e2e/rule-salary-unwritten.mjs
//
// 前置：api 在 8080（本机 docker 起的 mysql/redis 足够）、无浏览器依赖，只走 REST。
// 为什么不并进 demo.mjs：演示合同的第五条写了 5000/8000 元，这条规则**不该**命中，
// demo.mjs 的 `=== 7` 断言是在钉「不该命中」；而这个脚本钉的是「该命中时命中」，
// 两个方向分开跑，任何一边红了都能立刻分清是误报还是漏报。

import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const API = process.env.API_BASE || 'http://127.0.0.1:8080'

// 路径从脚本自身位置推，不依赖 cwd。
const here = path.dirname(fileURLToPath(import.meta.url))
const PDF = path.resolve(process.env.PDF_PATH || path.join(here, 'fixtures', 'contracts', 'blank-salary.pdf'))
const POLL_DEADLINE_MS = 180_000

function must(ok, message) {
  if (!ok) throw new Error(message)
}

function step(name, detail) {
  console.log(`${name}：${detail}`)
}

async function rest(pathname, { method = 'GET', token, body, form } = {}) {
  const headers = {}
  if (token) headers.Authorization = `Bearer ${token}`
  let payload
  if (form) payload = form
  else if (body) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  const res = await fetch(`${API}/api/v1${pathname}`, { method, headers, body: payload })
  const text = await res.text()
  let data
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error(`${pathname} 返回的不是 JSON（HTTP ${res.status}）：${text.slice(0, 200)}`)
  }
  if (!res.ok || data.code !== 0) {
    throw new Error(`${pathname} 失败：HTTP ${res.status} code=${data.code} ${data.message}`)
  }
  return data.data
}

must(fs.existsSync(PDF), `找不到样本合同：${PDF}`)
step('0 样本', `${path.relative(process.cwd(), PDF)} ${fs.statSync(PDF).size} 字节`)

const phone = '137' + String(Date.now()).slice(-8)
const auth = await rest('/auth/register', {
  method: 'POST',
  body: { phone, password: 'Passw0rd!2026', nickname: 'salary-unwritten' },
})
const token = auth.access_token
must(!!token, '注册没拿到 access_token')
step('1 注册', phone)

const form = new FormData()
form.append('file', new Blob([fs.readFileSync(PDF)], { type: 'application/pdf' }), path.basename(PDF))
const file = await rest('/files', { method: 'POST', token, form })
must(file.page_count >= 1, `解析页数为 ${file.page_count}`)
step('2 上传', `${file.id} 页数=${file.page_count}`)

const accepted = await rest('/contracts/review', {
  method: 'POST',
  token,
  body: { file_id: file.id, rule_scope: [], async: true },
})
const reviewId = accepted.review_id ?? accepted.id
if (accepted.task_id) {
  const deadline = Date.now() + POLL_DEADLINE_MS
  for (;;) {
    const task = await rest(`/tasks/${accepted.task_id}`, { token })
    if (task.status === 'succeeded') break
    if (task.status === 'failed') throw new Error(`审查任务失败：${task.error || task.message || '未知原因'}`)
    if (Date.now() > deadline) throw new Error('轮询任务超时')
    await sleep(1500)
  }
}
step('3 审查', reviewId)

const review = await rest(`/reviews/${reviewId}`, { token })
must(review.status === 'succeeded', `审查状态是 ${review.status}`)
const findings = await rest(`/reviews/${reviewId}/findings`, { token })
const ids = findings.map((f) => f.rule_id)
step('4 findings', `${findings.length} 条：${ids.join(', ')}`)

const salary = findings.filter((f) => f.rule_id === 'R-SALARY-UNWRITTEN')
must(salary.length === 1, `R-SALARY-UNWRITTEN 应命中 1 条，实际 ${salary.length}`)
const hit = salary[0]

const section = hit.clause_ref?.section ?? ''
must(section.includes('第三条'), `定位应落在第三条，实际「${section || '(空)'}」`)
must(hit.severity === 'high', `严重度应为 high，实际 ${hit.severity}`)
must(String(hit.evidence).startsWith('合同约定：'), `evidence 应以「合同约定：」开头：${hit.evidence}`)
must(String(hit.evidence).includes('____'), `evidence 应引用留空的原文：${hit.evidence}`)
must(!String(hit.evidence).includes('合同未见'), `evidence 不许写「合同未见」：${hit.evidence}`)
must(String(hit.suggestion?.revised ?? '').includes('____'), '修改建议应留出金额空位')
step('5 出卡', `${hit.severity} ${section} 建议=${String(hit.suggestion?.revised ?? '').slice(0, 24)}…`)

// 反向条件：押金与违约金里都有金额，不能因此认定「工资已写明」，两条规则该报还得报。
must(ids.includes('R-DEPOSIT'), '押金 500 元那条没报')
must(ids.includes('R-PENALTY-UNLAWFUL'), '擅自离职违约金那条没报')
step('6 反向条件', '押金与违约金里的金额没有掩盖「工资未写明」')

console.log(`RULE OK review=${reviewId} findings=${findings.length}`)
