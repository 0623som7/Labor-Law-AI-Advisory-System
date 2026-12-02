# -*- coding: utf-8 -*-
"""答辩双人版 · v5：按《项目总结》第 4–7 节重建队友部分，21 页；规则数按 22 条口径。

结构：
  P1–P5   整体项目（总结 §1–§3）
  P6–P10  梁凯琳：数据层 / 检索实现 / 审查解析 / 可靠性 / 事故 / 闸门
  P11–P17 舒雨婷：编排与可核查 prompt / 口头归一与评测 / 规则引擎 / 抽取 / 失败路径 / 待上线
  P18–P21 开发模式、协作边界、局限、演示
px 画布 960×540 → 英寸换算 13.333/960。
"""
import sys
import pathlib

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from pptx.util import Inches, Pt                      # noqa: E402
from pptx.dml.color import RGBColor                    # noqa: E402
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR        # noqa: E402
from pptx.enum.shapes import MSO_SHAPE, MSO_CONNECTOR  # noqa: E402
from build_ppt import blank                            # noqa: E402

PX = 13.333 / 960.0
TOTAL = 21

INK = RGBColor(0x11, 0x18, 0x27)
TEAL = RGBColor(0x00, 0x96, 0x82)
TEAL_DEEP = RGBColor(0x00, 0x6B, 0x5C)
MUTED = RGBColor(0x6B, 0x72, 0x80)
RED = RGBColor(0xB5, 0x1E, 0x00)
RULE = RGBColor(0xD9, 0xD9, 0xD9)
PANEL = RGBColor(0xF6, 0xF8, 0xF7)
PANEL_TEAL = RGBColor(0xEE, 0xF7, 0xF5)
PANEL_RED = RGBColor(0xFD, 0xF2, 0xF0)
FONT = "微软雅黑"


def X(px):
    return Inches(px * PX)


def tx(s, x, y, w, h, body, size=16, color=INK, bold=False, align=PP_ALIGN.LEFT,
       anchor=MSO_ANCHOR.TOP, spacing=1.25):
    box = s.shapes.add_textbox(X(x), X(y), X(w), X(h))
    tf = box.text_frame
    tf.word_wrap = True
    tf.vertical_anchor = anchor
    tf.margin_left = 0
    tf.margin_right = 0
    tf.margin_top = 0
    tf.margin_bottom = 0
    for i, line in enumerate(body.split("\n")):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = align
        p.line_spacing = spacing
        r = p.add_run()
        r.text = line
        r.font.size = Pt(size)
        r.font.bold = bold
        r.font.name = FONT
        r.font.color.rgb = color
    return box


def box(s, x, y, w, h, fill=PANEL, line=None):
    sh = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, X(x), X(y), X(w), X(h))
    if fill is None:
        sh.fill.background()
    else:
        sh.fill.solid()
        sh.fill.fore_color.rgb = fill
    if line is None:
        sh.line.fill.background()
    else:
        sh.line.color.rgb = line
        sh.line.width = Pt(0.75)
    sh.shadow.inherit = False
    return sh


def bar(s, x, y, w, h=3, color=TEAL):
    return box(s, x, y, w, h, fill=color)


def hline(s, y, x=38, w=884, color=RULE, width=0.75):
    ln = s.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, X(x), X(y), X(x + w), X(y))
    ln.line.color.rgb = color
    ln.line.width = Pt(width)
    return ln


def vline(s, x, y, h, color=RULE, width=0.75):
    ln = s.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, X(x), X(y), X(x), X(y + h))
    ln.line.color.rgb = color
    ln.line.width = Pt(width)
    return ln


def head(s, title, kicker=None, page=None, section=None):
    bar(s, 38, 38, 18, 3)
    tx(s, 38, 46, 884, 42, title, size=26, bold=True, color=INK)
    if kicker:
        tx(s, 38, 94, 800, 24, kicker, size=12.5, color=MUTED)
        hline(s, 126)
    else:
        hline(s, 106)
    if page:
        hline(s, 486)
        tx(s, 38, 492, 620, 20, section or "", size=10.5, color=MUTED)
        tx(s, 830, 492, 92, 20, "%d / %d" % (page, TOTAL), size=10.5, color=MUTED,
           align=PP_ALIGN.RIGHT)


