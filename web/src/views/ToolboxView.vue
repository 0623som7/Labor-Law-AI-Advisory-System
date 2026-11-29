<script setup lang="ts">
// 维权工具箱：把“估算”和“备证据”放到一起，避免用户在咨询前无处准备。

import { computed, ref } from 'vue'
import { calculateCompensation, type CompensationFormula } from '@/utils/compensation'
import { evidenceChecklists } from '@/utils/evidence-checklists'

const today = new Date().toISOString().slice(0, 10)
const formula = ref<CompensationFormula>('N')
const start = ref(today)
const end = ref(today)
const wage = ref(6000)

const result = computed(() =>
  calculateCompensation({
    start: start.value,
    end: end.value,
    monthlyWage: wage.value,
    formula: formula.value,
  }),
)
</script>

<template>
  <div class="toolbox-page">
    <header class="toolbox-header">
      <h1>劳动者维权实用工具箱</h1>
      <p>补偿结果仅供估算，不构成法律意见；证据材料越多，仲裁时的事实基础越清楚。</p>
    </header>

    <section class="panel">
      <h2>经济补偿计算器</h2>
      <div class="form-grid">
        <label>
          <span>入职日期</span>
          <input v-model="start" type="date" />
        </label>
        <label>
          <span>离职日期</span>
          <input v-model="end" type="date" />
        </label>
        <label>
          <span>离职前 12 个月平均月工资</span>
          <input v-model.number="wage" type="number" min="0" step="100" />
        </label>
        <label>
          <span>计算口径</span>
          <select v-model="formula">
            <option value="N">N（经济补偿）</option>
            <option value="N1">N+1（未提前 30 日通知）</option>
            <option value="2N">2N（违法解除赔偿）</option>
          </select>
        </label>
      </div>

      <div v-if="result" class="result">
        约 <strong>{{ result.months }}</strong> 个月工资，估算金额
        <strong>{{ result.amount.toLocaleString('zh-CN') }}</strong> 元
      </div>
      <p v-else class="warning">请填写有效的日期和工资。</p>
    </section>

    <section class="panel">
      <h2>高频维权证据清单</h2>
      <article v-for="checklist in evidenceChecklists" :key="checklist.id" class="checklist">
        <h3>{{ checklist.title }}</h3>
        <ul>
          <li v-for="item in checklist.items" :key="item">{{ item }}</li>
        </ul>
      </article>
    </section>
  </div>
</template>

<style scoped>
.toolbox-page {
  min-height: 100%;
  overflow-y: auto;
  background: var(--ll-page-alt);
  padding: 32px;
}

.toolbox-header,
.panel {
  max-width: 720px;
  margin: 0 auto 20px;
}

.toolbox-header h1 {
  margin: 0 0 8px;
  font-size: var(--ll-fs-display);
  color: var(--ll-text-body);
}

.toolbox-header p {
  margin: 0;
  color: var(--ll-text-subtle);
}

.panel,
.checklist {
  background: var(--ll-surface);
  border: 1px solid var(--ll-border-muted);
  border-radius: var(--ll-radius-md);
  padding: 20px;
}

.panel h2,
.checklist h3 {
  margin: 0 0 14px;
  color: var(--ll-text-strong);
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

label {
  display: grid;
  gap: 6px;
  color: var(--ll-text-mid);
}

input,
select {
  min-height: 36px;
  padding: 0 10px;
  border: 1px solid var(--ll-border);
  border-radius: var(--ll-radius-sm);
  background: var(--ll-paper);
  color: var(--ll-text-strong);
}

.result {
  margin-top: 16px;
  color: var(--ll-text-body);
}

.result strong {
  color: var(--ll-accent);
}

.warning {
  margin-top: 16px;
  color: var(--ll-danger);
}

.checklist + .checklist {
  margin-top: 12px;
}

.checklist ul {
  margin: 0;
  padding-left: 20px;
  color: var(--ll-text-mid);
  line-height: 1.8;
}

@media (max-width: 720px) {
  .form-grid {
    grid-template-columns: 1fr;
  }
}
</style>
