/* 批量导入：CSV / TSV 解析与校验，支持投资交易、银行卡资金变动、银行卡余额校准 */
const F = require('./format.js');
const E = require('./engine.js');
const G = require('./gbk.js');

const { CUR_YM, uid, num, dec, fmt, fmt0, fmtShares, fmtUnit } = F;

const TEMPLATES = {
  trades: [
    '类型,品种,基金类别,代码,名称,日期,份额,成交价,手续费,备注',
    '买入,基金,权益类,000001,华夏成长,2026-12-20,1000,1.2345,1.5,定投',
    '买入,股票,,600519,,2026-12-20,100,1500,5,新建股票持仓',
    '卖出,,,600519,贵州茅台,2026-12-21,100,1510,5,部分止盈',
  ].join('\n'),
  flows: [
    '银行卡,类型,金额,月份,频率,间隔月,结束月份,备注',
    '日常活期,存入,5000,2026-12,一次性,,,工资转入',
    '日常活期,取出,2000,2026-12,每月,,,房租',
  ].join('\n'),
  balances: [
    '银行卡,当前余额',
    '日常活期,53500.50',
    '三年定期,151234.78',
  ].join('\n'),
};

const KIND_TITLES = {
  trades: '批量导入投资交易',
  flows: '批量导入银行卡资金变动',
  balances: '批量校准银行卡余额',
};

const DEFS = {
  trades: {
    columns: [
      { key: 'type', aliases: ['类型', '方向', '买卖', '操作', '交易类型', '业务类型', 'type', 'side'] },
      { key: 'holdType', aliases: ['品种', '持仓类型', '证券类型', '产品类型', '投资类型', '资产类型', 'holdtype', 'assettype'] },
      { key: 'fundKind', aliases: ['基金类别', '基金类型', '类别', 'fundkind', 'fundtype'] },
      { key: 'code', aliases: ['代码', '基金代码', '股票代码', '证券代码', 'code'] },
      { key: 'name', aliases: ['名称', '基金名称', '股票名称', '证券名称', 'name'] },
      { key: 'date', aliases: ['日期', '交易日期', '成交日期', '时间', 'date'] },
      { key: 'shares', aliases: ['份额', '股数', '数量', '成交份额', '成交量', '成交数量', 'shares'] },
      { key: 'price', aliases: ['成交价', '成交价格', '成交单价', '价格', '单价', 'price'] },
      { key: 'fee', aliases: ['手续费', '费用', '佣金', '交易费用', 'fee'] },
      { key: 'note', aliases: ['备注', '说明', 'note'] },
    ],
    required: ['type', 'date', 'shares', 'price'],
    needOneOf: ['code', 'name'],
    requiredText: '类型、日期、份额、成交价，以及代码或名称',
  },
  flows: {
    columns: [
      { key: 'card', aliases: ['银行卡', '账户', '账户名称', '卡名', '卡', '银行', 'card', 'account'] },
      { key: 'type', aliases: ['类型', '方向', '存取', '收支', 'type'] },
      { key: 'amount', aliases: ['金额', '变动金额', 'amount'] },
      { key: 'ym', aliases: ['月份', '起始月份', '生效月份', '日期', '起始日期', 'month', 'ym', 'date'] },
      { key: 'freq', aliases: ['频率', '模式', '周期', 'freq', 'frequency'] },
      { key: 'everyN', aliases: ['间隔月', '间隔', '每隔几个月', '每隔', 'everyN', 'interval'] },
      { key: 'endYM', aliases: ['结束月份', '结束月', '截止月份', 'endYM', 'end'] },
      { key: 'note', aliases: ['备注', '说明', 'note'] },
    ],
    required: ['card', 'type', 'amount', 'ym'],
    requiredText: '银行卡、类型、金额、月份',
  },
  balances: {
    columns: [
      { key: 'card', aliases: ['银行卡', '账户', '账户名称', '卡名', '卡', '银行', 'card', 'account'] },
      { key: 'balance', aliases: ['余额', '当前余额', '实际余额', '金额', 'balance'] },
    ],
    required: ['card', 'balance'],
    requiredText: '银行卡、当前余额',
  },
};

