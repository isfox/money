/* 家有账簿 · 房贷与资金管理 —— 微信小程序单页应用 */
const F = require('../../utils/format.js');
const E = require('../../utils/engine.js');
const Q = require('../../utils/quotes.js');
const V = require('../../utils/views.js');
const S = require('../../utils/secure.js');
const B = require('../../utils/batch.js');
const P = require('../../utils/privacy.js');

const {
  CUR_YM, TODAY, uid, num, dec, normRate,
  fmt, fmt0, fmtShares, fmtUnit, pct, signedFmt,
} = F;

const KEY = 'qiandai_data_v1';
const SNAP_KEY = 'qiandai_snapshots_v1';
const MAX_SNAPSHOTS = 5;
const METHOD_OPTIONS = [
  { value: 'annuity', label: '等额本息（每月月供相同）' },
  { value: 'equal', label: '等额本金（月供逐月递减）' },
];
const TYPE_OPTIONS = [
  { value: 'fund', label: '基金' },
  { value: 'stock', label: '股票' },
];
const FUND_KIND_OPTIONS = [
  { value: 'equity', label: '权益类基金' },
  { value: 'bond', label: '债券类基金' },
];
const FLOW_TYPE_OPTIONS = [
  { value: 'in', label: '存入（转钱进来）' },
  { value: 'out', label: '取出（转钱出去）' },
];
const FLOW_MODE_OPTIONS = [
  { value: 'once', label: '一次性（只在起始月发生）' },
  { value: 'every', label: '重复（每月或每隔 N 个月）' },
];
const PREPAY_MODE_OPTIONS = [
  { value: 'shorten', label: '缩短年限（月供基本不变）' },
  { value: 'reduce', label: '减少月供（期数不变）' },
];
const TRADE_TYPE_OPTIONS = [
  { value: 'buy', label: '买入' },
  { value: 'sell', label: '卖出' },
];
const ASSET_CATEGORY_OPTIONS = [
  { value: '房产市值', label: '房产市值' },
  { value: '公积金', label: '公积金' },
  { value: '养老金', label: '养老金 / 年金账户' },
  { value: '银行理财', label: '银行理财 / 存款' },
  { value: '黄金', label: '黄金 / 贵金属' },
  { value: '外币', label: '外币 / 海外资产' },
  { value: '其他', label: '其他资产' },
];
const LIABILITY_CATEGORY_OPTIONS = [
  { value: '信用卡', label: '信用卡' },
  { value: '车贷', label: '车贷' },
  { value: '消费贷', label: '消费贷' },
  { value: '亲友借款', label: '亲友借款' },
  { value: '其他', label: '其他负债' },
];
const POLICY_CATEGORY_OPTIONS = [
  { value: '重疾险', label: '重疾险' },
  { value: '医疗险', label: '医疗险' },
  { value: '寿险', label: '寿险' },
  { value: '意外险', label: '意外险' },
  { value: '年金险', label: '年金险' },
  { value: '财产险', label: '财产险' },
  { value: '其他', label: '其他保险' },
];
const POLICY_FREQ_OPTIONS = [
  { value: 'year', label: '年缴' },
  { value: 'month', label: '月缴' },
];
const PAGE_HEADS = {
  overview: { title: '总览', sub: '家庭资产全景' },
  mortgage: { title: '房贷', sub: '多套贷款与还款计划' },
  cards: { title: '银行卡', sub: '账户余额与复利推演' },
  invest: { title: '投资', sub: '基金与股票持仓' },
  extra: { title: '家底', sub: '其他资产、负债与保单' },
};

/* ---------------- 弹窗字段构造 ---------------- */
function inputField(key, label, value, opts) {
  opts = opts || {};
  return {
    kind: 'input',
    key,
    label,
    value: value == null ? '' : String(value),
    type: opts.integer ? 'number' : (opts.numeric ? 'digit' : 'text'),
    full: !!opts.full,
    withLookup: !!opts.withLookup,
    placeholder: opts.placeholder || '',
  };
}

function selectField(key, label, value, options, opts) {
  opts = opts || {};
  let idx = options.findIndex(o => o.value === value);
  if (idx < 0) idx = 0;
  return {
    kind: 'select',
    key,
    label,
    value: options[idx].value,
    display: options[idx].label,
    options,
    index: idx,
    full: !!opts.full,
  };
}

function dateField(key, label, value, fields, opts) {
  opts = opts || {};
  const v = value ? String(value) : '';
  return {
    kind: 'date',
    key,
    label,
    fields: fields || 'month',
    value: v,
    display: v || '不限',
    pickerValue: v || (fields === 'day' ? TODAY : CUR_YM),
    allowEmpty: !!opts.allowEmpty,
    full: opts.full !== false,
  };
}

