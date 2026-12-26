/* 计算引擎：房贷摊还、银行卡复利、投资持仓与交易流水 */
const F = require('./format.js');
const {
  CUR_YM, TODAY, uid, num, dec, normRate,
  fmt0, pct, addMonths, monthDiff,
} = F;

/* ============================ 数据 ============================ */
// 数据结构版本：后续加字段时递增并在 normalizeDataShape 里做增量迁移
const DATA_VERSION = 3;

function defaultData() {
  return {
    version: DATA_VERSION,
    demo: true,
    members: [],
    mortgages: [{
      id: uid(), name: '示例房贷', principal: 2000000, annualRate: 0.031, startYM: '2020-01', termYears: 30, method: 'annuity',
      ownerId: '', payDay: 0,
      events: [
        { id: uid(), type: 'rate', ym: '2024-01', rate: 0.029 },
        { id: uid(), type: 'prepay', ym: '2025-06', amount: 1200000, mode: 'shorten' },
      ],
    }],
    cards: [
      { id: uid(), name: '日常活期', bank: '工商银行', balance: 5200000, annualRate: 0.002, ownerId: '', flows: [], rateEvents: [] },
      { id: uid(), name: '三年定期', bank: '建设银行', balance: 150000000, annualRate: 0.0215, ownerId: '', flows: [], rateEvents: [] },
    ],
    investments: [],
    assets: [],
    liabilities: [],
    policies: [],
  };
}

// 旧版单套 mortgage → 多套 mortgages 数组；每套补 id 与 events
function normalizeDataShape(d) {
  const fromVersion = typeof d.version === 'number' ? d.version : 1;
  // 未来从低版本到高版本的迁移集中写在这里
  if (fromVersion < 2) { /* v1 → v2: 无破坏性结构变化，下方通用规范化即可 */ }
  if (fromVersion < 3) { /* v2 → v3: 补齐成员、其他资产负债、保单字段 */ }
  d.version = DATA_VERSION;
  if (!Array.isArray(d.mortgages)) d.mortgages = [];
  if (d.mortgage && typeof d.mortgage === 'object' && !Array.isArray(d.mortgage)) {
    const legacy = Object.assign({}, d.mortgage, { id: d.mortgage.id || uid() });
    d.mortgages.unshift(legacy);
    delete d.mortgage;
  }
  d.mortgages = d.mortgages.filter(m => m && typeof m === 'object');
  d.mortgages.forEach(m => {
    if (!m.id) m.id = uid();
    if (!Array.isArray(m.events)) m.events = [];
    if (!m.name) m.name = '我的房贷';
    m.ownerId = m.ownerId || '';
    m.payDay = (num(m.payDay) >= 1 && num(m.payDay) <= 28) ? Math.round(num(m.payDay)) : 0;
  });
  d.cards = Array.isArray(d.cards) ? d.cards : [];
  d.investments = Array.isArray(d.investments) ? d.investments : [];
  d.cards.forEach(c => { if (c && typeof c === 'object') c.ownerId = c.ownerId || ''; });
  d.investments.forEach(inv => { if (inv && typeof inv === 'object') inv.ownerId = inv.ownerId || ''; });
  normalizeRates(d);
  normalizeExtra(d);
  return d;
}

function normalizeDateStr(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{4}-\d{2}$/.test(s)) return s + '-01';
  return '';
}