function round2(n) { return Math.round((num(n) + Number.EPSILON) * 100) / 100; }
function p2(n) { return String(n).padStart(2, '0'); }
function normKey(v) { return String(v == null ? '' : v).toLowerCase().replace(/[\s\u3000]/g, ''); }
function normHeader(v) { return normKey(v).replace(/[（）()【】\[\]：:_\-\/]/g, ''); }

function decodeBytes(input) {
  if (typeof input === 'string') return input.replace(/^\uFEFF/, '');
  let bytes;
  if (input instanceof Uint8Array) bytes = input;
  else if (ArrayBuffer.isView(input)) bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  else bytes = new Uint8Array(input || []);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  let text = '';
  try {
    if (typeof TextDecoder !== 'undefined') text = new TextDecoder('utf-8').decode(bytes);
  } catch (e) { text = ''; }
  if (!text) {
    try { text = decodeURIComponent(escape(bin)); } catch (e) { text = G.decodeGBK(bin); }
  }
  if (text.indexOf('\uFFFD') >= 0) text = G.decodeGBK(bin);
  return String(text || '').replace(/^\uFEFF/, '');
}

function countOutsideQuotes(line, ch) {
  let n = 0, q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') q = !q;
    else if (!q && c === ch) n++;
  }
  return n;
}

function detectDelimiter(line) {
  const cands = ['\t', ',', ';'];
  let best = ',', bestN = -1;
  cands.forEach(ch => {
    const n = countOutsideQuotes(line, ch);
    if (n > bestN) { best = ch; bestN = n; }
  });
  return best;
}

function parseLine(line, delim) {
  const cells = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; }
        else q = false;
      } else cur += c;
    } else if (c === '"') {
      q = true;
    } else if (c === delim) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += c;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseTable(text) {
  const s = String(text == null ? '' : text).replace(/^\uFEFF/, '');
  const raw = s.split(/\r\n|\n|\r/);
  const kept = [];
  raw.forEach((line, i) => {
    if (!line.trim()) return;
    if (/^\s*#/.test(line)) return;
    kept.push({ line: i + 1, raw: line });
  });
  if (!kept.length) throw new Error('没有可解析的内容');
  const delim = detectDelimiter(kept[0].raw);
  return kept.map(x => ({ line: x.line, cells: parseLine(x.raw, delim) }));
}

function mapColumns(headerCells, def) {
  const heads = headerCells.map(normHeader);
  const cols = {};
  const used = new Set();
  def.columns.forEach(col => {
    const aliases = col.aliases.map(normHeader);
    let idx = -1;
    for (let i = 0; i < heads.length; i++) {
      if (!used.has(i) && aliases.indexOf(heads[i]) >= 0) { idx = i; break; }
    }
    if (idx < 0) {
      for (let i = 0; i < heads.length && idx < 0; i++) {
        if (used.has(i) || !heads[i]) continue;
        if (aliases.some(a => a.length >= 2 && (heads[i].indexOf(a) >= 0 || a.indexOf(heads[i]) >= 0))) idx = i;
      }
    }
    if (idx >= 0) { cols[col.key] = idx; used.add(idx); }
  });
  const missing = def.required.filter(k => cols[k] === undefined);
  if (def.needOneOf && !def.needOneOf.some(k => cols[k] !== undefined)) {
    missing.push(def.needOneOf.join(' 或 '));
  }
  return { cols, missing };
}

function cell(cells, cols, key) {
  const idx = cols[key];
  return idx === undefined ? '' : String(cells[idx] == null ? '' : cells[idx]).trim();
}

function parseNumStrict(raw, label) {
  const s = String(raw == null ? '' : raw).replace(/[,，\s¥￥元块]/g, '');
  if (!s) throw new Error(label + '为空');
  if (!/^[-+]?\d+(\.\d+)?$/.test(s)) throw new Error(label + '不是有效数字：' + raw);
  return Number(s);
}

function parseOptionalNum(raw, label) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return 0;
  return parseNumStrict(s, label);
}

function normDate(v) {
  let s = String(v == null ? '' : v).trim();
  if (!s) return '';
  s = s.replace(/[ T]\d{1,2}:\d{2}(:\d{2})?$/, '');
  if (/^\d{8}$/.test(s)) s = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  s = s.replace(/年|月/g, '-').replace(/日/g, '').replace(/[\/.]/g, '-');
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return '';
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return '';
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return '';
  return `${y}-${p2(mo)}-${p2(d)}`;
}

