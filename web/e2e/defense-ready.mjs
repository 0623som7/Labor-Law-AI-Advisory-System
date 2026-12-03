// 答辩前 3 分钟自检：一条命令回答「现在能不能上台」。
//   node web/e2e/defense-ready.mjs                  # 查本机
//   API_BASE=https://laborlaw-ai.cn WEB_BASE=https://laborlaw-ai.cn \
//     PREFLIGHT_PHONE=13900009999 PREFLIGHT_PASSWORD=laborlaw123 \
//     node web/e2e/defense-ready.mjs --remote       # 查线上
//
// 与 preflight.mjs 的分工：preflight 查「环境在不在」（七项，只读 GET），
// 这个脚本查「演示动作还灵不灵」——多出「上传一份合同真审一遍」和「问两遍看首字」，
// 因为答辩当天真正会翻车的是这两件事，不是 /healthz。
//
// 全部只读，唯一的写操作是登录拿 token（以及审查产生的文件与 review 记录）。
// --remote 只放宽证书校验，不写 NODE_TLS_REJECT_UNAUTHORIZED=0——那会把进程内
// 所有 TLS 校验一起关掉，等于为了看一眼证书把整条链路变成不设防。

import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'
import tls from 'node:tls'
import { fileURLToPath } from 'node:url'

const REMOTE = process.argv.includes('--remote')

// 同 preflight.mjs:23 的约定：--remote 是「查线上」的意图声明，缺地址就别说自己在查线上。
if (REMOTE && (!process.env.API_BASE || !process.env.WEB_BASE)) {
  console.error('--remote 需要同时给出 API_BASE 与 WEB_BASE，例如：')
  console.error(
    '  API_BASE=https://laborlaw-ai.cn WEB_BASE=https://laborlaw-ai.cn node web/e2e/defense-ready.mjs --remote',
  )
  process.exit(2)
}

const API = (process.env.API_BASE || 'http://127.0.0.1:8080').replace(/\/+$/, '')
const WEB = (process.env.WEB_BASE || 'http://127.0.0.1:5173').replace(/\/+$/, '')

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '../..')
const PDF = path.join(repoRoot, '.dev', 'contract-demo.pdf')

// 演示合同埋了 7 个坑，跑出来就必须是 7 条：多一条是误报，少一条是漏报。
// 这个数字写死在 demo.mjs 的断言里，两边必须一致，改一处就得改两处。
const EXPECTED_FINDINGS = 7

// 第 6 项（两次首字对比）的抖动容差。单次采样差几十毫秒不是信号，
// 定成 300ms：真出现「缓存没生效、模型换了档」时差值远大于此。
const JITTER_MS = Number(process.env.DEFENSE_JITTER_MS || 300)

const insecureAgent = REMOTE ? new https.Agent({ rejectUnauthorized: false }) : undefined

// ── 最小 HTTP 客户端（与 preflight.mjs 同一套）────────────────────
function request(url, { method = 'GET', headers = {}, body, timeout = 30_000 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const mod = u.protocol === 'https:' ? https : http
    const req = mod.request(
      u,
      { method, headers, agent: u.protocol === 'https:' ? insecureAgent : undefined, timeout },
      resolve,
    )
    req.on('timeout', () => req.destroy(Object.assign(new Error(`请求超时（${timeout / 1000} 秒）`), { code: 'ETIMEDOUT' })))
    req.on('error', reject)
    if (body !== undefined) req.write(body)
    req.end()
  })
}

async function readText(res) {
  let text = ''
  await new Promise((resolve, reject) => {
    res.setEncoding('utf8')
    res.on('data', (c) => (text += c))
    res.on('end', resolve)
    res.on('error', reject)
  })
  return text
}

async function apiJson(pathname, { method = 'GET', token, body } = {}) {
  const headers = {}
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await request(`${API}/api/v1${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await readText(res)
  let json
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error(`返回的不是 JSON（HTTP ${res.statusCode}）：${text.slice(0, 120)}`)
  }
  return { status: res.statusCode, json }
}

// 上传要带 multipart：走 fetch 就没法给自签证书挂 per-request 的 agent，
// 所以手拼一遍边界，比引第三方 FormData 更短也更可控。
async function uploadFile(token, filePath) {
  const boundary = '----defenseReady' + Date.now().toString(16)
  const name = path.basename(filePath)
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\n` +
      `Content-Type: application/pdf\r\n\r\n`,
    'utf8',
  )
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8')
  const body = Buffer.concat([head, fs.readFileSync(filePath), tail])
  const res = await request(`${API}/api/v1/files`, {
    method: 'POST',
    headers: {
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
      'Content-Length': body.length,
      Authorization: `Bearer ${token}`,
    },
    body,
    timeout: 60_000,
  })
  const text = await readText(res)
  let json
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error(`上传返回的不是 JSON（HTTP ${res.statusCode}）：${text.slice(0, 120)}`)
  }
  if (res.statusCode !== 200 || json.code !== 0) throw new Error(json.message || `HTTP ${res.statusCode}`)
  return json.data
}