// 家庭成员、其他资产/负债、保险保单
function normalizeExtra(d) {
  d.members = (Array.isArray(d.members) ? d.members : [])
    .filter(m => m && typeof m === 'object')
    .map(m => ({ id: m.id || uid(), name: String(m.name || '').trim() || '未命名成员' }));
  d.assets = (Array.isArray(d.assets) ? d.assets : [])
    .filter(a => a && typeof a === 'object')
    .map(a => ({
      id: a.id || uid(),
      name: String(a.name || '').trim() || '未命名资产',
      category: a.category || '其他',
      value: dec(a.value),
      ownerId: a.ownerId || '',
      note: a.note || '',
    }));
  d.liabilities = (Array.isArray(d.liabilities) ? d.liabilities : [])
    .filter(l => l && typeof l === 'object')
    .map(l => ({
      id: l.id || uid(),
      name: String(l.name || '').trim() || '未命名负债',
      category: l.category || '其他',
      balance: dec(l.balance),
      repayDay: (num(l.repayDay) >= 1 && num(l.repayDay) <= 28) ? Math.round(num(l.repayDay)) : 0,
      ownerId: l.ownerId || '',
      note: l.note || '',
    }));
  d.policies = (Array.isArray(d.policies) ? d.policies : [])
    .filter(p => p && typeof p === 'object')
    .map(p => ({
      id: p.id || uid(),
      name: String(p.name || '').trim() || '未命名保单',
      category: p.category || '其他',
      insured: p.insured || '',
      ownerId: p.ownerId || '',
      coverage: dec(p.coverage),
      premium: dec(p.premium),
      payFreq: p.payFreq === 'month' ? 'month' : 'year',
      nextPayDate: normalizeDateStr(p.nextPayDate),
      expireDate: normalizeDateStr(p.expireDate),
      cashValue: dec(p.cashValue),
      note: p.note || '',
    }));
  return d;
}

function extraStats(data) {
  data = data || {};
  const assets = Array.isArray(data.assets) ? data.assets : [];
  const liabilities = Array.isArray(data.liabilities) ? data.liabilities : [];
  const policies = Array.isArray(data.policies) ? data.policies : [];
  const totalAssets = assets.reduce((s, a) => s + num(a.value), 0);
  const totalLiabilities = liabilities.reduce((s, l) => s + num(l.balance), 0);
  const policyCash = policies.reduce((s, p) => s + num(p.cashValue), 0);
  const annualPremium = policies.reduce((s, p) => s + (p.payFreq === 'month' ? num(p.premium) * 12 : num(p.premium)), 0);
  return { assets, liabilities, policies, totalAssets, totalLiabilities, policyCash, annualPremium };
}

function normalizeRates(d) {
  (d.mortgages || []).forEach(m => {
    m.annualRate = normRate(m.annualRate);
    (m.events || []).forEach(e => { if (e.type === 'rate') e.rate = normRate(e.rate); });
  });
  (d.cards || []).forEach(c => {
    c.annualRate = normRate(c.annualRate);
    c.flows = Array.isArray(c.flows) ? c.flows : [];
    c.rateEvents = Array.isArray(c.rateEvents) ? c.rateEvents : [];
    c.rateEvents.forEach(e => { e.rate = normRate(e.rate); });
  });
  // 投资：净值日期补日；交易流水规范化
  (d.investments || []).forEach(inv => {
    if (inv.type === 'fund' && inv.fundKind !== 'bond') inv.fundKind = 'equity';
    if (!inv.priceDate) return;
    if (/^\d{4}-\d{2}$/.test(inv.priceDate)) inv.priceDate = inv.priceDate + '-01';
  });
  normalizeInvTrades(d);
}

/* ============================ 房贷 ============================ */
// 等额本息月供
function annuity(P, annual, n) {
  if (n <= 0) return 0;
  const r = annual / 12;
  if (Math.abs(r) < 1e-12) return P / n;
  const p = Math.pow(1 + r, n);
  return P * r * p / (p - 1);
}

function buildSchedule(m) {
  return buildScheduleFull(m).rows;
}

/**
 * 逐月摊还计划。利率变更与提前还款在指定月份的月初生效。
 * mode: shorten=保持月供基本不变、缩短剩余期数；reduce=期数不变、降低月供
 */