function normMonth(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return '';
  if (/^\d{6}$/.test(s)) {
    const y = Number(s.slice(0, 4)), mo = Number(s.slice(4, 6));
    if (mo >= 1 && mo <= 12) return `${y}-${p2(mo)}`;
    return '';
  }
  const d = normDate(s);
  if (d) return d.slice(0, 7);
  const t = s.replace(/年|月/g, '-').replace(/[\/.]/g, '-').replace(/-+$/, '');
  const m = t.match(/^(\d{4})-(\d{1,2})$/);
  if (!m) return '';
  const y = Number(m[1]), mo = Number(m[2]);
  if (mo < 1 || mo > 12) return '';
  return `${y}-${p2(mo)}`;
}

function parseTradeType(raw) {
  const s = normKey(raw);
  if (['买入', '买', 'buy', '申购', '认购', '定投', '转入', 'b'].indexOf(s) >= 0) return 'buy';
  if (['卖出', '卖', 'sell', '赎回', '转出', 's'].indexOf(s) >= 0) return 'sell';
  throw new Error('买卖类型无法识别：' + raw + '（请填 买入 / 卖出）');
}

function parseFlowType(raw) {
  const s = normKey(raw);
  if (['存入', '转入', 'in', '收入', '+', '存'].indexOf(s) >= 0) return 'in';
  if (['取出', '转出', 'out', '支出', '-', '取'].indexOf(s) >= 0) return 'out';
  throw new Error('存取类型无法识别：' + raw + '（请填 存入 / 取出）');
}

function parseFreq(freqRaw, everyRaw) {
  const f = normKey(freqRaw);
  let every = 0;
  const everyStr = String(everyRaw == null ? '' : everyRaw).trim();
  if (everyStr) {
    if (!/^\d+$/.test(everyStr) || Number(everyStr) < 1) throw new Error('间隔月需为正整数：' + everyRaw);
    every = Number(everyStr);
  }
  if (!f) return every ? { mode: 'every', everyN: every } : { mode: 'once', everyN: 1 };
  if (/^(once|一次性|单次|一次|only)$/.test(f)) return { mode: 'once', everyN: 1 };
  if (/^(every|每月|月|重复|周期|monthly)$/.test(f)) return { mode: 'every', everyN: every || 1 };
  if (/^(季度|每季度|quarterly)$/.test(f)) return { mode: 'every', everyN: every || 3 };
  if (/^(年|每年|年度|yearly|annual)$/.test(f)) return { mode: 'every', everyN: every || 12 };
  const m = f.match(/^每(\d+)个?月$/);
  if (m) return { mode: 'every', everyN: Number(m[1]) };
  if (/^\d+$/.test(f)) return { mode: 'every', everyN: Number(f) };
  throw new Error('频率无法识别：' + freqRaw);
}

function findCard(cards, raw) {
  const k = normKey(raw);
  if (!k) throw new Error('银行卡为空');
  const byName = cards.filter(c => normKey(c.name) === k);
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) throw new Error('银行卡名称重复：' + raw + '（请先改名区分）');
  const byBank = cards.filter(c => normKey(c.bank) === k);
  if (byBank.length === 1) return byBank[0];
  if (byBank.length > 1) throw new Error('银行「' + raw + '」对应多张卡，请填写账户名称');
  const byBoth = cards.filter(c => {
    const a = normKey((c.bank || '') + (c.name || ''));
    const b = normKey((c.name || '') + (c.bank || ''));
    return a === k || b === k;
  });
  if (byBoth.length === 1) return byBoth[0];
  const names = cards.map(c => (c.bank ? c.bank + '·' : '') + (c.name || '未命名')).slice(0, 4).join('、');
  throw new Error('找不到银行卡「' + raw + '」' + (names ? '（现有：' + names + '）' : '（请先在银行卡页添加）'));
}

function normCode(v) {
  return String(v == null ? '' : v).trim().toLowerCase().replace(/^(sh|sz|bj|jj)/, '').replace(/[^0-9a-z]/g, '');
}

