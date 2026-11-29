// 高频劳动争议场景的证据清单。
// 只列劳动者通常能保存的实物/电子材料；不承诺任何一项必然胜诉。

export interface EvidenceChecklist {
  id: string
  title: string
  items: string[]
}

export const evidenceChecklists: EvidenceChecklist[] = [
  {
    id: 'dismissal',
    title: '解除合同 / 被辞退',
    items: ['解除或终止合同通知书', '劳动合同与续签记录', '近 12 个月工资流水', '工作沟通记录与考勤'],
  },
  {
    id: 'unpaid-wages',
    title: '拖欠工资 / 离职工资',
    items: ['工资流水与工资条', '考勤记录', '排班表或工作安排', '催要工资的聊天记录'],
  },
  {
    id: 'overtime',
    title: '加班费',
    items: ['审批通过的加班申请', '考勤或打卡记录', '工作群加班沟通', '加班期间成果材料'],
  },
  {
    id: 'social-insurance',
    title: '社保 / 公积金',
    items: ['社保缴费记录', '工资条中的扣款项', '劳动合同和社会保险关系转移记录', '公司要求放弃社保的沟通'],
  },
  {
    id: 'work-injury',
    title: '工伤',
    items: ['事故现场照片/视频', '医院诊断与病历', '工伤认定申请材料', '事故目击者信息'],
  },
  {
    id: 'deposit',
    title: '押金 / 违规扣款',
    items: ['押金收据或转账记录', '扣款明细与工资条', '相关规章制度', '沟通与催要记录'],
  },
]