function buildScheduleFull(m) {
  const rows = [];
  let remaining = num(m.principal);
  let rate = num(m.annualRate);
  let n = Math.max(1, Math.round(num(m.termYears) * 12));
  const method = m.method === 'equal' ? 'equal' : 'annuity';
  const byYM = {};
  (m.events || []).slice().sort((a, b) => String(a.ym).localeCompare(String(b.ym))).forEach(e => {
    (byYM[e.ym] = byYM[e.ym] || []).push(e);
  });
  let totalPrepay = 0, totalInterest = 0, totalPrincipal = 0, idx = 0;
  const MAX = 1200;
  while (remaining > 0.01 && idx < MAX) {
    if (n <= 0) n = 1;
    const ym = addMonths(m.startYM, idx);
    const evs = byYM[ym] || [];
    let rateChanged = false;
    evs.filter(e => e.type === 'rate').forEach(e => { rate = num(e.rate); rateChanged = true; });
    // 提前还款前的参考月供，用于"缩短年限"模式反推剩余期数
    const preInterest = remaining * rate / 12;
    const prePay = method === 'annuity' ? annuity(remaining, rate, n) : remaining / n + preInterest;
    let prepay = 0;
    const notes = [];
    if (rateChanged) notes.push('利率调整至 ' + pct(rate) + '%');
    evs.filter(e => e.type === 'prepay').forEach(e => {
      const amt = Math.min(num(e.amount), remaining);
      if (amt <= 0.01) return;
      const before = remaining;
      prepay += amt; totalPrepay += amt; remaining -= amt;
      notes.push('提前还款 ¥' + fmt0(amt));
      if (e.mode === 'shorten') {
        if (method === 'annuity') {
          const r = rate / 12;
          if (r > 1e-12 && prePay > remaining * r) {
            n = Math.max(1, Math.ceil(-Math.log(1 - remaining * r / prePay) / Math.log(1 + r)));
          } else n = 1;
        } else {
          const part = before / n;
          n = Math.max(1, Math.ceil(remaining / part));
        }
      }
    });
    if (remaining <= 0.01) {
      rows.push({ idx, ym, pay: prepay, basePay: prepay, principal: prepay, interest: 0, prepay, remaining: 0, rate, note: notes.join(' · '), settled: true });
      break;
    }
    const interest = remaining * rate / 12;
    let principal, pay;
    if (method === 'annuity') {
      pay = annuity(remaining, rate, n); principal = pay - interest;
    } else {
      principal = remaining / n; pay = principal + interest;
    }
    if (principal > remaining) { principal = remaining; pay = principal + interest; }
    if (principal < 0) { principal = 0; pay = interest; }
    remaining -= principal; totalPrincipal += principal; totalInterest += interest;
    rows.push({ idx, ym, pay: pay + prepay, basePay: pay, principal, interest, prepay, remaining, rate, note: notes.join(' · ') });
    idx++; n--;
  }
  return { rows, totalPrepay, totalInterest, totalPrincipal };
}

function mortgageStatus(m) {
  if (!m) return null;
  const full = buildScheduleFull(m);
  const rows = full.rows;
  const past = rows.filter(r => r.ym < CUR_YM);
  const future = rows.filter(r => r.ym >= CUR_YM);
  const last = past[past.length - 1];
  // 当月月初生效的提前还款已实际扣除，计入"已发生"口径
  const curRow = rows.find(r => r.ym === CUR_YM);
  const curPrepay = curRow ? num(curRow.prepay) : 0;
  const paidPrincipal = past.reduce((s, r) => s + r.principal, 0);
  const paidInterest = past.reduce((s, r) => s + r.interest, 0);
  const paidPrepay = past.reduce((s, r) => s + r.prepay, 0) + curPrepay;
  const futureInterest = future.reduce((s, r) => s + r.interest, 0);
  const remainPrincipal = Math.max(0, (last ? last.remaining : num(m.principal)) - curPrepay);
  const settled = remainPrincipal <= 0.01;
  const next = settled ? null : (future.find(r => r.basePay > 0) || null);
  return Object.assign({}, full, {
    rows, past, future, paidPrincipal, paidInterest, paidPrepay,
    remainPrincipal, futureInterest, remainTotal: remainPrincipal + futureInterest,
    nextPay: next ? next.basePay : 0,
    monthsLeft: settled ? 0 : future.filter(r => r.basePay > 0).length,
    progress: Math.min(1, (paidPrincipal + paidPrepay) / Math.max(1, num(m.principal))),
    settled,
  });
}