function findInvMatch(invs, codeRaw, nameRaw) {
  const code = normCode(codeRaw);
  const name = normKey(nameRaw);
  let list = invs;
  if (code) {
    list = list.filter(x => normCode(x.code) === code);
    if (!list.length) return { inv: null, codeMiss: true };
  }
  if (name) {
    const byName = list.filter(x => normKey(x.name) === name);
    if (byName.length) list = byName;
    else if (!code) return { inv: null, nameMiss: true };
    else if (list.length > 1) return { error: '代码「' + codeRaw + '」对应多只持仓，请填写正确名称区分' };
  }
  if (!list.length) return { inv: null };
  if (list.length > 1) return { error: '代码/名称匹配到多只持仓，请补全名称或代码' };
  return { inv: list[0] };
}

function parseHoldType(raw) {
  const s = normKey(raw);
  if (!s) return '';
  if (/股票|个股|stock|a股/.test(s)) return 'stock';
  if (/基金|fund|etf|lof/.test(s)) return 'fund';
  throw new Error('品种无法识别：' + raw + '（请填 基金 / 股票）');
}

function parseFundKindVal(raw) {
  const s = normKey(raw);
  if (!s) return 'equity';
  if (/债|bond/.test(s)) return 'bond';
  if (/权益|equity|股基|股票型|混合/.test(s)) return 'equity';
  throw new Error('基金类别无法识别：' + raw + '（请填 权益类 / 债券类）');
}

function sameTrade(t, r) {
  return t.type === r.type && t.ymd === r.ymd &&
    Math.abs(num(t.shares) - r.shares) < 1e-8 &&
    Math.abs(num(t.price) - r.price) < 1e-8 &&
    Math.abs(num(t.fee) - r.fee) < 0.005;
}

function sameFlow(f, r) {
  return f.type === r.type &&
    Math.abs(num(f.amount) - r.amount) < 0.005 &&
    f.startYM === r.startYM &&
    (f.mode === 'once' ? 'once' : 'every') === r.mode &&
    (r.mode === 'once' ? 1 : Math.max(1, Math.round(num(f.everyN) || 1))) === r.everyN &&
    String(f.endYM || '') === String(r.endYM || '');
}

function fatalPlan(kind, msg) {
  return { kind, records: [], rows: [], newHoldings: [], validCount: 0, errorCount: 0, dupCount: 0, fatal: msg };
}

function tradeRec(cells, cols, ledger, ctx) {
  const type = parseTradeType(cell(cells, cols, 'type'));
  const codeRaw = cell(cells, cols, 'code');
  const nameRaw = cell(cells, cols, 'name');
  if (!codeRaw && !nameRaw) throw new Error('缺少代码或名称');
  const ymd = normDate(cell(cells, cols, 'date'));
  if (!ymd) throw new Error('日期无法识别（例：2026-12-20）：' + cell(cells, cols, 'date'));
  const shares = parseNumStrict(cell(cells, cols, 'shares'), '份额');
  if (shares <= 0) throw new Error('份额需大于 0');
  const price = parseNumStrict(cell(cells, cols, 'price'), '成交价');
  if (price <= 0) throw new Error('成交价需大于 0');
  const fee = parseOptionalNum(cell(cells, cols, 'fee'), '手续费');
  if (fee < 0) throw new Error('手续费不能为负');
  const note = cell(cells, cols, 'note');
  const newInvs = ctx && ctx.newInvs ? ctx.newInvs : [];
  const all = (ledger.investments || []).concat(newInvs);
  const match = findInvMatch(all, codeRaw, nameRaw);
  if (match.error) throw new Error(match.error);
  let inv = match.inv;
  let isNew = false;
  if (!inv) {
    if (type !== 'buy') throw new Error('找不到持仓「' + (nameRaw || codeRaw) + '」：卖出不能新建持仓，请先在投资页添加');
    const holdRaw = cell(cells, cols, 'holdType');
    const holdType = parseHoldType(holdRaw);
    if (!holdType) {
      throw new Error('找不到持仓「' + (nameRaw || codeRaw) + '」：如要导入时新建仓，请在「品种」列填 基金 或 股票');
    }
    const fundKind = holdType === 'fund' ? parseFundKindVal(cell(cells, cols, 'fundKind')) : 'equity';
    inv = {
      id: uid(),
      type: holdType,
      fundKind,
      code: codeRaw,
      name: nameRaw || codeRaw,
      shares: 0,
      costPrice: 0,
      price,
      prevPrice: 0,
      priceDate: ymd,
      note: '',
      ownerId: '',
      trades: [],
    };
    newInvs.push(inv);
    ctx.newInvs = newInvs;
    isNew = true;
  }
  const rec = { invId: inv.id, type, ymd, shares, price, fee, note };
  return {
    record: rec,
    newInv: isNew ? inv : null,
    key: [inv.id, type, ymd, shares, price, fee].join('|'),
    display: `${isNew ? '新建持仓 · ' : ''}${type === 'buy' ? '买入' : '卖出'} ${inv.name || inv.code} ${fmtShares(shares)}份 @¥${fmtUnit(price)} · ${ymd}`,
    isDup: () => (inv.trades || []).some(t => sameTrade(t, rec)),
  };
}