Page({
  data: {
    tab: 'overview',
    pageTitle: PAGE_HEADS.overview.title,
    pageSub: PAGE_HEADS.overview.sub,
    curYM: CUR_YM,
    maxDate: `${F.NOW.getFullYear() + 30}-12-31`,
    methodOptions: METHOD_OPTIONS,
    banners: { demo: false, backup: false, backupText: '' },
    overview: {},
    mortgage: { has: false },
    cards: {},
    invest: {},
    extra: {},
    modal: null,
    privacy: { show: false, contractName: P.DEFAULT_CONTRACT },
    toast: { show: false, msg: '' },
  },

  onLoad() {
    this.ledger = this.loadData();
    this.ui = { tab: 'overview', showAll: false, collapseSettings: true, cardShowAll: false, mortgageId: null };
    this.settingsDraft = null;
    this.modalOnSave = null;
    this.lookupTimer = null;
    this.lastLookupCode = '';
    this.autoRefreshing = false;
    this.lastAutoRefreshAt = 0;
    this._privacyPending = null;
    this._privacyResolve = null;
    P.watchNeedAuthorization((resolve, eventInfo) => {
      this._privacyResolve = resolve;
      this.showPrivacyDialog();
    });
    this.render();
  },

  onUnload() {
    clearTimeout(this._toastTimer);
    clearTimeout(this.lookupTimer);
  },

  /* ---------------- 数据存取 ---------------- */
  loadData() {
    try {
      const raw = wx.getStorageSync(KEY);
      if (!raw) return E.defaultData();
      const d = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (!d || typeof d !== 'object') return E.defaultData();
      E.normalizeDataShape(d);
      return d;
    } catch (e) {
      return E.defaultData();
    }
  },

  save() {
    try {
      wx.setStorageSync(KEY, JSON.stringify(this.ledger));
    } catch (e) {
      this.toast('保存失败，请检查存储空间');
    }
  },

  markMine() {
    this.ledger.demo = false;
  },

  /* ---------------- 本机快照（误删、导入前、清空前自动留存） ---------------- */
  loadSnapshots() {
    try {
      const raw = wx.getStorageSync(SNAP_KEY);
      if (!raw) return [];
      const list = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return Array.isArray(list) ? list.filter(x => x && x.data) : [];
    } catch (e) {
      return [];
    }
  },

  saveSnapshots(list) {
    try {
      wx.setStorageSync(SNAP_KEY, JSON.stringify(list.slice(-MAX_SNAPSHOTS)));
    } catch (e) { /* 存储失败不阻断主流程 */ }
  },

  pushSnapshot(reason) {
    if (!this.ledger) return;
    try {
      const list = this.loadSnapshots();
      list.push({
        at: Date.now(),
        reason: reason || '自动',
        data: JSON.parse(JSON.stringify(this.ledger)),
      });
      this.saveSnapshots(list);
    } catch (e) { /* 快照失败不阻断主流程 */ }
  },

  restoreLatestSnapshot() {
    const snaps = this.loadSnapshots();
    const last = snaps[snaps.length - 1];
    if (!last) { this.toast('没有可恢复的快照'); return; }
    let d;
    try {
      d = JSON.parse(JSON.stringify(last.data));
      E.normalizeDataShape(d);
    } catch (e) {
      this.toast('快照数据无效');
      return;
    }
    // 用当前数据顶替被恢复的快照位置，避免反复恢复到同一条旧快照
    snaps.pop();
    try {
      snaps.push({ at: Date.now(), reason: '恢复前', data: JSON.parse(JSON.stringify(this.ledger)) });
    } catch (e) { /* ignore */ }
    this.saveSnapshots(snaps);
    this.ledger = d;
    this.ui.mortgageId = null;
    this.settingsDraft = null;
    this.save();
    this.closeModal();
    this.render();
    this.toast('已恢复快照');
  },

  /* ---------------- 提示与弹窗 ---------------- */
  toast(msg) {
    clearTimeout(this._toastTimer);
    this.setData({ toast: { show: true, msg } });
    this._toastTimer = setTimeout(() => {
      this.setData({ 'toast.show': false });
    }, 1800);
  },

  confirmModal(content, onConfirm) {
    wx.showModal({
      title: '提示',
      content,
      confirmColor: '#1B2B4A',
      success: res => { if (res.confirm) onConfirm(); },
    });
  },

  openModal(config, onSave) {
    const fields = config.fields || [];
    const values = {};
    fields.forEach(fd => { values[fd.key] = fd.value != null ? fd.value : ''; });
    const kind = config.kind || 'form';
    this.modalOnSave = onSave || null;
    this.setData({
      modal: {
        kind,
        title: config.title || '',
        fields,
        values,
        trades: config.trades || [],
        members: config.members || [],
        invId: config.invId || '',
        note: config.note || '',
        showSave: kind === 'form',
        saveText: config.saveText || '保存',
        closeText: config.closeText || (kind === 'form' ? '取消' : '关闭'),
        maxDate: this.data.maxDate,
        hasSnapshot: !!config.hasSnapshot,
        snapshotText: config.snapshotText || '',
        batchKind: config.batchKind || '',
        text: config.text || '',
        placeholder: config.placeholder || '',
        rows: config.rows || [],
        canApply: !!config.canApply,
      },
    });
  },

  closeModal() {
    this.modalOnSave = null;
    this.setData({ modal: null });
  },

  onMaskTap() {
    this.closeModal();
  },

  noop() {},

  /* ---------------- 用户隐私授权 ---------------- */
  ensurePrivacy(action) {
    if (typeof action !== 'function') return;
    P.getSetting().then(res => {
      if (res.needAuthorization) {
        this._privacyPending = action;
        this.showPrivacyDialog(res.privacyContractName);
        return;
      }
      action();
    });
  },

  showPrivacyDialog(contractName) {
    const current = this.data.privacy || {};
    this.setData({
      privacy: {
        show: true,
        contractName: contractName || current.contractName || P.DEFAULT_CONTRACT,
      },
    });
  },

  onAgreePrivacy() {
    const resolve = this._privacyResolve;
    this._privacyResolve = null;
    if (resolve) {
      try { resolve({ buttonId: 'agree-btn', event: 'agree' }); } catch (e) { /* 忽略平台回调异常 */ }
    }
    const pending = this._privacyPending;
    this._privacyPending = null;
    this.setData({ 'privacy.show': false });
    if (typeof pending === 'function') pending();
  },

  onRejectPrivacy() {
    const resolve = this._privacyResolve;
    this._privacyResolve = null;
    if (resolve) {
      try { resolve({ event: 'disagree' }); } catch (e) { /* 忽略平台回调异常 */ }
    }
    this._privacyPending = null;
    this.setData({ 'privacy.show': false });
    this.toast('未同意隐私保护指引，已取消操作');
  },

  openPrivacyContract() {
    P.openContract().catch(() => this.toast('暂时无法打开隐私指引，请稍后重试'));
  },

  onFieldInput(e) {
    const key = e.currentTarget.dataset.key;
    const val = e.detail.value;
    const patch = {};
    patch[`modal.values.${key}`] = val;
    const modal = this.data.modal;
    if (modal && Array.isArray(modal.fields)) {
      const idx = modal.fields.findIndex(fd => fd.key === key);
      if (idx >= 0) patch[`modal.fields[${idx}].value`] = val;
    }
    this.setData(patch);
    if (key === 'code') {
      const code = String(val || '').trim();
      if (!/^\d{6}$/.test(code) && !/^(sh|sz|bj)\d{6}$/i.test(code)) return;
      if (code === this.lastLookupCode) return;
      this.lastLookupCode = code;
      clearTimeout(this.lookupTimer);
      this.lookupTimer = setTimeout(() => {
        if (this.data.modal && this.data.modal.kind === 'form') this.lookupInvQuote(false);
      }, 500);
    }
  },

  onBatchInput(e) {
    this.setData({ 'modal.text': e.detail.value });
  },

  onPickerChange(e) {
    const key = e.currentTarget.dataset.key;
    const modal = this.data.modal;
    if (!modal) return;
    const idx = modal.fields.findIndex(fd => fd.key === key);
    if (idx < 0) return;
    const field = modal.fields[idx];
    const patch = {};
    if (field.kind === 'select') {
      const n = Number(e.detail.value);
      const opt = field.options[n] || field.options[0];
      patch[`modal.fields[${idx}].value`] = opt.value;
      patch[`modal.fields[${idx}].display`] = opt.label;
      patch[`modal.fields[${idx}].index`] = n;
      patch[`modal.values.${key}`] = opt.value;
    } else if (field.kind === 'date') {
      const v = e.detail.value;
      patch[`modal.fields[${idx}].value`] = v;
      patch[`modal.fields[${idx}].display`] = v || '不限';
      patch[`modal.fields[${idx}].pickerValue`] = v || field.pickerValue;
      patch[`modal.values.${key}`] = v;
    }
    this.setData(patch);
  },

  onClearDate(e) {
    const key = e.currentTarget.dataset.key;
    const modal = this.data.modal;
    if (!modal) return;
    const idx = modal.fields.findIndex(fd => fd.key === key);
    if (idx < 0) return;
    const patch = {};
    patch[`modal.fields[${idx}].value`] = '';
    patch[`modal.fields[${idx}].display`] = '不限';
    patch[`modal.values.${key}`] = '';
    this.setData(patch);
  },

  onSaveModal() {
    const modal = this.data.modal;
    if (!modal) return;
    if (modal.kind !== 'form') { this.closeModal(); return; }
    const vals = {};
    (modal.fields || []).forEach(fd => { vals[fd.key] = modal.values[fd.key]; });
    const res = this.modalOnSave ? this.modalOnSave(vals) : undefined;
    if (res !== false) this.closeModal();
  },

  /* ---------------- 归属成员辅助 ---------------- */
  ownerOptions() {
    const options = [{ value: '', label: '共同 / 未指定' }];
    (this.ledger.members || []).forEach(m => {
      options.push({ value: m.id, label: m.name || '未命名成员' });
    });
    return options;
  },

  ownerSelectField(value, label) {
    return selectField('ownerId', label || '归属成员', value || '', this.ownerOptions(), { full: true });
  },

  // 还款日：空 = 0（不提醒），有效 1-28，非法返回 -1
  parsePayDay(v) {
    const s = String(v == null ? '' : v).trim();
    if (!s) return 0;
    if (!/^\d+$/.test(s)) return -1;
    const n = Number(s);
    return (n >= 1 && n <= 28) ? n : -1;
  },

  openMembersModal() {
    const members = (this.ledger.members || []).map(m => ({
      id: m.id,
      name: m.name || '未命名成员',
      initial: (m.name || '成').trim().slice(0, 1),
    }));
    this.openModal({
      kind: 'members',
      title: '家庭成员',
      closeText: '关闭',
      members,
      note: members.length
        ? '成员用于给房贷、银行卡、投资与其他资产/负债/保单标记归属；删除成员不会删除其名下数据，只清空归属。在总览可按成员查看资产与负债汇总。'
        : '还没有家庭成员，点下方「＋ 添加成员」创建（如：爸爸、妈妈、孩子），再给各项资产标记归属。',
    });
  },

  /* ---------------- 批量导入（CSV / 表格） ---------------- */
  batchInstructions(kind) {
    if (kind === 'trades') {
      return '每行一笔交易，从 Excel / WPS 直接复制粘贴（Tab 分隔）或 CSV 都行。必填列：类型（买入/卖出）、代码或名称、日期（如 2026-12-20）、份额、成交价；手续费、备注可选。已有持仓直接按代码/名称匹配；找不到的代码会自动新建持仓——请填「品种」列（基金/股票），基金还可用「基金类别」列选 权益类/债券类（默认权益类）。卖出不能新建持仓，重复记录会自动跳过。';
    }
    if (kind === 'flows') {
      return '每行一笔资金变动。必填列：银行卡（账户名称或银行）、类型（存入/取出）、金额、月份（如 2026-12）；频率可填 一次性 / 每月 / 每3个月，留空按一次性。间隔月、结束月份、备注可选。同卡同金额同月份的重复记录会自动跳过。';
    }
    return '每行一张银行卡的最新真实余额。必填列：银行卡（账户名称或银行）、当前余额。导入后会把卡面余额校准为填入值：有历史记录时自动补一笔「余额校准」调整，不会删除原有流水；同名卡请填账户名称。';
  },

  openBatchLanding() {
    this.batchPlan = null;
    this.openModal({
      kind: 'batch',
      title: '批量导入（CSV / 表格）',
      closeText: '关闭',
      note: '用 CSV / 表格一次导入多条记录，支持从 Excel / WPS 直接复制粘贴，也支持选择聊天里的 .csv / .txt 文件。导入前会先预览校验，确认后才会写入，并自动保留本机快照。',
    });
  },

  openBatchForm(kind, text) {
    if (!B.TEMPLATES[kind]) return;
    this.batchPlan = null;
    this.openModal({
      kind: 'batchForm',
      title: B.KIND_TITLES[kind],
      batchKind: kind,
      text: text || '',
      placeholder: B.TEMPLATES[kind],
      closeText: '关闭',
      note: this.batchInstructions(kind),
    });
  },

  copyBatchTemplate() {
    const modal = this.data.modal;
    const kind = modal && modal.batchKind;
    if (!kind || !B.TEMPLATES[kind]) return;
    this.ensurePrivacy(() => {
      wx.setClipboardData({
        data: B.TEMPLATES[kind],
        success: () => this.toast('模板已复制，粘贴到表格里填好再贴回来'),
        fail: err => {
          if (P.isPrivacyError(err)) return;
          this.toast('复制失败');
        },
      });
    });
  },

  chooseBatchFile() {
    const modal = this.data.modal;
    const kind = modal && modal.batchKind ? modal.batchKind : 'trades';
    this.ensurePrivacy(() => {
      if (typeof wx.chooseMessageFile !== 'function') {
        this.toast('当前微信版本不支持选择文件，请复制表格内容粘贴');
        return;
      }
      wx.chooseMessageFile({
        count: 1,
        type: 'file',
        extension: ['csv', 'txt', 'tsv'],
        success: res => {
          const file = res.tempFiles && res.tempFiles[0];
          if (!file) return;
          let text = '';
          try {
            const fs = wx.getFileSystemManager();
            try {
              const buf = fs.readFileSync(file.path);
              text = B.decodeBytes(buf);
            } catch (e) {
              text = fs.readFileSync(file.path, 'utf8');
            }
          } catch (e) {
            this.toast('文件读取失败，请确认是 CSV / TXT');
            return;
          }
          if (!text || !text.trim()) { this.toast('文件内容为空'); return; }
          this.openBatchForm(kind, text);
          this.previewBatch(kind, text);
        },
        fail: err => {
          if (P.isPrivacyError(err)) return;
          this.toast('选择文件失败');
        },
      });
    });
  },

  previewBatch(kind, text) {
    const plan = B.prepare(kind, text, this.ledger);
    if (plan.fatal) {
      this.batchPlan = null;
      this.openModal({
        kind: 'batchPreview',
        title: '无法解析 · ' + (B.KIND_TITLES[kind] || '批量导入'),
        batchKind: kind,
        text,
        rows: [],
        canApply: false,
        note: plan.fatal,
        closeText: '关闭',
      });
      return;
    }
    this.batchPlan = plan;
    const shown = plan.rows.slice(0, 200);
    let note = `共 ${plan.rows.length} 行：可导入 ${plan.validCount}，重复跳过 ${plan.dupCount}，有问题 ${plan.errorCount}。`;
    if (plan.errorCount) note += '有问题的行不会导入，可点「返回修改」修正后再试。';
    if (plan.rows.length > shown.length) note += ` 仅显示前 ${shown.length} 行。`;
    this.openModal({
      kind: 'batchPreview',
      title: '预览 · ' + B.KIND_TITLES[kind],
      batchKind: kind,
      text,
      rows: shown,
      canApply: plan.validCount > 0,
      note,
      closeText: '关闭',
    });
  },

  openBatchPreview() {
    const modal = this.data.modal;
    if (!modal || modal.kind !== 'batchForm') return;
    const kind = modal.batchKind;
    const text = String(modal.text || '');
    if (!text.trim()) { this.toast('请先粘贴表格内容或选择文件'); return; }
    this.previewBatch(kind, text);
  },

  applyBatch() {
    const plan = this.batchPlan;
    if (!plan || !plan.validCount) { this.toast('没有可导入的记录'); return; }
    const kind = plan.kind;
    this.pushSnapshot('批量导入前');
    let res;
    try {
      res = B.apply(kind, plan, this.ledger);
    } catch (e) {
      this.toast('导入失败：' + ((e && e.message) || '数据异常'));
      return;
    }
    this.batchPlan = null;
    this.markMine();
    this.save();
    this.closeModal();
    this.ui.tab = kind === 'trades' ? 'invest' : 'cards';
    this.render();
    let msg;
    if (kind === 'balances') {
      msg = res.changed ? `已校准 ${res.changed} 张银行卡余额` : '余额无变化，未修改';
    } else {
      msg = `已导入 ${res.added} 条`;
      if (res.created) msg += `，新建持仓 ${res.created} 只`;
      if (plan.dupCount) msg += `，跳过重复 ${plan.dupCount} 条`;
      if (plan.errorCount) msg += `，忽略问题行 ${plan.errorCount} 条`;
    }
    this.toast(msg);
    if (kind === 'trades') {
      if (res.created) this.refreshAllInv(true);
      else this.autoRefreshInvest();
    }
  },

  openMemberForm(member) {
    const editing = !!member;
    this.openModal({
      title: editing ? '编辑成员' : '添加家庭成员',
      fields: [inputField('name', '成员称呼', editing ? member.name : '', { placeholder: '如：爸爸、妈妈' })],
    }, v => {
      const name = String(v.name || '').trim();
      if (!name) { this.toast('请输入成员称呼'); return false; }
      this.ledger.members = this.ledger.members || [];
      if (editing) {
        const target = this.ledger.members.find(x => x.id === member.id);
        if (!target) return false;
        target.name = name;
      } else {
        this.ledger.members.push({ id: uid(), name });
      }
      this.markMine();
      this.save();
      this.render();
      this.openMembersModal();
      this.toast(editing ? '已修改成员' : '已添加成员');
      return false;
    });
  },

  deleteMember(member) {
    const data = this.ledger;
    this.confirmModal(`确定删除成员「${member.name}」？其名下资产不会删除，只清空归属为「共同 / 未指定」。删除前会自动留存本机快照。`, () => {
      this.pushSnapshot('删除成员前');
      data.members = (data.members || []).filter(x => x.id !== member.id);
      const clear = list => (list || []).forEach(item => { if (item && item.ownerId === member.id) item.ownerId = ''; });
      clear(data.mortgages);
      clear(data.cards);
      clear(data.investments);
      clear(data.assets);
      clear(data.liabilities);
      clear(data.policies);
      this.settingsDraft = null;
      this.markMine();
      this.save();
      this.render();
      this.openMembersModal();
      this.toast('已删除成员');
    });
  },

  /* ---------------- 设置卡片 ---------------- */
  ensureSettingsDraft(m) {
    if (!this.settingsDraft || this.settingsDraft._mid !== m.id) {
      this.settingsDraft = {
        _mid: m.id,
        name: m.name || '',
        principal: String(num(m.principal)),
        annualRate: pct(m.annualRate),
        termYears: String(num(m.termYears)),
        startYM: m.startYM || CUR_YM,
        method: m.method === 'equal' ? 'equal' : 'annuity',
        ownerId: m.ownerId || '',
        payDay: m.payDay ? String(m.payDay) : '',
      };
    }
  },

  settingsVM() {
    const d = this.settingsDraft;
    const idx = d.method === 'equal' ? 1 : 0;
    const ownerOptions = this.ownerOptions();
    let ownerIndex = ownerOptions.findIndex(o => o.value === (d.ownerId || ''));
    if (ownerIndex < 0) ownerIndex = 0;
    return {
      name: d.name,
      principal: d.principal,
      annualRate: d.annualRate,
      termYears: d.termYears,
      startYM: d.startYM,
      methodIndex: idx,
      methodLabel: METHOD_OPTIONS[idx].label,
      ownerOptions,
      ownerIndex,
      ownerLabel: ownerOptions[ownerIndex].label,
      payDay: d.payDay,
    };
  },

  onSettingsInput(e) {
    if (!this.settingsDraft) return;
    this.settingsDraft[e.currentTarget.dataset.key] = e.detail.value;
  },

  onSettingsOwnerPicker(e) {
    if (!this.settingsDraft) return;
    const options = this.ownerOptions();
    const idx = Number(e.detail.value);
    const opt = options[idx] || options[0];
    this.settingsDraft.ownerId = opt.value;
    this.setData({
      'mortgage.settings.ownerIndex': idx,
      'mortgage.settings.ownerLabel': opt.label,
    });
  },

  onSettingsMonthPicker(e) {
    if (!this.settingsDraft) return;
    const v = e.detail.value;
    this.settingsDraft.startYM = v;
    this.setData({ 'mortgage.settings.startYM': v });
  },

  onSettingsMethodPicker(e) {
    if (!this.settingsDraft) return;
    const idx = Number(e.detail.value);
    const opt = METHOD_OPTIONS[idx] || METHOD_OPTIONS[0];
    this.settingsDraft.method = opt.value;
    this.setData({
      'mortgage.settings.methodIndex': idx,
      'mortgage.settings.methodLabel': opt.label,
    });
  },

  /* ---------------- 渲染 ---------------- */
  currentMortgage() {
    const list = this.ledger.mortgages || [];
    if (!list.length) return null;
    let m = list.find(x => x.id === this.ui.mortgageId);
    if (!m) { m = list[0]; this.ui.mortgageId = m.id; }
    return m;
  },

  render() {
    const ui = this.ui;
    const head = PAGE_HEADS[ui.tab] || PAGE_HEADS.overview;
    const patch = {
      tab: ui.tab,
      pageTitle: head.title,
      pageSub: head.sub,
      curYM: CUR_YM,
      banners: V.buildBanners(this.ledger),
    };
    if (ui.tab === 'overview') {
      patch.overview = V.buildOverview(this.ledger);
    } else if (ui.tab === 'mortgage') {
      const m = this.currentMortgage();
      let settings = null;
      if (m && !ui.collapseSettings) {
        this.ensureSettingsDraft(m);
        settings = this.settingsVM();
      }
      patch.mortgage = V.buildMortgage(this.ledger, ui, m, settings);
    } else if (ui.tab === 'cards') {
      patch.cards = V.buildCards(this.ledger, ui);
    } else if (ui.tab === 'extra') {
      patch.extra = V.buildExtra(this.ledger);
    } else {
      patch.invest = V.buildInvest(this.ledger);
    }
    this.setData(patch);
  },

  onTab(e) {
    const tab = e.currentTarget.dataset.tab;
    if (!tab) return;
    this.ui.tab = tab;
    this.render();
    if (tab === 'invest') this.autoRefreshInvest();
  },

  /* ---------------- 行情查询与刷新 ---------------- */
  lookupInvQuote(forceName) {
    const modal = this.data.modal;
    if (!modal) return;
    const values = modal.values || {};
    const code = String(values.code || '').trim();
    if (!code) { this.toast('请先填代码'); return; }
    const inv = { type: values.type === 'stock' ? 'stock' : 'fund', code };
    this.toast('正在查询 ' + code + '…');
    Q.fetchQuote(inv).then(q => {
      if (!this.data.modal || this.data.modal.kind !== 'form') return;
      this.fillInvQuote(q, !!forceName);
      this.toast('已带入 ' + (q.name || code) + ' · ¥' + fmtUnit(q.price) + (q.date ? ' · ' + q.date : ''));
    }).catch(err => {
      this.toast('查询失败：' + ((err && err.message) || '无数据') + '，请手动填写');
    });
  },

  fillInvQuote(q, forceName) {
    const modal = this.data.modal;
    if (!modal) return;
    const values = Object.assign({}, modal.values);
    const fields = modal.fields.map(fd => {
      const copy = Object.assign({}, fd);
      if (fd.key === 'name' && q.name && (forceName || !String(values.name || '').trim())) {
        values.name = q.name;
        copy.value = q.name;
        copy.display = q.name;
      }
      if (fd.key === 'price' && q.price > 0) {
        values.price = String(q.price);
        copy.value = values.price;
        copy.display = values.price;
      }
      if (fd.key === 'prevPrice' && q.prev > 0) {
        values.prevPrice = String(q.prev);
        copy.value = values.prevPrice;
        copy.display = values.prevPrice;
      }
      if (fd.key === 'priceDate' && q.date) {
        values.priceDate = q.date;
        copy.display = q.date;
        copy.pickerValue = q.date;
      }
      if (fd.kind === 'input') copy.value = values[fd.key] != null ? values[fd.key] : '';
      return copy;
    });
    this.setData({ modal: Object.assign({}, modal, { fields, values }) });
  },

  refreshOne(inv) {
    return Q.fetchQuote(inv).then(q => {
      inv.price = q.price;
      if (q.date) inv.priceDate = q.date;
      if (q.prev > 0) inv.prevPrice = q.prev;
      if (q.name && (!inv.name || inv.name === inv.code)) inv.name = q.name;
      return { ok: true, price: q.price, date: q.date, name: q.name || '' };
    }).catch(err => ({ ok: false, msg: (err && err.message) || '获取失败' }));
  },

  refreshInv(id) {
    const inv = (this.ledger.investments || []).find(x => x.id === id);
    if (!inv) return;
    this.toast('正在获取行情…');
    this.refreshOne(inv).then(r => {
      if (r.ok) {
        this.markMine();
        this.save();
        this.render();
        this.toast('已更新 ¥' + fmt(r.price) + (r.date ? ' · ' + r.date : ''));
      } else {
        this.toast('获取失败：' + r.msg + '，请手动更新');
      }
    });
  },

  refreshAllInv(silent) {
    const list = this.ledger.investments || [];
    if (!list.length) {
      if (!silent) this.toast('还没有持仓');
      return Promise.resolve();
    }
    if (!silent) this.toast('正在获取 ' + list.length + ' 只行情…');
    return Promise.all(list.map(inv => this.refreshOne(inv))).then(results => {
      const ok = results.filter(r => r.ok).length;
      const fail = results.length - ok;
      const firstFail = results.find(r => !r.ok);
      if (ok) { this.markMine(); this.save(); }
      this.render();
      if (!silent) {
        this.toast(fail
          ? '已更新 ' + ok + ' 只，' + fail + ' 只失败：' + (firstFail ? firstFail.msg : '未知错误')
          : '已更新 ' + ok + ' 只');
      }
    });
  },

  autoRefreshInvest() {
    if (this.autoRefreshing || !(this.ledger.investments || []).length) return;
    if (Date.now() - this.lastAutoRefreshAt < 30000) return;
    this.lastAutoRefreshAt = Date.now();
    this.autoRefreshing = true;
    this.refreshAllInv(true).then(() => { this.autoRefreshing = false; });
  },

  /* ---------------- 备份导出 / 导入 ---------------- */
  writeBackupFile(json, fileName, okMsg) {
    const finish = msg => {
      this.ledger.lastExport = Date.now();
      this.ledger.remindLater = 0;
      this.save();
      this.closeModal();
      this.render();
      this.toast(msg || okMsg || '已导出');
    };
    const copyFallback = () => {
      this.ensurePrivacy(() => {
        wx.setClipboardData({
          data: json,
          success: () => finish('备份内容已复制到剪贴板'),
          fail: err => {
            if (P.isPrivacyError(err)) return;
            this.toast('导出失败');
          },
        });
      });
    };
    try {
      const fs = wx.getFileSystemManager();
      const filePath = `${wx.env.USER_DATA_PATH}/${fileName}`;
      fs.writeFileSync(filePath, json, 'utf8');
      if (typeof wx.shareFileMessage === 'function') {
        wx.shareFileMessage({
          filePath,
          fileName,
          success: () => finish(okMsg),
          fail: err => {
            if (err && /cancel/i.test(String(err.errMsg || ''))) return;
            copyFallback();
          },
        });
      } else {
        copyFallback();
      }
    } catch (e) {
      copyFallback();
    }
  },

  exportJson() {
    const json = JSON.stringify(this.ledger, null, 2);
    this.writeBackupFile(json, '家有账簿备份-' + CUR_YM + '.json', '已导出');
  },

  exportEncrypted() {
    wx.showModal({
      title: '导出加密备份',
      editable: true,
      placeholderText: '设置备份密码（至少 6 位）',
      confirmText: '加密导出',
      confirmColor: '#1B2B4A',
      success: res => {
        if (!res.confirm) return;
        const pwd = String(res.content || '');
        if (pwd.length < 6) { this.toast('密码至少 6 位'); return; }
        this.toast('正在加密备份…');
        setTimeout(() => {
          let text;
          try {
            text = S.encryptBackup(JSON.stringify(this.ledger), pwd);
          } catch (e) {
            this.toast('加密失败：' + ((e && e.message) || '未知错误'));
            return;
          }
          this.writeBackupFile(text, '家有账簿加密备份-' + CUR_YM + '.qdbak', '已导出加密备份');
        }, 30);
      },
    });
  },

  importJson() {
    this.ensurePrivacy(() => {
      if (typeof wx.chooseMessageFile !== 'function') {
        this.toast('当前微信版本不支持选择文件，请用剪贴板导入');
        return;
      }
      wx.chooseMessageFile({
        count: 1,
        type: 'file',
        extension: ['json', 'qdbak'],
        success: res => {
          const file = res.tempFiles && res.tempFiles[0];
          if (!file) return;
          try {
            const content = wx.getFileSystemManager().readFileSync(file.path, 'utf8');
            this.handleImportText(content);
          } catch (e) {
            this.toast('文件读取失败');
          }
        },
        fail: err => {
          if (P.isPrivacyError(err)) return;
          this.toast('选择文件失败');
        },
      });
    });
  },

  importClipboard() {
    this.ensurePrivacy(() => {
      wx.getClipboardData({
        success: res => this.handleImportText(res.data),
        fail: err => {
          if (P.isPrivacyError(err)) return;
          this.toast('读取剪贴板失败');
        },
      });
    });
  },

  // 统一入口：普通 JSON 备份 / 密码加密备份
  handleImportText(text) {
    let parsed;
    try {
      parsed = JSON.parse(String(text == null ? '' : text).trim());
    } catch (e) {
      this.toast('文件格式不正确');
      return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      this.toast('文件格式不正确');
      return;
    }
    if (S.isEncryptedBackup(parsed)) {
      this.decryptBackupFlow(parsed);
      return;
    }
    this.confirmImport(parsed);
  },

  decryptBackupFlow(payload) {
    wx.showModal({
      title: '导入加密备份',
      editable: true,
      placeholderText: '输入备份密码',
      confirmText: '解密',
      confirmColor: '#1B2B4A',
      success: res => {
        if (!res.confirm) return;
        const pwd = String(res.content || '');
        if (!pwd) { this.toast('请输入密码'); return; }
        this.toast('正在解密…');
        setTimeout(() => {
          try {
            const text = S.decryptBackup(payload, pwd);
            const d = JSON.parse(text);
            if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('备份内容格式不正确');
            this.confirmImport(d);
          } catch (e) {
            this.toast((e && e.message) || '密码错误或文件损坏');
          }
        }, 30);
      },
    });
  },

  confirmImport(d) {
    const n = arr => (Array.isArray(arr) ? arr.length : 0);
    const extraCount = n(d.assets) + n(d.liabilities) + n(d.policies);
    const summary = `房贷 ${n(d.mortgages)} 套 · 银行卡 ${n(d.cards)} 张 · 持仓 ${n(d.investments)} 条` +
      (extraCount ? ` · 家底 ${extraCount} 项` : '') + (n(d.members) ? ` · 成员 ${n(d.members)} 位` : '');
    const currentCount = n(this.ledger.mortgages) + n(this.ledger.cards) + n(this.ledger.investments);
    this.confirmModal(
      `将导入：${summary}。${currentCount > 0 ? '当前数据会先自动存入本机快照，可在「设置与数据 → 恢复上次快照」找回。' : ''}`,
      () => this.applyImport(d)
    );
  },

  applyImport(d) {
    try {
      const copy = JSON.parse(JSON.stringify(d));
      E.normalizeDataShape(copy);
      this.pushSnapshot('导入前');
      this.ledger = copy;
      this.ui.mortgageId = null;
      this.settingsDraft = null;
      this.save();
      this.closeModal();
      this.render();
      this.toast('导入成功，原数据已存快照');
    } catch (e) {
      this.toast('文件格式不正确');
    }
  },

  /* ---------------- 交互总入口 ---------------- */
  onAction(e) {
    const ds = e.currentTarget.dataset || {};
    const a = ds.action;
    const id = ds.id;
    const fid = ds.fid;
    if (!a) return;
    const data = this.ledger;
    const ui = this.ui;

    if (a === 'close-modal') { this.closeModal(); return; }
    if (a === 'lookup-inv') { this.lookupInvQuote(true); return; }
    if (a === 'toggle-schedule') { ui.showAll = !ui.showAll; this.render(); return; }
    if (a === 'toggle-card-table') { ui.cardShowAll = !ui.cardShowAll; this.render(); return; }
    if (a === 'toggle-settings') {
      ui.collapseSettings = !ui.collapseSettings;
      this.settingsDraft = null;
      this.render();
      return;
    }
    if (a === 'help') {
      this.openModal({ kind: 'help', title: '计算规则说明', closeText: '知道了' });
      return;
    }
    if (a === 'clear-all') {
      this.confirmModal('确定清空所有数据？清空前会自动保留一份本机快照，可在「设置与数据 → 恢复上次快照」找回。', () => {
        this.pushSnapshot('清空前');
        this.ledger = {
          version: E.DATA_VERSION, demo: false, members: [],
          mortgages: [], cards: [], investments: [],
          assets: [], liabilities: [], policies: [],
        };
        ui.mortgageId = null;
        this.settingsDraft = null;
        this.save();
        this.closeModal();
        ui.tab = 'mortgage';
        this.render();
        this.toast('已清空');
      });
      return;
    }
    if (a === 'settings') {
      const snaps = this.loadSnapshots();
      const latest = snaps.length ? snaps[snaps.length - 1] : null;
      this.openModal({
        kind: 'settings',
        title: '设置与数据',
        closeText: '关闭',
        note: '所有数据仅保存在本机小程序，不会上传。换手机或删除小程序前请先导出备份。导入、清空与删除前会自动留存本机快照；加密备份请牢记密码，忘记密码无法恢复。',
        hasSnapshot: !!latest,
        snapshotText: latest ? `最近快照：${F.fmtDateTime(latest.at)}（${latest.reason}）` : '',
      });
      return;
    }
    if (a === 'batch-import') { this.openBatchLanding(); return; }
    if (a === 'batch-kind') { this.openBatchForm(ds.batchkind); return; }
    if (a === 'batch-file') { this.chooseBatchFile(); return; }
    if (a === 'batch-copy-template') { this.copyBatchTemplate(); return; }
    if (a === 'batch-preview') { this.openBatchPreview(); return; }
    if (a === 'batch-edit') {
      const m = this.data.modal;
      if (m && m.batchKind) this.openBatchForm(m.batchKind, m.text || '');
      return;
    }
    if (a === 'batch-apply') { this.applyBatch(); return; }
    if (a === 'export-json') { this.exportJson(); return; }
    if (a === 'export-encrypted') { this.exportEncrypted(); return; }
    if (a === 'remind-later') {
      this.ledger.remindLater = Date.now();
      this.save();
      this.render();
      return;
    }
    if (a === 'import-json') { this.importJson(); return; }
    if (a === 'import-clipboard') { this.importClipboard(); return; }
    if (a === 'restore-snapshot') {
      const snaps = this.loadSnapshots();
      const latest = snaps.length ? snaps[snaps.length - 1] : null;
      if (!latest) { this.toast('没有可恢复的快照'); return; }
      this.confirmModal(`恢复 ${F.fmtDateTime(latest.at)} 的快照（${latest.reason}）？当前数据会先另存为快照。`, () => this.restoreLatestSnapshot());
      return;
    }
    if (a === 'select-mortgage') {
      ui.mortgageId = id;
      ui.showAll = false;
      ui.collapseSettings = true;
      this.settingsDraft = null;
      this.render();
      return;
    }

    /* ---------- 家庭成员 ---------- */
    if (a === 'manage-members') { this.openMembersModal(); return; }
    if (a === 'add-member') { this.openMemberForm(null); return; }
    if (a === 'edit-member') {
      const member = (data.members || []).find(x => x.id === id);
      if (!member) return;
      this.openMemberForm(member);
      return;
    }
    if (a === 'del-member') {
      const member = (data.members || []).find(x => x.id === id);
      if (!member) return;
      this.deleteMember(member);
      return;
    }

    /* ---------- 家底：其他资产 ---------- */
    if (a === 'add-asset' || a === 'edit-asset') {
      const old = a === 'edit-asset' ? (data.assets || []).find(x => x.id === id) : null;
      if (a === 'edit-asset' && !old) return;
      this.openModal({
        title: old ? '编辑其他资产' : '添加其他资产',
        fields: [
          inputField('name', '资产名称', old ? old.name : '', { placeholder: '如：自住房产、公积金账户' }),
          selectField('category', '资产类型', old ? (old.category || '其他') : '房产市值', ASSET_CATEGORY_OPTIONS, { full: true }),
          inputField('value', '当前估值（元）', old ? String(num(old.value)) : '', { numeric: true }),
          this.ownerSelectField(old ? (old.ownerId || '') : '', '归属成员'),
          inputField('note', '备注（可选）', old ? (old.note || '') : ''),
        ],
        note: '其他资产会计入总资产与净资产；同一项资产只填当前估值，后续变动请直接编辑估值。',
      }, v => {
        if (dec(v.value) <= 0) { this.toast('估值需大于 0'); return false; }
        const item = {
          id: old ? old.id : uid(),
          name: String(v.name || '').trim() || '未命名资产',
          category: v.category || '其他',
          value: dec(v.value),
          ownerId: v.ownerId || '',
          note: v.note || '',
        };
        data.assets = data.assets || [];
        if (old) data.assets[data.assets.indexOf(old)] = item;
        else data.assets.push(item);
        this.markMine();
        this.save();
        this.render();
        this.toast(old ? '已修改' : '已添加其他资产');
        return true;
      });
      return;
    }
    if (a === 'del-asset') {
      this.confirmModal('确定删除这项其他资产？删除前会自动留存本机快照。', () => {
        this.pushSnapshot('删除其他资产前');
        data.assets = (data.assets || []).filter(x => x.id !== id);
        this.markMine();
        this.save();
        this.render();
        this.toast('已删除');
      });
      return;
    }

    /* ---------- 家底：其他负债 ---------- */
    if (a === 'add-liability' || a === 'edit-liability') {
      const old = a === 'edit-liability' ? (data.liabilities || []).find(x => x.id === id) : null;
      if (a === 'edit-liability' && !old) return;
      this.openModal({
        title: old ? '编辑其他负债' : '添加其他负债',
        fields: [
          inputField('name', '负债名称', old ? old.name : '', { placeholder: '如：招行信用卡、车贷' }),
          selectField('category', '负债类型', old ? (old.category || '其他') : '信用卡', LIABILITY_CATEGORY_OPTIONS, { full: true }),
          inputField('balance', '当前未还余额（元）', old ? String(num(old.balance)) : '', { numeric: true }),
          inputField('repayDay', '每月还款日（1-28）', old && old.repayDay ? String(old.repayDay) : '', { integer: true, placeholder: '如 8，留空则不提醒' }),
          this.ownerSelectField(old ? (old.ownerId || '') : '', '归属成员'),
          inputField('note', '备注（可选）', old ? (old.note || '') : ''),
        ],
        note: '其他负债会计入总负债与净资产；设置了每月还款日会在「总览 → 近期提醒」中显示。试算月供请使用「房贷」页。',
      }, v => {
        if (dec(v.balance) <= 0) { this.toast('余额需大于 0'); return false; }
        const repayDay = this.parsePayDay(v.repayDay);
        if (repayDay < 0) { this.toast('还款日需为 1-28 的整数'); return false; }
        const item = {
          id: old ? old.id : uid(),
          name: String(v.name || '').trim() || '未命名负债',
          category: v.category || '其他',
          balance: dec(v.balance),
          repayDay,
          ownerId: v.ownerId || '',
          note: v.note || '',
        };
        data.liabilities = data.liabilities || [];
        if (old) data.liabilities[data.liabilities.indexOf(old)] = item;
        else data.liabilities.push(item);
        this.markMine();
        this.save();
        this.render();
        this.toast(old ? '已修改' : '已添加其他负债');
        return true;
      });
      return;
    }
    if (a === 'del-liability') {
      this.confirmModal('确定删除这项其他负债？删除前会自动留存本机快照。', () => {
        this.pushSnapshot('删除其他负债前');
        data.liabilities = (data.liabilities || []).filter(x => x.id !== id);
        this.markMine();
        this.save();
        this.render();
        this.toast('已删除');
      });
      return;
    }

    /* ---------- 家底：保险保单 ---------- */
    if (a === 'add-policy' || a === 'edit-policy') {
      const old = a === 'edit-policy' ? (data.policies || []).find(x => x.id === id) : null;
      if (a === 'edit-policy' && !old) return;
      this.openModal({
        title: old ? '编辑保单' : '添加保单',
        fields: [
          inputField('name', '保单 / 产品名称', old ? old.name : '', { placeholder: '如：XX 重疾险' }),
          selectField('category', '险种', old ? (old.category || '其他') : '重疾险', POLICY_CATEGORY_OPTIONS, { full: true }),
          inputField('insured', '被保人', old ? (old.insured || '') : '', { placeholder: '如：本人、配偶、孩子' }),
          this.ownerSelectField(old ? (old.ownerId || '') : '', '投保人 / 归属成员'),
          inputField('coverage', '保额（元，可选）', old ? String(num(old.coverage)) : '', { numeric: true }),
          inputField('premium', '每期保费（元）', old ? String(num(old.premium)) : '', { numeric: true }),
          selectField('payFreq', '缴费频率', old ? (old.payFreq === 'month' ? 'month' : 'year') : 'year', POLICY_FREQ_OPTIONS, { full: true }),
          dateField('nextPayDate', '下次缴费日（可选）', old ? (old.nextPayDate || '') : '', 'day', { allowEmpty: true }),
          dateField('expireDate', '保障到期日（可选）', old ? (old.expireDate || '') : '', 'day', { allowEmpty: true }),
          inputField('cashValue', '现金价值（元，可选）', old ? String(num(old.cashValue)) : '', { numeric: true }),
          inputField('note', '备注（可选）', old ? (old.note || '') : ''),
        ],
        note: '现金价值会计入总资产，年缴保费 ÷ 12 计入月度净现金流；下次缴费日与到期日会进入「近期提醒」。消费型保险现金价值通常为 0。',
      }, v => {
        const coverage = dec(v.coverage), premium = dec(v.premium), cashValue = dec(v.cashValue);
        if (coverage < 0 || premium < 0 || cashValue < 0) { this.toast('金额不能为负数'); return false; }
        const item = {
          id: old ? old.id : uid(),
          name: String(v.name || '').trim() || '未命名保单',
          category: v.category || '其他',
          insured: String(v.insured || '').trim(),
          ownerId: v.ownerId || '',
          coverage,
          premium,
          payFreq: v.payFreq === 'month' ? 'month' : 'year',
          nextPayDate: v.nextPayDate || '',
          expireDate: v.expireDate || '',
          cashValue,
          note: v.note || '',
        };
        data.policies = data.policies || [];
        if (old) data.policies[data.policies.indexOf(old)] = item;
        else data.policies.push(item);
        this.markMine();
        this.save();
        this.render();
        this.toast(old ? '已修改' : '已添加保单');
        return true;
      });
      return;
    }
    if (a === 'del-policy') {
      this.confirmModal('确定删除这份保单？删除前会自动留存本机快照。', () => {
        this.pushSnapshot('删除保单前');
        data.policies = (data.policies || []).filter(x => x.id !== id);
        this.markMine();
        this.save();
        this.render();
        this.toast('已删除');
      });
      return;
    }

    /* ---------- 房贷 ---------- */
    if (a === 'add-mortgage') {
      this.openModal({
        title: '添加房贷',
        fields: [
          inputField('name', '贷款名称', '我的房贷'),
          inputField('principal', '贷款总额（元）', '1000000', { numeric: true }),
          inputField('annualRate', '初始年利率（%）', '3.1', { numeric: true }),
          inputField('termYears', '贷款年限（年）', '30', { integer: true }),
          dateField('startYM', '放款月份', CUR_YM, 'month'),
          selectField('method', '还款方式', 'annuity', [
            { value: 'annuity', label: '等额本息' },
            { value: 'equal', label: '等额本金' },
          ], { full: true }),
          this.ownerSelectField('', '归属成员'),
          inputField('payDay', '每月还款日（1-28）', '', { integer: true, placeholder: '如 15，留空则不提醒' }),
        ],
      }, v => {
        if (dec(v.principal) <= 0 || num(v.termYears) <= 0) { this.toast('金额和年限需大于 0'); return false; }
        const payDay = this.parsePayDay(v.payDay);
        if (payDay < 0) { this.toast('还款日需为 1-28 的整数'); return false; }
        const nm = {
          id: uid(),
          name: v.name || '我的房贷',
          principal: dec(v.principal),
          annualRate: normRate(dec(v.annualRate) / 100),
          startYM: v.startYM || CUR_YM,
          termYears: num(v.termYears),
          method: v.method === 'equal' ? 'equal' : 'annuity',
          ownerId: v.ownerId || '',
          payDay,
          events: [],
        };
        data.mortgages = data.mortgages || [];
        data.mortgages.push(nm);
        ui.mortgageId = nm.id;
        this.markMine();
        this.save();
        this.render();
        this.toast('已添加，可继续添加下一套');
        return true;
      });
      return;
    }
    if (a === 'save-mortgage') {
      const m = this.currentMortgage();
      const d = this.settingsDraft;
      if (!m || !d) return;
      if (dec(d.principal) <= 0 || num(d.termYears) <= 0) { this.toast('金额和年限需大于 0'); return; }
      const payDay = this.parsePayDay(d.payDay);
      if (payDay < 0) { this.toast('还款日需为 1-28 的整数'); return; }
      Object.assign(m, {
        name: d.name || '我的房贷',
        principal: dec(d.principal),
        annualRate: normRate(dec(d.annualRate) / 100),
        startYM: d.startYM || CUR_YM,
        termYears: num(d.termYears),
        method: d.method === 'equal' ? 'equal' : 'annuity',
        ownerId: d.ownerId || '',
        payDay,
      });
      this.settingsDraft = null;
      this.markMine();
      this.save();
      this.render();
      this.toast('已保存');
      return;
    }
    if (a === 'del-mortgage') {
      const m = this.currentMortgage();
      if (!m) return;
      this.confirmModal('确定删除「' + m.name + '」这套房贷？删除前会自动留存本机快照，可在「设置与数据」恢复。', () => {
        this.pushSnapshot('删除房贷前');
        data.mortgages = data.mortgages.filter(x => x.id !== m.id);
        ui.mortgageId = data.mortgages.length ? data.mortgages[0].id : null;
        this.settingsDraft = null;
        this.markMine();
        this.save();
        this.render();
        this.toast('已删除');
      });
      return;
    }
    if (a === 'add-rate' || a === 'edit-rate') {
      const m = this.currentMortgage();
      if (!m) return;
      const editing = a === 'edit-rate';
      const old = editing ? m.events.find(x => x.id === id) : null;
      if (editing && !old) return;
      this.openModal({
        title: (editing ? '编辑利率变更 · ' : '修改利率 · ') + m.name,
        fields: [
          dateField('ym', '生效月份', old ? old.ym : CUR_YM, 'month'),
          inputField('rate', '新的年利率（%）', old ? pct(old.rate) : pct(m.annualRate), { numeric: true }),
        ],
        note: `生效月份可选过去的任意月份（2000 年以后）。从该月起按新利率重算月供，之前的还款记录保持不变。仅影响「${m.name}」这套房贷。`,
      }, v => {
        if (!v.ym) { this.toast('请选择生效月份'); return false; }
        const item = { id: old ? old.id : uid(), type: 'rate', ym: v.ym, rate: normRate(dec(v.rate) / 100) };
        if (old) m.events[m.events.indexOf(old)] = item;
        else m.events.push(item);
        m.events.sort((x, y) => x.ym.localeCompare(y.ym));
        this.markMine();
        this.save();
        this.render();
        this.toast(editing ? '已修改利率记录' : '利率已更新');
        return true;
      });
      return;
    }
    if (a === 'add-prepay' || a === 'edit-prepay') {
      const m = this.currentMortgage();
      if (!m) return;
      const editing = a === 'edit-prepay';
      const old = editing ? m.events.find(x => x.id === id) : null;
      if (editing && !old) return;
      const s = E.mortgageStatus(m);
      this.openModal({
        title: (editing ? '编辑提前还款 · ' : '提前还款 · ') + m.name,
        fields: [
          dateField('ym', '还款月份', old ? old.ym : CUR_YM, 'month'),
          inputField('amount', '提前还款金额（元）', old ? String(Math.round(old.amount)) : String(Math.round(Math.min(100000, s.remainPrincipal))), { numeric: true }),
          selectField('mode', '还款方式', (!old || old.mode === 'shorten') ? 'shorten' : 'reduce', PREPAY_MODE_OPTIONS, { full: true }),
        ],
        note: `「${m.name}」当前剩余本金约 ¥${fmt0(s.remainPrincipal)}。提前还款按当月月初生效计算。`,
      }, v => {
        if (!v.ym) { this.toast('请选择还款月份'); return false; }
        if (dec(v.amount) <= 0) { this.toast('金额需大于 0'); return false; }
        const item = { id: old ? old.id : uid(), type: 'prepay', ym: v.ym, amount: dec(v.amount), mode: v.mode === 'reduce' ? 'reduce' : 'shorten' };
        if (old) m.events[m.events.indexOf(old)] = item;
        else m.events.push(item);
        m.events.sort((x, y) => x.ym.localeCompare(y.ym));
        this.markMine();
        this.save();
        this.render();
        this.toast(editing ? '已修改提前还款' : '已记录提前还款');
        return true;
      });
      return;
    }
    if (a === 'del-event') {
      const m = this.currentMortgage();
      if (!m) return;
      this.pushSnapshot('删除房贷记录前');
      m.events = m.events.filter(x => x.id !== id);
      this.markMine();
      this.save();
      this.render();
      this.toast('已删除记录');
      return;
    }

    /* ---------- 银行卡 ---------- */
    if (a === 'add-card' || a === 'edit-card') {
      const card = a === 'edit-card' ? (data.cards.find(x => x.id === id) || {}) : {};
      const editCur = a === 'edit-card' ? E.cardCurrent(data.cards.find(x => x.id === id) || card) : 0;
      this.openModal({
        title: a === 'edit-card' ? '编辑银行卡' : '添加银行卡',
        fields: [
          inputField('name', '账户名称', card.name || ''),
          inputField('bank', '银行', card.bank || ''),
          inputField('balance', '基准余额（元）', card.balance != null ? String(card.balance) : '0', { numeric: true }),
          inputField('annualRate', '年利率（%）', card.annualRate != null ? pct(card.annualRate) : '0.2', { numeric: true }),
          this.ownerSelectField(card.ownerId || '', '归属成员'),
        ],
        note: `基准余额是开始记账时的金额。已设置的资金变动会自动累加到当前余额，不用手动改这里。${a === 'edit-card' ? `当前余额约 ¥${fmt0(editCur)}。` : ''}`,
      }, v => {
        const item = {
          id: card.id || uid(),
          name: v.name || '未命名账户',
          bank: v.bank || '',
          balance: dec(v.balance),
          annualRate: normRate(dec(v.annualRate) / 100),
          ownerId: v.ownerId || '',
          flows: card.flows || [],
          rateEvents: card.rateEvents || [],
        };
        if (a === 'edit-card') {
          const i = data.cards.findIndex(x => x.id === id);
          if (i >= 0) data.cards[i] = item;
        } else {
          data.cards.push(item);
        }
        this.markMine();
        this.save();
        this.render();
        this.toast('已保存');
        return true;
      });
      return;
    }
    if (a === 'del-card') {
      this.confirmModal('确定删除这张银行卡？删除前会自动留存本机快照，可在「设置与数据」恢复。', () => {
        this.pushSnapshot('删除银行卡前');
        data.cards = data.cards.filter(x => x.id !== id);
        this.markMine();
        this.save();
        this.render();
        this.toast('已删除');
      });
      return;
    }
    if (a === 'add-flow' || a === 'edit-flow') {
      const card = data.cards.find(x => x.id === id);
      if (!card) return;
      const old = a === 'edit-flow' ? (card.flows || []).find(x => x.id === fid) : null;
      if (a === 'edit-flow' && !old) return;
      const isOnce = old ? old.mode === 'once' : false;
      const everyN = old ? num(old.everyN) || 1 : 1;
      this.openModal({
        title: old ? '编辑资金变动' : '添加资金变动',
        fields: [
          selectField('type', '类型', old && old.type === 'out' ? 'out' : 'in', FLOW_TYPE_OPTIONS, { full: true }),
          inputField('amount', '金额（元）', old ? String(num(old.amount)) : '1000', { numeric: true }),
          selectField('mode', '频率', isOnce ? 'once' : 'every', FLOW_MODE_OPTIONS, { full: true }),
          inputField('everyN', '每隔几个月', String(everyN), { integer: true }),
          dateField('startYM', '起始月份', old ? old.startYM : CUR_YM, 'month'),
          dateField('endYM', '结束月份（可选）', old && old.endYM ? old.endYM : '', 'month', { allowEmpty: true }),
        ],
        note: '起始月份早于当前月的部分会自动累加到当前余额；结束月份留空表示一直持续。每月 1 日生效。',
      }, v => {
        if (dec(v.amount) <= 0) { this.toast('金额需大于 0'); return false; }
        if (v.mode === 'every' && num(v.everyN) < 1) { this.toast('间隔需至少 1 个月'); return false; }
        const item = {
          id: old ? old.id : uid(),
          type: v.type === 'out' ? 'out' : 'in',
          amount: dec(v.amount),
          mode: v.mode === 'once' ? 'once' : 'every',
          everyN: v.mode === 'once' ? 1 : Math.max(1, Math.round(num(v.everyN))),
          startYM: v.startYM || CUR_YM,
          endYM: v.endYM || '',
          note: old && old.note ? old.note : '',
        };
        card.flows = card.flows || [];
        if (old) card.flows[card.flows.indexOf(old)] = item;
        else card.flows.push(item);
        card.flows.sort((x, y) => x.startYM.localeCompare(y.startYM));
        this.markMine();
        this.save();
        this.render();
        this.toast(old ? '已修改' : '已添加资金变动');
        return true;
      });
      return;
    }
    if (a === 'del-flow') {
      const card = data.cards.find(x => x.id === id);
      if (!card) return;
      this.pushSnapshot('删除资金变动前');
      card.flows = (card.flows || []).filter(x => x.id !== fid);
      this.markMine();
      this.save();
      this.render();
      this.toast('已删除变动');
      return;
    }
    if (a === 'add-card-rate' || a === 'edit-card-rate') {
      const card = data.cards.find(x => x.id === id);
      if (!card) return;
      const old = a === 'edit-card-rate' ? (card.rateEvents || []).find(x => x.id === fid) : null;
      if (a === 'edit-card-rate' && !old) return;
      this.openModal({
        title: '调整利率',
        fields: [
          dateField('ym', '生效月份', old ? old.ym : CUR_YM, 'month'),
          inputField('rate', '新的年利率（%）', old ? pct(old.rate) : pct(E.rateAt(card, CUR_YM)), { numeric: true }),
        ],
        note: `从生效月份起按新利率计息，之前月份不受影响；历史利息会按新利率重新计算并影响当前余额。当前利率 ${pct(E.rateAt(card, CUR_YM))}%。`,
      }, v => {
        if (!v.ym) { this.toast('请选择生效月份'); return false; }
        card.rateEvents = card.rateEvents || [];
        const item = { id: old ? old.id : uid(), ym: v.ym, rate: normRate(dec(v.rate) / 100) };
        if (old) card.rateEvents[card.rateEvents.indexOf(old)] = item;
        else card.rateEvents.push(item);
        card.rateEvents.sort((x, y) => x.ym.localeCompare(y.ym));
        this.markMine();
        this.save();
        this.render();
        this.toast(old ? '利率已修改' : '利率已调整');
        return true;
      });
      return;
    }
    if (a === 'del-card-rate') {
      const card = data.cards.find(x => x.id === id);
      if (!card) return;
      this.pushSnapshot('删除利率调整前');
      card.rateEvents = (card.rateEvents || []).filter(x => x.id !== fid);
      this.markMine();
      this.save();
      this.render();
      this.toast('已删除利率调整');
      return;
    }

    /* ---------- 投资买卖与流水 ---------- */
    if (a === 'buy-inv' || a === 'sell-inv') {
      const inv = (data.investments || []).find(x => x.id === id);
      if (!inv) return;
      const isBuy = a === 'buy-inv';
      const cur = E.replayInv(inv);
      this.openModal({
        title: (isBuy ? '买入 · ' : '卖出 · ') + (inv.name || inv.code),
        fields: [
          dateField('ymd', '交易日期', TODAY, 'day'),
          inputField('shares', '份额', isBuy ? '100' : fmtShares(Math.min(cur.shares, 100)), { numeric: true }),
          inputField('price', '成交价（元）', String(num(inv.price) || 1), { numeric: true }),
          inputField('fee', '手续费（元）', '0', { numeric: true }),
          inputField('note', '备注（可选）', ''),
        ],
        note: `${isBuy ? '买入会按加权平均摊薄成本单价。' : '卖出按当前成本单价计算已实现盈亏，手续费从卖出所得中扣除。'}${isBuy ? '' : '当前可卖 ' + fmtShares(cur.shares) + ' 份，卖出超出部分按持有量截断。'}`,
      }, v => {
        if (!v.ymd) { this.toast('请选择日期'); return false; }
        const sh = dec(v.shares), pr = dec(v.price), fee = dec(v.fee);
        if (sh <= 0) { this.toast('份额需大于 0'); return false; }
        if (pr <= 0) { this.toast('成交价需大于 0'); return false; }
        inv.trades = inv.trades || [];
        inv.trades.push({ id: uid(), type: isBuy ? 'buy' : 'sell', ymd: v.ymd, shares: sh, price: pr, fee, note: v.note || '' });
        E.normalizeInvTrades(data);
        this.markMine();
        this.save();
        this.render();
        this.toast(isBuy ? '已记录买入' : '已记录卖出');
        return true;
      });
      return;
    }
    if (a === 'inv-trades') {
      const inv = (data.investments || []).find(x => x.id === id);
      if (!inv) return;
      const r = E.replayInv(inv);
      const list = inv.trades || [];
      const trades = list.slice().sort((x, y) => String(x.ymd).localeCompare(String(y.ymd))).map(t => {
        const amt = dec(t.shares) * dec(t.price);
        return {
          id: t.id,
          tagText: t.type === 'buy' ? '买入' : '卖出',
          tagClass: t.type === 'buy' ? '' : 'g',
          sharesText: fmtShares(t.shares),
          priceText: fmtUnit(t.price),
          ymd: t.ymd,
          amountText: fmt(amt),
          feeText: dec(t.fee) ? ' · 费用 ¥' + fmt(t.fee) : '',
          noteText: t.note ? ' · ' + t.note : '',
        };
      });
      this.openModal({
        kind: 'trades',
        title: '交易流水 · ' + (inv.name || inv.code),
        invId: inv.id,
        trades,
        closeText: '关闭',
        note: `当前持仓 ${fmtShares(r.shares)} 份 · 成本单价 ¥${fmtUnit(r.costPrice)} · 累计已实现盈亏 ${signedFmt(r.realized)}。买卖流水按日期重算，编辑或删除后份额与成本自动更新。`,
      });
      return;
    }
    if (a === 'edit-trade' || a === 'del-trade') {
      const inv = (data.investments || []).find(x => x.id === id);
      if (!inv) return;
      const t = (inv.trades || []).find(x => x.id === fid);
      if (!t) return;
      if (a === 'del-trade') {
        this.confirmModal('确定删除这笔交易？份额与成本会自动重算；删除前会自动留存本机快照。', () => {
          this.pushSnapshot('删除交易前');
          inv.trades = inv.trades.filter(x => x.id !== fid);
          this.markMine();
          this.save();
          this.render();
          this.toast('交易已删除');
        });
        return;
      }
      const isBuy = t.type === 'buy';
      this.openModal({
        title: '编辑交易 · ' + (inv.name || inv.code),
        fields: [
          selectField('type', '类型', isBuy ? 'buy' : 'sell', TRADE_TYPE_OPTIONS, { full: true }),
          dateField('ymd', '交易日期', t.ymd, 'day'),
          inputField('shares', '份额', fmtShares(t.shares), { numeric: true }),
          inputField('price', '成交价（元）', String(t.price), { numeric: true }),
          inputField('fee', '手续费（元）', String(t.fee), { numeric: true }),
          inputField('note', '备注（可选）', t.note || ''),
        ],
        note: '修改后按日期重放全部流水，份额与成本自动更新。',
      }, v => {
        if (!v.ymd) { this.toast('请选择日期'); return false; }
        const sh = dec(v.shares), pr = dec(v.price);
        if (sh <= 0 || pr <= 0) { this.toast('份额和成交价需大于 0'); return false; }
        t.type = v.type === 'sell' ? 'sell' : 'buy';
        t.ymd = v.ymd;
        t.shares = sh;
        t.price = pr;
        t.fee = dec(v.fee);
        t.note = v.note || '';
        E.normalizeInvTrades(data);
        this.markMine();
        this.save();
        this.render();
        this.toast('交易已修改');
        return true;
      });
      return;
    }

    /* ---------- 投资持仓 ---------- */
    if (a === 'add-inv' || a === 'edit-inv') {
      const old = a === 'edit-inv' ? (data.investments || []).find(x => x.id === id) : null;
      if (a === 'edit-inv' && !old) return;
      const presetType = (ds.invtype === 'fund' || ds.invtype === 'stock') ? ds.invtype : 'fund';
      const presetKind = ds.invkind === 'bond' ? 'bond' : 'equity';
      const initType = old ? (old.type === 'stock' ? 'stock' : 'fund') : presetType;
      const curKind = old ? (old.fundKind || 'equity') : presetKind;
      this.openModal({
        title: old ? '编辑持仓' : '添加持仓',
        fields: [
          selectField('type', '类型', initType, TYPE_OPTIONS, { full: true }),
          selectField('fundKind', '基金类别（选基金时有效）', curKind, FUND_KIND_OPTIONS, { full: true }),
          inputField('name', '名称', old ? old.name : ''),
          inputField('code', '代码', old ? old.code : '', { withLookup: true, placeholder: '如 000001' }),
          inputField('shares', '建仓份额 / 股数', old ? String(num(old.shares)) : '1000', { numeric: true }),
          inputField('costPrice', '建仓成本单价（元）', old ? String(num(old.costPrice)) : '1', { numeric: true }),
          inputField('price', '最新净值 / 现价（元）', old ? String(num(old.price)) : '1', { numeric: true }),
          inputField('prevPrice', '昨收 / 昨日净值（可选）', old && old.prevPrice ? String(num(old.prevPrice)) : '', { numeric: true }),
          dateField('priceDate', '净值日期', old && old.priceDate ? old.priceDate : TODAY, 'day'),
          inputField('note', '备注（可选）', old ? old.note : ''),
          this.ownerSelectField(old ? (old.ownerId || '') : '', '归属成员'),
        ],
        note: '建仓份额与成本单价是你的初始持仓；之后的买入/卖出请到持仓卡片上点「+ 买入」「− 卖出」记录，当前份额由流水自动算出。净值可联网自动刷新，账目数据不会上传。',
      }, v => {
        if (dec(v.shares) <= 0) { this.toast('份额需大于 0'); return false; }
        const item = {
          id: old ? old.id : uid(),
          type: v.type === 'stock' ? 'stock' : 'fund',
          fundKind: v.fundKind === 'bond' ? 'bond' : 'equity',
          name: v.name || '未命名',
          code: v.code || '',
          shares: dec(v.shares),
          costPrice: dec(v.costPrice),
          price: dec(v.price),
          prevPrice: dec(v.prevPrice) || (old ? dec(old.prevPrice) : 0),
          priceDate: v.priceDate || TODAY,
          note: v.note || '',
          ownerId: v.ownerId || '',
          trades: old && Array.isArray(old.trades) ? old.trades : [],
        };
        data.investments = data.investments || [];
        if (old) data.investments[data.investments.indexOf(old)] = item;
        else data.investments.push(item);
        this.markMine();
        this.save();
        this.render();
        this.toast(old ? '已修改' : '已添加');
        return true;
      });
      return;
    }
    if (a === 'update-inv-price') {
      const inv = (data.investments || []).find(x => x.id === id);
      if (!inv) return;
      this.openModal({
        title: '更新净值 · ' + (inv.name || inv.code),
        fields: [
          inputField('price', '最新净值 / 现价（元）', String(num(inv.price)), { numeric: true }),
          inputField('prevPrice', '昨收 / 昨日净值（可选，算当日盈亏用）', inv.prevPrice ? String(num(inv.prevPrice)) : '', { numeric: true }),
          dateField('priceDate', '净值日期', inv.priceDate || TODAY, 'day'),
        ],
        note: '填入你查到的最新净值或股价。成本与份额不变，盈亏会按新价格重算。填了昨收/昨日净值才会显示当日盈亏（自动刷新会自动带出）。',
      }, v => {
        inv.price = dec(v.price);
        inv.priceDate = v.priceDate || TODAY;
        if (dec(v.prevPrice) > 0) inv.prevPrice = dec(v.prevPrice);
        this.markMine();
        this.save();
        this.render();
        this.toast('净值已更新');
        return true;
      });
      return;
    }
    if (a === 'del-inv') {
      this.confirmModal('确定删除这条持仓？删除前会自动留存本机快照，可在「设置与数据」恢复。', () => {
        this.pushSnapshot('删除持仓前');
        data.investments = (data.investments || []).filter(x => x.id !== id);
        this.markMine();
        this.save();
        this.render();
        this.toast('已删除');
      });
      return;
    }
    if (a === 'refresh-inv') { this.refreshInv(id); return; }
    if (a === 'refresh-all-inv') { this.refreshAllInv(false); return; }
  },
});