// 所有房贷的合计口径
function mortgageStats(mortgages) {
  const list = (mortgages || []).map(m => ({ m, s: mortgageStatus(m) })).filter(x => x.s);
  const sum = k => list.reduce((t, x) => t + num(x.s[k]), 0);
  return {
    list, count: list.length,
    remainPrincipal: sum('remainPrincipal'), futureInterest: sum('futureInterest'), remainTotal: sum('remainTotal'),
    nextPay: sum('nextPay'), paidInterest: sum('paidInterest'), paidPrepay: sum('paidPrepay'),
  };
}

/* ============================ 银行卡 ============================ */
/* flow = { id, type:'in'|'out', amount, startYM, endYM, mode:'once'|'every', everyN }
   rateEvent = { id, ym, rate } —— 从 ym 月起按新利率计息（历史也会重算）
   计息口径：月初先发生存/取，再按变动后余额 × 月利率计息，利息当月滚入本金（复利） */
function flowHappens(flow, ym) {
  const d = monthDiff(flow.startYM, ym);
  if (d < 0) return false;
  if (flow.endYM && ym > flow.endYM) return false;
  if (flow.mode === 'once') return d === 0;
  const n = Math.max(1, Math.round(num(flow.everyN) || 1));
  return d % n === 0;
}

// 某月有效年利率：取生效月 <= ym 的最后一条变更，没有则用基准利率
function rateAt(card, ym) {
  let rate = num(card.annualRate), best = '';
  (card.rateEvents || []).forEach(e => {
    if (e.ym <= ym && e.ym >= best) { best = e.ym; rate = num(e.rate); }
  });
  return rate;
}

// 某月该卡的变动净额（存入为正、取出为负）
function flowNetAt(card, ym) {
  let net = 0;
  (card.flows || []).forEach(f => {
    if (!flowHappens(f, ym)) return;
    net += (f.type === 'out' ? -1 : 1) * num(f.amount);
  });
  return net;
}

// 时间线起点：最早的事件月份，没有事件则从当前月开始
function timelineStart(card) {
  let start = CUR_YM;
  (card.flows || []).forEach(f => { if (f.startYM < start) start = f.startYM; });
  (card.rateEvents || []).forEach(e => { if (e.ym < start) start = e.ym; });
  return start;
}

// 单月推演：月初变动 → 按变动后余额计息 → 利息滚入本金
function simMonth(card, ym, bal) {
  let inflow = 0, outflow = 0;
  (card.flows || []).forEach(f => {
    if (!flowHappens(f, ym)) return;
    const amt = num(f.amount);
    if (f.type === 'out') outflow += amt; else inflow += amt;
  });
  const before = bal;
  let after = Math.max(0, before + inflow - outflow);
  const rate = rateAt(card, ym);
  const interest = after * rate / 12;
  after += interest;
  return { ym, before, inflow, outflow, rate, interest, balance: after };
}

// 从 fromYM 推演到 toYM（含），startBal 为 fromYM 月初余额
function simulate(card, fromYM, toYM, startBal) {
  const rows = [];
  let bal = startBal;
  const n = monthDiff(fromYM, toYM);
  for (let i = 0; i <= n; i++) {
    const ym = addMonths(fromYM, i);
    const row = simMonth(card, ym, bal);
    bal = row.balance;
    rows.push(row);
  }
  return rows;
}

// 当前余额：从最早事件逐月推演到当前月（含利息复利）
function cardCurrent(card) {
  const start = timelineStart(card);
  // 没有历史事件（起点就是当前月或在未来）：基准余额即当前余额，不额外计息
  if (start >= CUR_YM) return num(card.balance);
  const rows = simulate(card, start, CUR_YM, num(card.balance));
  return rows.length ? rows[rows.length - 1].balance : num(card.balance);
}