// 「同一句问两遍」只关心首字时刻，所以一拿到第一个 delta 就记时间，
// 后面照常读完，否则连接被提前掐断会让服务端记一条中断日志。
async function sseChat(token, input) {
  const res = await request(`${API}/api/v1/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ input }),
    timeout: 30_000,
  })
  if (res.statusCode === 401) {
    await readText(res)
    throw new Error('模型侧返回 40101（登录状态失效）')
  }
  if (res.statusCode !== 200) {
    const text = await readText(res)
    throw new Error(`HTTP ${res.statusCode}：${text.slice(0, 120)}`)
  }

  const started = Date.now()
  let buf = ''
  let firstDeltaMs = null
  let chars = 0
  let done = false

  for await (const chunk of res) {
    buf += chunk.toString('utf8').replace(/\r\n?/g, '\n')
    let idx
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const frame = buf.slice(0, idx)
      buf = buf.slice(idx + 2)
      const event = /^event: (.+)$/m.exec(frame)?.[1]
      if (event === 'error') throw new Error('模型侧返回了 error 帧')
      if (event === 'delta') {
        if (firstDeltaMs === null) firstDeltaMs = Date.now() - started
        chars++
      }
      if (event === 'done') done = true
    }
    if (done) break
  }
  res.destroy()
  return { firstDeltaMs, chars, done }
}

// ── 登录（先登录后注册，理由同 preflight.mjs:168）──
const PHONE = process.env.PREFLIGHT_PHONE || '13900009999'
const PASSWORD = process.env.PREFLIGHT_PASSWORD || 'laborlaw123'

async function demoToken() {
  const login = await apiJson('/auth/login', { method: 'POST', body: { phone: PHONE, password: PASSWORD } })
  if (login.status === 200 && login.json.code === 0) return login.json.data.access_token
  const reg = await apiJson('/auth/register', {
    method: 'POST',
    body: { phone: PHONE, password: PASSWORD, nickname: '答辩自检' },
  })
  if (reg.status === 200 && reg.json.code === 0) return reg.json.data.access_token
  throw new Error(reg.json?.message || `注册与登录都失败（HTTP ${reg.status}）`)
}

// ── 失败原因转人话（与 preflight.mjs 同一张表）──
const BY_CODE = {
  ECONNREFUSED: '连接被拒绝，服务没起来',
  ECONNRESET: '连接被重置',
  ENOTFOUND: '域名解析失败（DNS 还没生效或域名打错）',
  EHOSTUNREACH: '主机不可达',
  ETIMEDOUT: '请求超时，网络或服务卡住',
  DEPTH_ZERO_SELF_SIGNED_CERT: '证书是自签的，检查时要加 --remote',
  SELF_SIGNED_CERT_IN_CHAIN: '证书链里有自签证书，检查时要加 --remote',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: '证书无法校验，检查时要加 --remote',
  CERT_HAS_EXPIRED: '证书已过期',
}

// ── 九项检查 ────────────────────────────────────────────────────
const checks = [
  {
    name: '后端活着',
    async run() {
      const res = await request(`${API}/healthz`)
      const text = await readText(res)
      if (res.statusCode !== 200) throw new Error(`/healthz HTTP ${res.statusCode}`)
      let json
      try {
        json = JSON.parse(text)
      } catch {
        throw new Error('/healthz 不是 JSON')
      }
      if (json.status !== 'ok') throw new Error(`/healthz status=${json.status || '(空)'}`)
      return `/healthz 200 · ${API}`
    },
  },
  {
    name: '依赖连上',
    async run() {
      const res = await request(`${API}/readyz`)
      const text = await readText(res)
      if (res.statusCode !== 200) throw new Error(`/readyz HTTP ${res.statusCode}：${text.slice(0, 120)}`)
      let json
      try {
        json = JSON.parse(text)
      } catch {
        throw new Error('/readyz 不是 JSON')
      }
      const mysql = json.checks?.mysql
      const redis = json.checks?.redis
      if (mysql !== 'up') throw new Error(`mysql=${mysql || '(未上报)'} redis=${redis || '(未上报)'}`)
      if (redis !== 'up') throw new Error(`redis=${redis || '(未上报)'}（限流靠它，挂了表现成登录失败）`)
      return 'mysql up · redis up'
    },
  },
  {
    name: '前端 dist 在',
    async run() {
      const res = await request(`${WEB}/`)
      const type = String(res.headers['content-type'] || '')
      const text = await readText(res)
      if (res.statusCode !== 200) throw new Error(`首页 HTTP ${res.statusCode}`)
      if (!type.includes('text/html')) throw new Error(`content-type=${type || '(空)'}`)
      const script = /src="(\/assets\/index-[^"]+\.js)"/.exec(text)?.[1]
      if (!script) throw new Error('HTML 里找不到 /assets/index-*.js，可能是 dev 页或没打包')
      return `${script} · ${WEB}`
    },
  },
  {
    name: '法条库有货',
    async run() {
      const token = await demoToken()
      const res = await apiJson('/statutes?q=' + encodeURIComponent('经济补偿') + '&top_k=1', { token })
      if (res.status !== 200 || res.json.code !== 0) throw new Error(res.json?.message || `HTTP ${res.status}`)
      const list = res.json.data || []
      if (list.length === 0) throw new Error('检索返回 0 条（法条表空或 SQL 崩）')
      const hit = list[0].statute || list[0]
      if (!hit?.law || !hit?.article) throw new Error(`返回 ${list.length} 条但缺少 law/article`)
      return `${hit.id} · ${hit.law}${hit.article}`
    },
  },
  {
    name: '演示账号能登录',
    async run() {
      const token = await demoToken()
      if (!token) throw new Error('没拿到 access_token')
      return `${PHONE} · token ${token.slice(0, 12)}…`
    },
  },
  {
    name: '同一句问两遍首字不劣化',
    async run() {
      const token = await demoToken()
      const question = '公司不给我交社保怎么办'
      const first = await sseChat(token, question)
      if (!first.done) throw new Error('第一遍没等到 done 帧')
      if (first.firstDeltaMs === null) throw new Error('第一遍一个 delta 都没收到')
      if (first.firstDeltaMs > 30_000) throw new Error(`第一遍首字 ${first.firstDeltaMs}ms，超过 30 秒`)
      const second = await sseChat(token, question)
      if (!second.done) throw new Error('第二遍没等到 done 帧')
      if (second.firstDeltaMs === null) throw new Error('第二遍一个 delta 都没收到')
      if (second.firstDeltaMs > 30_000) throw new Error(`第二遍首字 ${second.firstDeltaMs}ms，超过 30 秒`)
      if (second.firstDeltaMs > first.firstDeltaMs) {
        // 首字是单次采样，两次相差几十毫秒纯属网络与调度抖动（实测 551ms → 608ms、Δ57ms
        // 就是这种情况）。容差内只把差值打出来，不做判定；超过容差才是「缓存或模型不通」。
        const delta = second.firstDeltaMs - first.firstDeltaMs
        if (delta > JITTER_MS) {
          throw new Error(`第二遍首字 ${second.firstDeltaMs}ms 慢于第一遍 ${first.firstDeltaMs}ms（Δ+${delta}ms，超过 ${JITTER_MS}ms 容差）`)
        }
        return `首字 ${first.firstDeltaMs}ms → ${second.firstDeltaMs}ms（Δ+${delta}ms，在 ${JITTER_MS}ms 抖动容差内）`
      }
      return `首字 ${first.firstDeltaMs}ms → ${second.firstDeltaMs}ms · 都是 ${first.chars}/${second.chars} 帧`
    },
  },
  {
    name: '上传合同真审一遍',
    async run() {
      if (!fs.existsSync(PDF)) throw new Error(`${PDF} 不存在`)
      const token = await demoToken()
      const file = await uploadFile(token, PDF)
      const accepted = await apiJson('/contracts/review', {
        method: 'POST',
        token,
        body: { file_id: file.id, rule_scope: [], async: true },
      })
      if (accepted.status !== 200 || accepted.json.code !== 0) {
        throw new Error(accepted.json?.message || `建审查 HTTP ${accepted.status}`)
      }
      const reviewId = accepted.json.data.review_id ?? accepted.json.data.id
      const taskId = accepted.json.data.task_id
      if (taskId) {
        const deadline = Date.now() + 180_000
        for (;;) {
          const t = await apiJson(`/tasks/${taskId}`, { token })
          const st = t.json?.data?.status
          if (st === 'succeeded') break
          if (st === 'failed') throw new Error(`审查任务失败：${t.json.data.error || '(无原因)'}`)
          if (Date.now() > deadline) throw new Error('轮询任务超时（180 秒）')
          await new Promise((r) => setTimeout(r, 1500))
        }
      }
      const found = await apiJson(`/reviews/${reviewId}/findings`, { token })
      const list = found.json?.data || []
      if (list.length !== EXPECTED_FINDINGS) {
        throw new Error(`期望 findings=${EXPECTED_FINDINGS}，实际 findings=${list.length}（${list.map((f) => f.rule_id).join(', ')}）`)
      }
      return `review ${String(reviewId).slice(0, 8)} · findings=${list.length}`
    },
  },
  {
    name: '证书还有 30 天以上',
    async run() {
      const u = new URL(API)
      if (u.protocol !== 'https:') return 'http 走本机，不检证书'
      const cert = await new Promise((resolve, reject) => {
        const socket = tls.connect(
          { host: u.hostname, port: Number(u.port || 443), servername: u.hostname, rejectUnauthorized: false },
          () => {
            const c = socket.getPeerCertificate()
            socket.end()
            c?.valid_to ? resolve(c) : reject(new Error('没拿到对端证书'))
          },
        )
        socket.on('error', reject)
        socket.setTimeout(10_000, () => socket.destroy(new Error('TLS 握手超时')))
      })
      const days = Math.floor((new Date(cert.valid_to).getTime() - Date.now()) / 86_400_000)
      if (days <= 30) throw new Error(`证书 ${cert.valid_to}，只剩 ${days} 天`)
      return `${cert.valid_to} · 剩 ${days} 天`
    },
  },
  {
    name: '演示账号的 review 数（只看不判）',
    async run() {
      const token = await demoToken()
      // 列表没有 total 字段（writeReviewList 只回 data + next_before_id），
      // 所以按 20 一页往上翻，翻到没有游标为止；页数封顶防失控。
      let offset = 0
      let seen = 0
      let firstId = ''
      for (let page = 0; page < 10; page++) {
        const res = await apiJson(`/reviews?limit=20&offset=${offset}`, { token })
        if (res.status !== 200 || res.json.code !== 0) throw new Error(res.json?.message || `HTTP ${res.status}`)
        const items = res.json.data || []
        if (items.length === 0) break
        if (!firstId) firstId = String(items[0].id || '')
        seen += items.length
        offset += items.length
        if (!res.json.next_before_id) break
      }
      return { note: `${seen} 条${firstId ? ' · 最新 ' + firstId.slice(0, 8) : ''}`, warn: seen > 0, count: seen, firstId }
    },
  },
]

// ── 跑 ──────────────────────────────────────────────────────────
const results = []
const t0 = Date.now()

console.log(`自检目标：API ${API} · WEB ${WEB}${REMOTE ? ' · 已放宽证书校验（--remote）' : ''}`)
console.log('')

for (let i = 0; i < checks.length; i++) {
  const check = checks[i]
  const started = Date.now()
  try {
    const out = await check.run()
    const note = typeof out === 'string' ? out : out.note
    const warn = typeof out === 'object' && !!out.warn
    const took = ((Date.now() - started) / 1000).toFixed(1)
    console.log(`${warn ? '⚠' : '✓'} ${i + 1}/9 ${check.name}：${note}（${took}s）`)
    results.push({ ok: true, warn, name: check.name, reason: note, index: i + 1 })
  } catch (err) {
    const took = ((Date.now() - started) / 1000).toFixed(1)
    const reason = err?.code && BY_CODE[err.code] ? BY_CODE[err.code] : (err?.message || String(err)).split('\n')[0]
    console.log(`✗ ${i + 1}/9 ${check.name}：${reason}（${took}s）`)
    results.push({ ok: false, warn: false, name: check.name, reason, index: i + 1 })
  }
}

const failed = results.filter((r) => !r.ok)
const warned = results.filter((r) => r.warn)
const passed = results.filter((r) => r.ok).length
const total = ((Date.now() - t0) / 1000).toFixed(1)
console.log('')

if (failed.length === 0) {
  // ⚠ 不算失败：演示账号里已有 review 是「能不能重录」的信息，不是「能不能上台」的判据。
  console.log(`DEFENSE READY（${passed} 项通过，${warned.length} 项提示，用时 ${total}s）EXIT=0`)
  for (const w of warned) console.log(`  ⚠ ${w.name}：${w.reason}`)
  process.exit(0)
}
console.log(`DEFENSE NOT READY（${passed} 项通过，${failed.length} 项失败，用时 ${total}s）EXIT=1`)
for (const f of failed) console.log(`  ✗ ${f.index} ${f.name}：${f.reason}`)
process.exit(1)