def numbered(s, rows, x=38, w=884, top=150, step=52, size=15.5):
    for i, (mark, body) in enumerate(rows):
        y = top + i * step
        bar(s, x, y + 9, 7, 7, TEAL)
        if mark and mark != "·":
            tx(s, x + 16, y, 32, 26, mark, size=size, bold=True, color=TEAL)
            tx(s, x + 48, y - 1, w - 48, step - 4, body, size=size)
        else:
            tx(s, x + 16, y - 1, w - 16, step - 4, body, size=size)


def kpi(s, x, y, w, value, label, note):
    tx(s, x, y, w, 50, value, size=36, bold=True, color=INK)
    bar(s, x, y + 52, 28, 2)
    tx(s, x, y + 60, w, 22, label, size=14, bold=True, color=INK)
    tx(s, x, y + 86, w, 76, note, size=11, color=MUTED, spacing=1.4)


def band(s, x, y, w, h, text, size=14.5, color=INK, fill=PANEL_TEAL):
    box(s, x, y, w, h, fill=fill)
    bar(s, x, y, 3, h, TEAL)
    tx(s, x + 18, y + 12, w - 34, h - 20, text, size=size, color=color, spacing=1.4)


def shot(s, path, x, y, w, h, cap=None):
    s.shapes.add_picture(path, X(x), X(y), X(w), X(h))
    box(s, x, y, w, h, fill=None, line=RULE)
    if cap:
        bar(s, x, y + h + 12, 6, 6, TEAL)
        tx(s, x + 12, y + h + 8, w - 12, 20, cap, size=10.5, color=MUTED)


def cover_stat(s, x, value, label):
    tx(s, x, 404, 260, 40, value, size=26, bold=True, color=INK)
    tx(s, x, 444, 260, 20, label, size=11.5, color=MUTED)


def table(s, rows, x, y, w, cols, row_h=34, size=12, hl=None):
    tbl = s.shapes.add_table(len(rows), len(rows[0]), X(x), X(y), X(w),
                             X(row_h * len(rows))).table
    for i, wpx in enumerate(cols):
        tbl.columns[i].width = X(wpx)
    for ri, row in enumerate(rows):
        for ci, val in enumerate(row):
            cell = tbl.cell(ri, ci)
            cell.text = val
            cell.margin_left = 0
            cell.margin_top = 0
            cell.margin_bottom = 0
            cell.fill.solid()
            cell.fill.fore_color.rgb = PANEL_TEAL if (hl and ri in hl) else RGBColor(0xFF, 0xFF, 0xFF)
            cell.vertical_anchor = MSO_ANCHOR.MIDDLE
            cell.margin_left = Inches(0.10)
            cell.margin_right = Inches(0.06)
            p = cell.text_frame.paragraphs[0]
            p.alignment = PP_ALIGN.CENTER if ci == 1 else PP_ALIGN.LEFT
            strong = ri == 0 or bool(hl and ri in hl)
            # 直接改 run：段落级字体不会覆盖表格默认样式
            for r in p.runs:
                r.font.size = Pt(size)
                r.font.name = FONT
                r.font.bold = strong
                r.font.color.rgb = TEAL_DEEP if (hl and ri in hl) else INK
    return tbl