function flowRec(cells, cols, ledger) {
  const rawCard = cell(cells, cols, 'card');
  if (!rawCard) throw new Error('银行卡为空');
  const card = findCard(ledger.cards || [], rawCard);
  const type = parseFlowType(cell(cells, cols, 'type'));
  const amount = parseNumStrict(cell(cells, cols, 'amount'), '金额');
  if (amount <= 0) throw new Error('金额需大于 0');
  const ymRaw = cell(cells, cols, 'ym');
  const ym = normMonth(ymRaw);
  if (!ym) throw new Error('月份无法识别（例：2026-12）：' + ymRaw);
  const freq = parseFreq(cell(cells, cols, 'freq'), cell(cells, cols, 'everyN'));
  const endRaw = cell(cells, cols, 'endYM');
  const endYM = endRaw ? normMonth(endRaw) : '';
  if (endRaw && !endYM) throw new Error('结束月份无法识别：' + endRaw);
  if (endYM && endYM < ym) throw new Error('结束月份不能早于起始月份');
  const note = cell(cells, cols, 'note');
  const rec = { cardId: card.id, type, amount, startYM: ym, mode: freq.mode, everyN: freq.everyN, endYM, note };
  const freqText = freq.mode === 'once' ? '一次性' : (freq.everyN === 1 ? '每月' : '每 ' + freq.everyN + ' 个月');
  return {
    record: rec,
    key: [card.id, type, amount, ym, freq.mode, freq.everyN, endYM].join('|'),
    display: `${card.name || '未命名卡'} · ${type === 'in' ? '存入' : '取出'} ¥${fmt(amount)} · ${ym} ${freqText}${endYM ? ' ~ ' + endYM : ''}`,
    isDup: () => (card.flows || []).some(f => sameFlow(f, rec)),
  };
}

function balanceRec(cells, cols, ledger) {
  const rawCard = cell(cells, cols, 'card');
  if (!rawCard) throw new Error('银行卡为空');
  const card = findCard(ledger.cards || [], rawCard);
  const target = parseNumStrict(cell(cells, cols, 'balance'), '当前余额');
  if (target < 0) throw new Error('当前余额不能为负');
  const val = round2(target);
  const before = E.cardCurrent(card);
  const rec = { cardId: card.id, balance: val };
  return {
    record: rec,
    key: card.id,
    display: `${card.name || '未命名卡'}：¥${fmt(before)} → ¥${fmt(val)}${Math.abs(val - before) < 0.005 ? '（无变化）' : ''}`,
    isDup: () => false,
  };
}

function prepare(kind, text, ledger, opts) {
  opts = opts || {};
  const def = DEFS[kind];
  if (!def) return fatalPlan(kind, '不支持的导入类型');
  let table;
  try { table = parseTable(text); } catch (e) { return fatalPlan(kind, e.message); }
  const map = mapColumns(table[0].cells, def);
  if (map.missing.length) {
    return fatalPlan(kind, '表头缺少列：' + map.missing.join('、') + '。需要的列：' + def.requiredText);
  }
  ledger = ledger || {};
  const rows = [];
  const records = [];
  const seen = new Set();
  let errorCount = 0, dupCount = 0;
  const ctx = { newInvs: [] };
  const make = kind === 'trades' ? tradeRec : (kind === 'flows' ? flowRec : balanceRec);
  for (let i = 1; i < table.length; i++) {
    const tr = table[i];
    if (tr.cells.every(c => !c)) continue;
    try {
      const item = make(tr.cells, map.cols, ledger, ctx);
      if (seen.has(item.key)) throw new Error('与本次导入中的上一行重复');
      seen.add(item.key);
      if (item.isDup()) {
        dupCount++;
        rows.push({ line: tr.line, cls: 'dup', text: item.display, msg: '已存在，将跳过' });
        continue;
      }
      records.push(item.record);
      rows.push({ line: tr.line, cls: 'ok', text: item.display, msg: item.newInv ? '将新建持仓并导入' : '可导入' });
    } catch (e) {
      errorCount++;
      rows.push({
        line: tr.line,
        cls: 'err',
        text: tr.cells.filter(Boolean).join(' | ').slice(0, 140),
        msg: (e && e.message) || '解析失败',
      });
    }
  }
  return {
    kind, records, rows,
    newHoldings: ctx.newInvs,
    validCount: records.length,
    errorCount,
    dupCount,
    fatal: '',
  };
}