// 未来 N 个月轨迹：从当前余额出发，从下月开始
function projectCard(card, months) {
  months = months || 12;
  const rows = simulate(card, addMonths(CUR_YM, 1), addMonths(CUR_YM, months), cardCurrent(card));
  return {
    rows,
    finalBalance: rows.length ? rows[rows.length - 1].balance : cardCurrent(card),
    totalInterest: rows.reduce((s, r) => s + r.interest, 0),
  };
}

function cardStats(cards) {
  cards = cards || [];
  const total = cards.reduce((s, c) => s + cardCurrent(c), 0);
  const monthly = cards.reduce((s, c) => s + cardCurrent(c) * rateAt(c, CUR_YM) / 12, 0);
  const yearly = cards.reduce((s, c) => s + cardCurrent(c) * rateAt(c, CUR_YM), 0);
  const projs = cards.map(c => projectCard(c, 12));
  const combined = [];
  for (let i = 0; i < 12; i++) {
    combined.push({
      ym: addMonths(CUR_YM, i + 1),
      inflow: projs.reduce((s, p) => s + p.rows[i].inflow, 0),
      outflow: projs.reduce((s, p) => s + p.rows[i].outflow, 0),
      interest: projs.reduce((s, p) => s + p.rows[i].interest, 0),
      balance: projs.reduce((s, p) => s + p.rows[i].balance, 0),
    });
  }
  const futureBalance = combined.length ? combined[combined.length - 1].balance : 0;
  const futureInterest = combined.reduce((s, r) => s + r.interest, 0);
  // 未来 12 个月银行卡计划存取净额的月均值（用于月度净现金流口径）
  const avgMonthlyPlanNet = combined.reduce((s, r) => s + r.inflow - r.outflow, 0) / 12;
  return { total, monthly, yearly, combined, futureBalance, futureInterest, avgMonthlyPlanNet };
}

function flowDesc(f) {
  const mode = f.mode === 'once' ? '一次性' : (num(f.everyN) === 1 ? '每月' : `每 ${num(f.everyN)} 个月`);
  return `${f.type === 'out' ? '−' : '+'}¥${fmt0(f.amount)} · ${mode} · ${f.startYM}${f.endYM ? ' ~ ' + f.endYM : ' 起'}${f.note ? ' · ' + f.note : ''}`;
}

/* ============================ 投资持仓 ============================ */
/* inv = { id, type:'fund'|'stock', fundKind:'equity'|'bond', code, name, shares, costPrice, price, priceDate, prevPrice, note }
   成本 = 份额 × 成本单价；市值 = 份额 × 最新净值；盈亏 = 市值 − 成本 */

/* ------- 买入/卖出交易流水 -------
   inv.shares/costPrice = 建仓基准（初始份额与成本单价）
   inv.trades = [{id,type:'buy'|'sell',ymd,shares,price,fee,note}]
   按日期重放：买入加权摊薄成本、卖出实现盈亏，得到当前份额/成本单价/已实现盈亏 */
function normalizeInvTrades(d) {
  (d.investments || []).forEach(inv => {
    inv.trades = Array.isArray(inv.trades) ? inv.trades : [];
    inv.trades.forEach(t => {
      t.id = t.id || uid();
      t.type = t.type === 'sell' ? 'sell' : 'buy';
      t.ymd = String(t.ymd || TODAY);
      if (/^\d{4}-\d{2}$/.test(t.ymd)) t.ymd = t.ymd + '-01';
      t.shares = dec(t.shares); t.price = dec(t.price); t.fee = dec(t.fee); t.note = t.note || '';
    });
  });
}