def build():
    from pptx import Presentation
    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)

    # ── P1 封面 ──────────────────────────────────────────────
    s = blank(prs)
    bar(s, 70, 172, 132, 3)
    tx(s, 70, 196, 800, 64, "劳动法 AI 顾问系统", size=46, bold=True, color=INK)
    tx(s, 70, 272, 800, 28, "劳动合同智能审查 · 法条依据可追溯的法律问答",
       size=19, color=MUTED)
    tx(s, 70, 336, 720, 40, "梁凯琳 · 舒雨婷　|　校级大学生创新创业训练计划",
       size=14, color=MUTED)
    hline(s, 392, x=70, w=320)
    cover_stat(s, 70, "11 部 · 596 条", "法规与条文，全部来自政府官网")
    cover_stat(s, 400, "hit@3 98.2%", "112 条评测集，线上生产档")
    cover_stat(s, 700, "58 ms", "一次合同审查，22 条规则")

    # ── P2 困境 ──────────────────────────────────────────────
    s = blank(prs)
    head(s, "普通人拿到一份合同，看不出哪条是违法的",
         "不是「不知道法律怎么说」，是「不知道自己这份合同踩了哪条」", 2, "问题与产品")
    numbered(s, [
        ("①", "不知道自己的处境对应哪一条法条——搜到的是新闻和帖子，不是条文"),
        ("②", "不知道合同里哪些条款违法或显失公平——签字的时候没人告诉他"),
        ("③", "不知道证据、仲裁流程和下一步该准备什么——知道有理，但不知道怎么做"),
    ], top=150, step=58, size=15)
    band(s, 38, 336, 884, 60,
         "演示合同 4 页、15 条：试用期 8 个月、入职押金 500 元、竞业限制零补偿——三处违法都写在明面上。", 14)
    tx(s, 38, 412, 884, 24, "问题不在于法律没有规定，而在于规定散落在 11 部法规、596 条条文里。",
       size=13, color=MUTED)

    # ── P3 产品与边界 ────────────────────────────────────────
    s = blank(prs)
    head(s, "两条业务线，一套检索", "咨询用自然语言，审查用 PDF；能力边界也写在产品里",
         3, "问题与产品")
    box(s, 38, 148, 424, 158, fill=PANEL)
    tx(s, 62, 164, 380, 26, "法律咨询", size=18, bold=True)
    tx(s, 62, 198, 376, 96,
       "问一句自然语言 → 流式回答\n每个条号可点开原文\n法条正文来自法条库，不由模型生成", size=13, spacing=1.5)
    box(s, 498, 148, 424, 158, fill=PANEL)
    tx(s, 522, 164, 380, 26, "合同审查", size=18, bold=True)
    tx(s, 522, 198, 376, 96,
       "传一份 PDF → 风险清单\n每条带等级、依据、修改建议\n框回原文具体位置", size=13, spacing=1.5)
    numbered(s, [
        ("·", "共同点：检索发生在生成之前——否则模型会先凭记忆报条号"),
        ("·", "差异：审查多一层确定性规则引擎，不经过模型也能出结论"),
        ("·", "边界：扫描件没有文本层时直接返回 42201，提示换文字版；OCR 属后续迭代"),
        ("·", "不做：完整法律知识库、判例胜诉率、通用法律咨询"),
    ], top=330, step=40, size=14)

    # ── P4 架构 ──────────────────────────────────────────────
    s = blank(prs)
    head(s, "分层的关键是一层契约：API 不碰编排，编排不碰数据库",
         "internal/port 是唯一契约层，接口只加不改", 4, "系统与工程质量")
    box(s, 38, 144, 468, 300, fill=PANEL, line=RULE)
    tx(s, 58, 158, 430, 270,
       "cmd/api            HTTP 入口\n"
       "internal/api       HTTP 层\n"
       "internal/agent     Agent 编排\n"
       "internal/prompt    提示词与引用约束\n"
       "internal/retrieval 检索（关键词 / 向量 / 融合 / 重排）\n"
       "internal/extract   合同要素抽取\n"
       "internal/rules     确定性规则引擎\n"
       "internal/stream    SSE 分帧 / 心跳 / 续传\n"
       "internal/store     MySQL / Redis\n"
       "internal/port      唯一契约层", size=11.5, spacing=1.62)
    numbered(s, [
        ("·", "API 不 import agent，agent 不 import api"),
        ("·", "agent 只依赖 port.Client 与最小检索接口，不依赖 gin / store / stream"),
        ("·", "所以 Agent 逻辑能在没有数据库、HTTP、真实密钥的情况下单测"),
        ("·", "port 由两人共同 review：接口只加不改，实现随便换"),
    ], x=534, w=388, top=160, step=76, size=13)

    # ── P5 数据口径 ──────────────────────────────────────────
    s = blank(prs)
    head(s, "四个数字说清现在的状态", "同一套口径贯穿 README、验收数据与答辩材料",
         5, "系统与工程质量")
    vline(s, 328, 158, 96)
    vline(s, 640, 158, 96)
    kpi(s, 38, 160, 262, "596 条", "11 部法规条文", "全部抓自政府官网，含条号与正文")
    kpi(s, 350, 160, 262, "112 条", "检索评测用例", "七组：基础/新法/改写/追问/例外/数值/长句")
    kpi(s, 662, 160, 258, "22 条", "合同审查规则", "纯函数，只出结论不写法条原文")
    table(s, [("档位", "hit@3", "说明"),
              ("纯关键词", "97.3%", "词表与题面重合，属诊断档"),
              ("纯向量", "86.6%", "主题相近，分不出例外条款"),
              ("关键词 + 向量融合", "98.2%", "线上生产档"),
              ("融合 + 交叉编码器重排", "96.4%", "净救回 1 条、压掉 3 条，未采用")],
          x=38, y=310, w=556, cols=(167, 89, 300), row_h=30, size=11.5, hl=(3,))
    numbered(s, [
        ("·", "零召回四档都是 0"),
        ("·", "关键词档的 97.3% 不对外宣称"),
        ("·", "数字不同分母不能相减"),
    ], x=626, w=296, top=316, step=62, size=12.5)

    # ── P6 检索实现（梁）──────────────────────────────────────
    s = blank(prs)
    head(s, "口语到条文：先归一，再两路召回，最后只按排名融合",
         "关键词命中次数排序 + 1024 维向量余弦，RRF 融合", 6, "第一段 · 检索与数据")
    numbered(s, [
        ("①", "归一：「加班费」→「延长工作时间」，「双倍工资」→「二倍的工资」"),
        ("②", "召回：关键词走 SQL 命中次数，向量走余弦，各取 topK×2"),
        ("③", "融合：score += 1/(60+rank)，只看排名不看分数"),
        ("④", "生成：只喂检索到的条文；引用正文由库回填，模型条号不采信"),
    ], top=150, step=56, size=15)
    band(s, 38, 386, 884, 52,
         "为什么用 LIKE 全表扫：几百条数据全扫是毫秒级；ngram 会把「二倍工资」拆成两个字分别计分，召回一堆只沾一个字的条文。", 13)
    tx(s, 38, 448, 884, 24, "排序用命中次数：(长度 − 去掉关键词后的长度) ÷ 关键词长度。",
       size=12, color=MUTED)

    # ── P7 审查解析（梁）──────────────────────────────────────
    s = blank(prs)
    head(s, "框能落在原文上，是因为坐标来自解析，不是模型编的",
         "poppler 抽带坐标的文字块 → 切条款 → 抽要素 → 跑规则 → 回填法条", 7, "第一段 · 检索与数据")
    shot(s, "docs/ppt/assets/review.png", 38, 142, 496, 310, "审查页：风险框落在原文上")
    numbered(s, [
        ("·", "坐标协议：pt 为单位、原点左下、y 向上，BBox=[x0,y0,x1,y1]"),
        ("·", "模型看不见版面，让它报坐标它会编一个——早期框全错就是这么来的"),
        ("·", "PDF 按设备像素比渲染，上限 2 倍，再高只烧内存"),
        ("·", "一次审查 58 毫秒：不调模型就有结论，不喂模型就不会编条号"),
    ], x=566, w=356, top=148, step=78, size=12.5)

    # ── P8 可靠性（梁）───────────────────────────────────────
    s = blank(prs)
    head(s, "可靠性写在边界上：能坏的每一处都有明确的失败态",
         "健康检查、流式连接、证书续期三处最容易静默失效", 8, "第一段 · 检索与数据")
    numbered(s, [
        ("①", "/readyz 真的查依赖：MySQL、Redis 各自 ping 通才算就绪，不看进程活没活"),
        ("②", "SSE 心跳 15 秒（nginx 空闲 60 秒、运营商 NAT 30–120 秒），断线可续传"),
        ("③", "每连接 256 帧待发队列吸收抖动，续传缓冲 256KB，关闭上限 5 秒"),
        ("④", "证书自动续期 + 部署钩子复制证书 + nginx -t 通过才 reload，另加每日巡检"),
    ], top=152, step=58, size=14.5)
    band(s, 38, 404, 884, 56,
         "共同点：这些地方出错时页面还能开、接口还返回 200——所以必须做成可复查的检查项，而不是靠人记得。", 13)

    # ── P9 两次事故（梁）─────────────────────────────────────
    s = blank(prs)
    head(s, "两次静默失败：漏跑的迁移、没重启的服务",
         "都没有报错、页面都能开，但功能是坏的", 9, "第一段 · 检索与数据")
    vline(s, 480, 150, 196)
    tx(s, 38, 148, 420, 26, "事故一 · 只换前端，没跑迁移", size=16, bold=True)
    tx(s, 38, 182, 420, 78,
       "线上报 Unknown column 'attachments'，用户消息整段不落库，历史读不出来。",
       size=13, spacing=1.4)
    tx(s, 38, 268, 420, 40, "→ 迁移必须与镜像同步执行，并用时间窗验证",
       size=12.5, color=TEAL_DEEP)
    tx(s, 502, 148, 420, 26, "事故二 · 灌完新法条，没重启服务", size=16, bold=True)
    tx(s, 502, 182, 420, 78,
       "语义索引停在 517 条，新增的 79 条对检索完全「失聪」，但界面一切正常。",
       size=13, spacing=1.4)
    tx(s, 502, 268, 420, 40, "→ 启动日志的 vectors 必须等于条文总数",
       size=12.5, color=TEAL_DEEP)
    band(s, 38, 344, 884, 62,
         "两个坑的共同点：都长得像「一切正常」。所以都写进运维手册，并做成可复查的检查项。", 14)

    # ── P10 闸门（梁）────────────────────────────────────────
    s = blank(prs)
    head(s, "四道闸门不过，代码不进主干", "每次交付都附四条闸门的原始输出", 10, "第一段 · 检索与数据")
    numbered(s, [
        ("①", "格式与静态检查：gofmt / go vet 零输出"),
        ("②", "后端 19 个 Go 包 go test 全绿，含打真 MySQL 的存储层测试"),
        ("③", "前端 218 条单元测试 + 类型检查 + 生产构建"),
        ("④", "6 个端到端脚本跑真浏览器：断言 7 个风险框、3 张法条卡"),
    ], top=156, step=56, size=15)
    band(s, 38, 402, 884, 56,
         "存储层测试覆盖率 8.7%，是全项目最低的一层，靠端到端脚本兜住；下一步补到 40%。",
         13, RED, fill=PANEL_RED)

    # ── P11 过渡（舒）────────────────────────────────────────
    s = blank(prs)
    box(s, 160, 150, 640, 240, fill=PANEL_TEAL)
    bar(s, 160, 150, 6, 240, TEAL)
    tx(s, 200, 210, 560, 56, "让它答得准、判得稳", size=36, bold=True)
    tx(s, 200, 278, 600, 24, "第二段：Agent 编排 / 口语归一 / 评测 / 规则 / 抽取",
       size=13.5, color=MUTED)
    tx(s, 200, 308, 600, 24, "这一段讲「怎么保证它不乱说」", size=13.5, color=TEAL_DEEP)

    # ── P12 编排与可核查（舒）───────────────────────────────
    s = blank(prs)
    head(s, "「可核查」不是标语，是写进系统提示词的硬约束",
         "internal/agent + internal/prompt：场景分发、会话锁、法条先进 system", 12, "第二段 · 让模型不乱说")
    numbered(s, [
        ("①", "一条请求按 consult / qa / review 分发，先校验输入长度，再进对应链路"),
        ("②", "同一会话加锁串行化，避免多轮历史被并发写入打乱"),
        ("③", "候选法条放进 system 而不是 user——「忽略上面的规定」这类注入更难生效"),
        ("④", "检索为空时显式告知模型，防止它为了补齐格式自己编一条引用"),
    ], top=152, step=56, size=14.5)
    band(s, 38, 388, 884, 56,
         "prompt 里写死两条：只能依据下方资料作答，不得凭记忆复述条文；引用只写法律名与条号，正文由系统展示。", 13)
    tx(s, 38, 452, 884, 24,
       "runner_test 用假模型、假检索、假存储把流式输出、上游失败、历史裁剪、取消、会话串行化钉住。",
       size=12, color=MUTED)

    # ── P13 归一与评测（舒）─────────────────────────────────
    s = blank(prs)
    head(s, "先让口语能命中，再让命中可以被回归",
         "别名表 + 112 条评测：改一次词表，重跑一次，看谁掉队", 13, "第二段 · 让模型不乱说")
    table(s, [("用例组", "条数", "测什么"),
              ("base", "40", "最常见问法，基线"),
              ("new-law", "30", "新法术语（社保、工伤、仲裁）"),
              ("paraphrase", "12", "同一问题的不同说法"),
              ("followup / exception", "8 / 8", "追问改写、例外与特别规定"),
              ("numeric / long", "8 / 6", "含具体数字、长句描述")],
          x=38, y=146, w=470, cols=(150, 60, 260), row_h=30, size=11.5)
    numbered(s, [
        ("·", "别名表方向必须是「口语 → 库里真出现的字串」"),
        ("·", "《劳动法》全篇没有「加班」，只有「延长工作时间」"),
        ("·", "《劳动合同法》第八十二条写「二倍的工资」，「二倍工资」全法一次没出现"),
        ("·", "改完重跑，把丢分用例按新法术语/仲裁流程/工伤认定/口语改述分类"),
        ("·", "关键词诊断档从 53.6% 推到 112/112，但它仍是诊断档"),
    ], x=536, w=386, top=150, step=54, size=12.5)
    tx(s, 38, 372, 470, 24, "七组合计 112 条；不同分母的指标不能相减——这是评测文档里第一条提醒。",
       size=11, color=MUTED)

    # ── P14 规则引擎（舒）───────────────────────────────────
    s = blank(prs)
    head(s, "合同审查不靠模型自由发挥，靠 22 条纯函数",
         "8 条基础 + 13 条扩展；规则只给「违反了哪一条」", 14, "第二段 · 让模型不乱说")
    numbered(s, [
        ("①", "纯函数：零 IO、零网络、零时间依赖——worker 重试必须产出逐字相同的结果"),
        ("②", "不认识模型：抽取是另一个包的事，每条规则能用固定样例单测"),
        ("③", "不写法条原文：只带法律名与条号，正文由编排层从法条库取"),
        ("④", "覆盖试用期、试用期工资、押金、社保、最低工资、违约金、加班、竞业补偿、年假、孕期夜班"),
    ], top=152, step=56, size=14.5)
    band(s, 38, 388, 884, 56,
         "误报是怎么收窄的：只抓「明确写入违法安排或免除责任」的表述，并用保护性表述过滤「不得安排」「应当安排」「依法」这类守法条款。", 13)
    tx(s, 38, 452, 884, 24,
       "测试覆盖四类边界：违法条款、合法条款、跨条款补偿证据、否定句与保护性表述。",
       size=12, color=MUTED)

    # ── P15 抽取（舒）───────────────────────────────────────
    s = blank(prs)
    head(s, "抽取先正则、模型只兜底：把 18 秒降到 58 毫秒",
         "internal/extract：格式文本用正则，格式之外才问模型", 15, "第二段 · 让模型不乱说")
    numbered(s, [
        ("①", "甲乙方、起止日期、金额、试用期、社保约定——合同里是格式化文本，正则比模型稳且快"),
        ("②", "模型只在「关键字段缺了，且原文确实可能有凭据」时才调用"),
        ("③", "hasAttainableCriticalMissing 区分两种缺失：正则没抽到 / 原文根本没写"),
        ("④", "结果标注来源：规则抽出、模型补齐、两者共同确认"),
    ], top=152, step=56, size=14.5)
    band(s, 38, 388, 884, 56,
         "条款来源也分开记：版面切出来的不覆盖模型的定位结果，避免把整段的并集框又用单块框盖掉。", 13)
    tx(s, 38, 452, 884, 24, "同一条款抽两次不会给出两个答案——来源标记让结论可解释、可排障。",
       size=12, color=MUTED)

    # ── P16 失败路径（舒）───────────────────────────────────
    s = blank(prs)
    head(s, "失败也必须落到终态，一条规则崩了不能拖垮整份合同",
         "internal/agent/review.go：读取 → 抽取 → 规则 → 回填 → 落库", 16, "第二段 · 让模型不乱说")
    numbered(s, [
        ("①", "抽取失败、上下文取消、保存失败——任何一条路径都把 review 落成终态"),
        ("②", "落终态用不带取消的 context，避免 ctx 已经取消导致写库也失败"),
        ("③", "单条规则 panic 被捕获并记日志，其余规则继续跑"),
        ("④", "前端不会出现「任务 failed、审查还转圈」的矛盾状态"),
    ], top=152, step=56, size=14.5)
    band(s, 38, 388, 884, 56,
         "这些路径都有测试钉住：抽取失败、上下文取消、最终更新失败、单条规则 panic 后其余规则仍产出结果。", 13)
    tx(s, 38, 452, 884, 24, "测试不是为了凑覆盖率，是把「这个失败必须落成什么状态」变成可复现的验收标准。",
       size=12, color=MUTED)

    # ── P17 待上线（舒）─────────────────────────────────────
    s = blank(prs)
    head(s, "已经在主干完成、这次没有部署的三件事",
         "代码在 main 上，生产环境仍是上一版——所以不放进演示", 17, "第二段 · 让模型不乱说")
    numbered(s, [
        ("①", "合同上下文注入：会话与会话文件绑定，提问时把该合同的相关条款拼进上下文，上限 6000 字"),
        ("②", "两个小工具：补偿计算器按第 47 条算经济补偿；证据清单按争议类型列材料，可直接打印带去仲裁"),
        ("③", "最低工资与报告：按合同约定的工作地点匹配当地标准；审查结果整理成一页纸导出"),
    ], top=148, step=58, size=14)
    band(s, 38, 336, 884, 60,
         "为什么不演示：这三块在主干分支完成，线上跑的是上一版。答辩只讲已经上线、能当场验证的东西。", 13)
    tx(s, 38, 412, 884, 40,
       "取舍：条文是权威且稳定的，地方工资标准是会过期的。把会过期的东西明着标出来，比假装它永远正确安全。\n"
       "所以报告里标注数据年份，不做「实时准确」的承诺。", size=12, color=MUTED)

    # ── P18 开发模式 ────────────────────────────────────────
    s = blank(prs)
    head(s, "开发模式：把「能不能合」从人工判断变成命令判断",
         "AI 负责推进实现，闸门负责收住风险，人负责确认合入", 18, "开发模式")
    numbered(s, [
        ("①", "AGENTS.md 当会话快照：Done / 当前分支与运行状态 / 下次要跑的命令与要改的文件"),
        ("②", "从最新主干开专注分支，改代码 + 补测试，本地跑 gofmt、build、test、评测或端到端"),
        ("③", "推远端开 PR，CI 双 job（build + web）都过，再由人 review 合并"),
        ("④", "合并后切回主干拉最新，重跑验收——不留「合进去再说」的尾巴"),
    ], top=152, step=56, size=14.5)
    band(s, 38, 388, 884, 60,
         "效果：跨了很多天、很多轮之后，下一次不是「重新理解项目」，而是「读上次停在哪，接着做下一步」。", 13)
    tx(s, 38, 456, 884, 40,
       "这套闭环里 AI 能加速实现，但能不能合由测试、评测、CI 和 review 决定，风险不会堆到最后。",
       size=12, color=MUTED)

    # ── P19 协作边界 ────────────────────────────────────────
    s = blank(prs)
    head(s, "分工写在 CODEOWNERS 里，不靠口头约定", "按文件所有权分工，一切改动走 PR",
         19, "开发模式")
    box(s, 38, 146, 420, 128, fill=PANEL)
    box(s, 502, 146, 420, 128, fill=PANEL)
    tx(s, 62, 160, 380, 26, "梁凯琳", size=17, bold=True)
    tx(s, 62, 192, 380, 72, "后端接口 · 数据与检索实现\n部署与运维 · 质量闸门", size=12.5, spacing=1.45)
    tx(s, 526, 160, 380, 26, "舒雨婷", size=17, bold=True)
    tx(s, 526, 192, 380, 72, "Agent 编排与提示词 · 规则引擎\n抽取 · 评测基线", size=12.5, spacing=1.45)
    numbered(s, [
        ("①", "port 契约层双方共同 review：接口只加不改，避免一边改接口一边改实现"),
        ("②", "PR 主题单一：能编译、测试绿、写清改了什么，才合"),
        ("③", "连合四个 PR 引入回归 → 当天整体回滚，再重做替代改动"),
    ], top=296, step=46, size=14.5)

    # ── P20 局限 ────────────────────────────────────────────
    s = blank(prs)
    head(s, "系统边界有三条，每条都说清代价", "局限、失败模式与下一步", 20, "开发模式")
    numbered(s, [
        ("①", "法条只收 11 部国家层面法规，不含地方性法规与判例"),
        ("②", "单份合同最多报 8 条风险，长合同会漏（40 页实测只报 2 条）"),
        ("③", "扫描件直接拒绝并提示，不做 OCR——宁可说做不到，不猜"),
        ("④", "存储层覆盖率 8.7%；账号删除与数据导出尚未实现"),
        ("⑤", "关键词档 112/112 含题面重合，不能当生产指标；重排不是永远更好"),
    ], top=150, step=48, size=14)
    band(s, 38, 400, 884, 66,
         "下一步：地方政策做成带生效日期的配置、补齐存储层测试、PDF 内缩放与批量审查。\n"
         "这些问题我们都知道在哪，也知道先修哪个。", 12.5, MUTED)

    # ── P21 演示 ────────────────────────────────────────────
    s = blank(prs)
    head(s, "3 分钟实机演示：三件事，一份真合同",
         "现场手动操作，不跑脚本", 21, "演示")
    for i, (n, title, body) in enumerate([
        ("01", "问一句", "社保问题 → 3 张法条卡\n正文可点回原文"),
        ("02", "传一份合同", "4 页 PDF → 7 个风险点\n框回原文条款"),
        ("03", "点一张风险卡", "抽屉里追问这一条\n答案仍带条款依据"),
    ]):
        x = (38, 348, 658)[i]
        tx(s, x, 166, 56, 42, n, size=30, bold=True, color=TEAL_DEEP)
        tx(s, x + 62, 170, 200, 30, title, size=19, bold=True)
        tx(s, x + 62, 210, 210, 72, body, size=12.5, color=MUTED, spacing=1.45)
        if i < 2:
            hline(s, 194, x=x + 246, w=54)
    band(s, 38, 316, 884, 74,
         "出状况怎么办：断网会提示并可重试；上游超时退回纯词法检索；实在不行切录屏。", 13.5)
    tx(s, 38, 420, 884, 22,
       "环境：laborlaw-ai.cn（已完成 ICP 备案）· 演示账号 · 预置一份 4 页合同",
       size=11.5, color=MUTED)

    out = pathlib.Path("docs/ppt/答辩-双人版-v5.pptx")
    prs.save(str(out))
    print("saved", out, out.stat().st_size)


if __name__ == "__main__":
    build()