// 把银行卡校准到目标当前余额：无历史事件时直接改基准余额；有历史事件时在当月补一笔一次性调整流水
function calibrateCard(card, target) {
  const before = E.cardCurrent(card);
  target = round2(Math.max(0, num(target)));
  if (Math.abs(before - target) < 0.005) return { changed: false, before, after: before, target };
  const start = E.timelineStart(card);
  if (start >= CUR_YM) {
    card.balance = target;
  } else {
    const rate = E.rateAt(card, CUR_YM);
    const factor = 1 + num(rate) / 12;
    const rows = E.simulate(card, start, CUR_YM, num(card.balance));
    const last = rows[rows.length - 1];
    const rawAfter = last.before + last.inflow - last.outflow;
    const needAfter = target / factor;
    let delta = needAfter - rawAfter;
    if (Math.abs(delta) < 0.005) return { changed: false, before, after: E.cardCurrent(card), target };
    delta = round2(delta);
    const flow = {
      id: uid(),
      type: delta > 0 ? 'in' : 'out',
      amount: Math.abs(delta),
      mode: 'once',
      everyN: 1,
      startYM: CUR_YM,
      endYM: '',
      note: '余额校准',
    };
    card.flows = card.flows || [];
    card.flows.push(flow);
    card.flows.sort((x, y) => String(x.startYM).localeCompare(String(y.startYM)));
  }
  return { changed: true, before, after: E.cardCurrent(card), target };
}

function apply(kind, plan, ledger, opts) {
  opts = opts || {};
  const result = { added: 0, changed: 0, skipped: 0, created: 0, details: [] };
  if (!plan || !Array.isArray(plan.records)) return result;
  if (kind === 'trades') {
    ledger.investments = ledger.investments || [];
    (plan.newHoldings || []).forEach(inv => {
      if (!ledger.investments.some(x => x.id === inv.id)) {
        ledger.investments.push(inv);
        result.created++;
      }
    });
    plan.records.forEach(r => {
      const inv = ledger.investments.find(x => x.id === r.invId);
      if (!inv) { result.skipped++; return; }
      inv.trades = inv.trades || [];
      inv.trades.push({
        id: uid(), type: r.type, ymd: r.ymd, shares: r.shares,
        price: r.price, fee: r.fee, note: r.note || '',
      });
      result.added++;
    });
    if (result.added || result.created) E.normalizeInvTrades(ledger);
    return result;
  }
  if (kind === 'flows') {
    plan.records.forEach(r => {
      const card = (ledger.cards || []).find(x => x.id === r.cardId);
      if (!card) { result.skipped++; return; }
      card.flows = card.flows || [];
      card.flows.push({
        id: uid(), type: r.type, amount: r.amount, mode: r.mode,
        everyN: r.everyN, startYM: r.startYM, endYM: r.endYM || '',
        note: r.note || '',
      });
      card.flows.sort((x, y) => String(x.startYM).localeCompare(String(y.startYM)));
      result.added++;
    });
    return result;
  }
  if (kind === 'balances') {
    plan.records.forEach(r => {
      const card = (ledger.cards || []).find(x => x.id === r.cardId);
      if (!card) { result.skipped++; return; }
      const res = calibrateCard(card, r.balance);
      result.details.push({ cardId: card.id, name: card.name, before: res.before, after: res.after, target: res.target, changed: res.changed });
      if (res.changed) result.changed++;
    });
    return result;
  }
  return result;
}

module.exports = {
  TEMPLATES, KIND_TITLES,
  decodeBytes, parseTable, prepare, apply, calibrateCard,
  normDate, normMonth, parseFreq, parseFlowType, parseTradeType,
};