// 重放交易：返回 {shares,costPrice,realized,trades}
function replayInv(inv) {
  let shares = dec(inv.shares), costPrice = dec(inv.costPrice), realized = 0;
  const trades = (inv.trades || []).slice().sort((a, b) => String(a.ymd).localeCompare(String(b.ymd)) || String(a.id || '').localeCompare(String(b.id || '')));
  trades.forEach(t => {
    const sh = dec(t.shares), pr = dec(t.price), fee = dec(t.fee);
    if (sh <= 0) return;
    if (t.type === 'buy') {
      const totalCost = shares * costPrice + sh * pr + fee;
      shares = shares + sh;
      costPrice = shares > 0 ? totalCost / shares : 0;
    } else { // sell：不允许卖超，超出部分截断
      const n = Math.min(sh, shares);
      realized += n * pr - fee - n * costPrice;
      shares = shares - n;
      if (shares <= 0) { shares = 0; /* 清仓后成本单价保留做参考 */ }
    }
  });
  return { shares, costPrice, realized, trades };
}

function invOne(inv) {
  const r = replayInv(inv);
  const price = dec(inv.price);
  const prev = dec(inv.prevPrice);
  const cost = r.shares * r.costPrice;
  const value = r.shares * price;
  const float = value - cost;
  const total = float + r.realized;
  const rate = cost > 0 ? float / cost : 0;
  // 日盈亏：份额 ×(最新价 − 上一日价)
  const dayProfit = prev > 0 ? r.shares * (price - prev) : 0;
  const dayRate = prev > 0 ? (price - prev) / prev : 0;
  // 只有净值日期=今天的基金才算「当日盈亏」；滞后的基金涨跌不算进当日汇总
  const countsToday = inv.type !== 'fund' || String(inv.priceDate || '') === TODAY;
  // 回本涨幅：现价涨多少才能回到成本价（浮亏时为正）
  const breakeven = price > 0 ? (r.costPrice - price) / price : 0;
  return {
    shares: r.shares, costPrice: r.costPrice, realized: r.realized, price, prev,
    cost, value, float, profit: total, rate, dayProfit, dayRate, countsToday, breakeven, trades: r.trades,
  };
}

function invStats(investments) {
  const items = (investments || []).map(inv => Object.assign({}, inv, invOne(inv)));
  const sum = (arr, k) => arr.reduce((s, x) => s + num(x[k]), 0);
  const totalCost = sum(items, 'cost'), totalValue = sum(items, 'value');
  const totalFloat = sum(items, 'float'), totalRealized = sum(items, 'realized');
  const totalProfit = totalFloat + totalRealized;
  const totalRate = totalCost > 0 ? totalFloat / totalCost : 0;
  const todayItems = items.filter(x => x.countsToday);
  const totalDay = sum(todayItems, 'dayProfit');
  const prevValue = sum(todayItems.map(x => ({ v: x.prev * x.shares })), 'v');
  const totalDayRate = prevValue > 0 ? totalDay / prevValue : 0;
  const staleCount = items.length - todayItems.length;
  const group = (type, kind) => {
    const arr = items.filter(x => x.type === type && (kind === undefined || (x.fundKind || 'equity') === kind));
    const cost = sum(arr, 'cost'), value = sum(arr, 'value');
    const fl = sum(arr, 'float'), rz = sum(arr, 'realized');
    const valid = arr.filter(x => x.countsToday), day = sum(valid, 'dayProfit');
    const pv = valid.reduce((s, x) => s + num(x.prev) * num(x.shares), 0);
    return {
      count: arr.length, cost, value, float: fl, realized: rz, profit: fl + rz,
      rate: cost > 0 ? fl / cost : 0, day, dayRate: pv > 0 ? day / pv : 0,
      stale: arr.length - valid.length,
    };
  };
  return {
    items, totalCost, totalValue, totalFloat, totalRealized, totalProfit, totalRate,
    totalDay, totalDayRate, staleCount,
    fund: group('fund'), equityFund: group('fund', 'equity'), bondFund: group('fund', 'bond'), stock: group('stock'),
  };
}

module.exports = {
  DATA_VERSION,
  defaultData, normalizeDataShape, normalizeExtra, normalizeRates, extraStats,
  annuity, buildSchedule, buildScheduleFull, mortgageStatus, mortgageStats,
  flowHappens, rateAt, flowNetAt, timelineStart, simMonth, simulate, cardCurrent, projectCard, cardStats, flowDesc,
  normalizeInvTrades, replayInv, invOne, invStats,
};
