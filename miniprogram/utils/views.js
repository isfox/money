/* 视图模型：把计算结果转成 WXML 直接可渲染的字符串与标记 */
const F = require('./format.js');
const E = require('./engine.js');
const {
  CUR_YM, TODAY, num, dec, fmt, fmt0, fmtShares, fmtUnit, pct,
  plColor, signedPct, signedFmt,
} = F;

function buildBanners(data, nowTs) {
  const t = nowTs || Date.now();
  const last = num(data.lastExport);
  const later = num(data.remindLater);
  let backup = false;
  let backupText = '';
  if (!(last && t - last < 30 * 86400000) && !(later && t - later < 7 * 86400000)) {
    const days = last ? Math.floor((t - last) / 86400000) : 0;
    backup = true;
    backupText = last ? `数据已 ${days} 天未备份，建议导出一份` : '还没备份过数据，建议导出一份';
  }
  return { demo: !!data.demo, backup, backupText };
}

/* ---------------- 通用：成员、日期、提醒 ---------------- */
function ownerLookup(members) {
  const map = {};
  (members || []).forEach(m => { if (m && m.id) map[m.id] = m.name || '未命名成员'; });
  return id => (id && map[id]) || '';
}

function daysFromToday(ymd) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  const [ty, tm, td] = TODAY.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(ty, tm - 1, td)) / 86400000);
}

// 每月固定还款日 → 今天起最近一次发生日期（日不超过 28）
function nextMonthlyDate(day) {
  const [y, m, d] = TODAY.split('-').map(Number);
  let ny = y, nm = m;
  if (d > day) { nm += 1; if (nm > 12) { nm = 1; ny += 1; } }
  return `${ny}-${String(nm).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function reminderWhenText(days) {
  if (days < 0) return `逾期 ${-days} 天`;
  if (days === 0) return '今天';
  if (days === 1) return '明天';
  return `${days} 天后`;
}

// 未来 45~60 天内的还款 / 缴费 / 到期提醒（本地计算，打开小程序时展示）
function buildReminders(data) {
  const rows = [];
  const push = (kind, title, desc, date, amountText) => {
    const days = daysFromToday(date);
    rows.push({
      key: `${kind}-${date}-${rows.length}`,
      kind,
      title,
      desc,
      date,
      dateText: date.slice(5),
      days,
      whenText: reminderWhenText(days),
      urgencyClass: days <= 3 ? 'urgent' : (days <= 7 ? 'soon' : ''),
      amountText: amountText || '',
    });
  };
  (data.mortgages || []).forEach(m => {
    const day = Math.round(num(m.payDay));
    if (day >= 1 && day <= 28) {
      const s = E.mortgageStatus(m);
      push('房贷', m.name || '房贷', `每月 ${day} 日还款`, nextMonthlyDate(day), s.nextPay > 0 ? '¥' + fmt0(s.nextPay) : '');
    }
  });
  (data.liabilities || []).forEach(l => {
    const day = Math.round(num(l.repayDay));
    if (day >= 1 && day <= 28) {
      push(l.category === '信用卡' ? '信用卡' : '还款', l.name || '负债', `每月 ${day} 日 · ${l.category || '其他'}`, nextMonthlyDate(day), num(l.balance) > 0 ? '¥' + fmt0(l.balance) : '');
    }
  });
  const freqText = p => (p.payFreq === 'month' ? '月缴' : '年缴');
  (data.policies || []).forEach(p => {
    if (p.nextPayDate) {
      const days = daysFromToday(p.nextPayDate);
      if (days >= -30 && days <= 60) {
        push('保费', (p.name || '保单') + ' 缴费', `被保人 ${p.insured || '—'} · ${freqText(p)}`, p.nextPayDate, num(p.premium) > 0 ? '¥' + fmt0(p.premium) : '');
      }
    }
    if (p.expireDate) {
      const days = daysFromToday(p.expireDate);
      if (days >= 0 && days <= 60) {
        push('到期', (p.name || '保单') + ' 到期', `被保人 ${p.insured || '—'} · 保障到期`, p.expireDate, '');
      }
    }
  });
  return rows.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.key.localeCompare(b.key));
}

function buildOverview(data) {
  const ms = E.mortgageStats(data.mortgages);
  const c = E.cardStats(data.cards);
  const iv = E.invStats(data.investments);
  const ext = E.extraStats(data);
  const lookup = ownerLookup(data.members);
  // 总资产 = 银行卡余额 + 投资持仓市值 + 其他资产 + 保单现金价值
  const extraAssetTotal = ext.totalAssets + ext.policyCash;
  const assets = c.total + iv.totalValue + extraAssetTotal;
  // 总负债 = 房贷剩余本金 + 其他负债
  const mortgageDebt = ms.remainPrincipal;
  const otherDebt = ext.totalLiabilities;
  const debt = mortgageDebt + otherDebt;
  const net = assets - debt;
  const scale = assets + debt;
  const assetPct = scale > 0 ? Math.round(assets / scale * 100) : 0;
  // 月度净现金流 = 银行卡月息 + 未来 12 个月计划存取净额的月均 − 下期月供 − 保费月均（年缴保费 ÷ 12）
  const planNet = num(c.avgMonthlyPlanNet);
  const monthlyPremium = ext.annualPremium / 12;
  const monthlyNet = c.monthly + planNet - ms.nextPay - monthlyPremium;
  const planNetText = Math.abs(planNet) < 0.005
    ? '¥0'
    : (planNet < 0 ? '−' : '+') + '¥' + fmt(Math.abs(planNet));

  // 净资产公式：按已录入的项目动态拼接
  const assetTerms = [`存款 ¥${fmt0(c.total)}`, `投资 ¥${fmt0(iv.totalValue)}`];
  if (ext.assets.length || ext.totalAssets > 0) assetTerms.push(`其他资产 ¥${fmt0(ext.totalAssets)}`);
  if (ext.policyCash > 0) assetTerms.push(`保单现金 ¥${fmt0(ext.policyCash)}`);
  const debtTerms = [`房贷 ¥${fmt0(mortgageDebt)}`];
  if (ext.liabilities.length || otherDebt > 0) debtTerms.push(`其他负债 ¥${fmt0(otherDebt)}`);
  const netFormula = `${assetTerms.join(' + ')} − ${debtTerms.join(' − ')}`;

  const cardRows = (data.cards || []).map(card => {
    const cur = E.cardCurrent(card);
    const rate = E.rateAt(card, CUR_YM);
    const owner = lookup(card.ownerId);
    return {
      id: card.id,
      name: card.name || '未命名',
      bank: card.bank || '未填写银行',
      ownerName: owner,
      initial: (card.bank || card.name || '卡').trim().slice(0, 1),
      desc: `年利率 ${pct(rate)}% · 月息 ¥${fmt0(cur * rate / 12)}${owner ? ' · 归属 ' + owner : ''}`,
      balance: fmt0(cur),
    };
  });
  const mortgageRows = ms.list.map(({ m, s }) => {
    const owner = lookup(m.ownerId);
    return {
      id: m.id,
      name: m.name,
      desc: `${pct(m.annualRate)}% · ${m.termYears} 年 · ${m.method === 'equal' ? '等额本金' : '等额本息'} · 剩 ${s.monthsLeft} 期${owner ? ' · 归属 ' + owner : ''}`,
      remainTotal: fmt0(s.remainTotal),
    };
  });

  // 成员资产汇总（按 ownerId 汇总 资产 − 负债）
  const memberRows = [];
  if ((data.members || []).length) {
    const totals = {};
    const bucket = id => {
      const key = id || '';
      if (!totals[key]) totals[key] = { assets: 0, debt: 0 };
      return totals[key];
    };
    (data.cards || []).forEach(card => { bucket(card.ownerId).assets += E.cardCurrent(card); });
    (iv.items || []).forEach(x => { bucket(x.ownerId).assets += num(x.value); });
    (ext.assets || []).forEach(a => { bucket(a.ownerId).assets += num(a.value); });
    (ext.policies || []).forEach(p => { bucket(p.ownerId).assets += num(p.cashValue); });
    (data.mortgages || []).forEach(m => { bucket(m.ownerId).debt += E.mortgageStatus(m).remainPrincipal; });
    (ext.liabilities || []).forEach(l => { bucket(l.ownerId).debt += num(l.balance); });
    const pushMember = (key, name, initial) => {
      const t = totals[key] || { assets: 0, debt: 0 };
      const mNet = t.assets - t.debt;
      memberRows.push({
        key: key || 'shared',
        name,
        initial,
        netText: (mNet < 0 ? '−' : '') + '¥' + fmt(Math.abs(mNet)),
        netColor: mNet < 0 ? '#B4632F' : '#2E7D5B',
        desc: `资产 ¥${fmt0(t.assets)} · 负债 ¥${fmt0(t.debt)}`,
      });
    };
    (data.members || []).forEach(m => pushMember(m.id, m.name || '未命名成员', (m.name || '成').trim().slice(0, 1)));
    const shared = totals[''];
    if (shared && (Math.abs(shared.assets) > 0.005 || Math.abs(shared.debt) > 0.005)) {
      pushMember('', '共同 / 未指定', '共');
    }
  }

  const reminders = buildReminders(data);
  const reminderRows = reminders.slice(0, 5);

  return {
    analysis: buildAnalysis(data),
    net: fmt(net),
    netSign: net < 0 ? '−' : '',
    netAbs: fmt(Math.abs(net)),
    totalAssets: fmt0(assets),
    cardsTotal: fmt0(c.total),
    investValue: fmt0(iv.totalValue),
    otherAssetTotal: fmt0(ext.totalAssets),
    policyCashTotal: fmt0(ext.policyCash),
    netFormula,
    remainPrincipal: fmt0(mortgageDebt),
    totalDebt: fmt0(debt),
    otherDebtTotal: fmt0(otherDebt),
    monthlyCost: fmt0(ms.nextPay),
    monthlyIncome: fmt0(c.monthly),
    monthlyPlanNetText: planNetText,
    hasPlanFlow: Math.abs(planNet) >= 0.005,
    monthlyPremiumText: fmt0(monthlyPremium),
    hasPremium: ext.annualPremium > 0,
    annualPremium: fmt0(ext.annualPremium),
    monthlyNetText: (monthlyNet < 0 ? '−' : (monthlyNet > 0 ? '+' : '')) + '¥' + fmt(Math.abs(monthlyNet)),
    // 月度净现金流：盈余用松绿、缺口用赭石（不与涨红跌绿混淆）
    monthlyNetColor: monthlyNet > 0 ? '#2E7D5B' : (monthlyNet < 0 ? '#B4632F' : '#7C8494'),
    hasBreakdown: scale > 0,
    assetPct,
    debtPct: 100 - assetPct,
    hasMembers: memberRows.length > 0,
    memberRows,
    hasReminders: reminderRows.length > 0,
    reminderRows,
    reminderCount: reminders.length,
    reminderMore: reminders.length > reminderRows.length,
    reminderMoreCount: reminders.length - reminderRows.length,
    cardCount: (data.cards || []).length,
    cardRows,
    invest: iv.items.length ? {
      has: true,
      count: iv.items.length,
      totalCost: fmt0(iv.totalCost),
      totalValue: fmt0(iv.totalValue),
      profitText: signedFmt(iv.totalProfit),
      rateText: signedPct(iv.totalRate),
      profitColor: plColor(iv.totalProfit),
    } : { has: false },
    mortgageRows,
    mortgageCount: ms.count,
    mortgageTotal: fmt0(ms.remainTotal),
  };
}

function buildMortgage(data, ui, m, settings) {
  if (!m) return { has: false };
  const s = E.mortgageStatus(m);
  const ms = E.mortgageStats(data.mortgages);
  const lookup = ownerLookup(data.members);
  const methodName = m.method === 'equal' ? '等额本金' : '等额本息';
  const events = (m.events || []).slice().sort((a, b) => String(a.ym).localeCompare(String(b.ym)));
  const allFuture = s.rows.filter(r => r.ym >= CUR_YM);
  const schedule = ui.showAll ? s.rows : allFuture.slice(0, 12);
  const bits = [];
  const owner = lookup(m.ownerId);
  if (owner) bits.push('归属 ' + owner);
  if (m.payDay) bits.push('每月 ' + m.payDay + ' 日还款');
  return {
    has: true,
    count: ms.count,
    list: ms.list.map(({ m: x, s: xs }) => {
      const owner = lookup(x.ownerId);
      return {
        id: x.id,
        name: x.name,
        isCurrent: x.id === m.id,
        desc: `¥${fmt0(x.principal)} · ${pct(x.annualRate)}% · ${x.method === 'equal' ? '等额本金' : '等额本息'}${owner ? ' · ' + owner : ''}`,
        ratePct: pct(x.annualRate),
        methodShort: x.method === 'equal' ? '等额本金' : '等额本息',
        remainTotal: fmt0(xs.remainTotal),
        nextPay: fmt0(xs.nextPay),
      };
    }),
    showGrandTotal: ms.count > 1,
    grandRemainTotal: fmt0(ms.remainTotal),
    grandNextPay: fmt0(ms.nextPay),
    current: {
      name: m.name,
      methodName,
      ownerName: lookup(m.ownerId),
      extraDesc: bits.join(' · '),
      payDay: m.payDay || 0,
      ratePct: pct(m.annualRate),
      remainTotal: fmt(s.remainTotal),
      remainPrincipal: fmt0(s.remainPrincipal),
      futureInterest: fmt0(s.futureInterest),
      progressPct: (s.progress * 100).toFixed(1),
      progressWidth: (s.progress * 100).toFixed(1) + '%',
      nextPay: fmt0(s.nextPay),
      monthsLeft: s.monthsLeft,
      paidInterest: fmt0(s.paidInterest),
      paidPrepay: fmt0(s.paidPrepay),
    },
    events: events.map((e, i) => ({
      id: e.id,
      type: e.type,
      icon: e.type === 'rate' ? '%' : '↘',
      title: e.type === 'rate' ? '利率调整为 ' + pct(e.rate) + '%' : '提前还款 ¥' + fmt0(e.amount),
      tagText: e.type === 'rate' ? '利率' : '提前还款',
      tagClass: e.type === 'rate' ? '' : 'o',
      desc: `${e.ym} 生效${e.type === 'prepay' ? ' · ' + (e.mode === 'shorten' ? '缩短年限' : '减少月供') : ' · 月供重新计算'}`,
      isLast: i === events.length - 1,
    })),
    schedule: schedule.map(r => ({
      idx: r.idx,
      ym: r.ym,
      note: r.note || '',
      pay: fmt0(r.pay),
      principal: fmt0(r.principal),
      interest: fmt0(r.interest),
      remaining: fmt0(r.remaining),
      rowClass: r.ym < CUR_YM ? 'past' : (r.ym === CUR_YM ? 'now' : ''),
    })),
    showAll: ui.showAll,
    futureCount: allFuture.length,
    showMoreNote: !ui.showAll && allFuture.length > 12,
    collapseSettings: ui.collapseSettings,
    settings: ui.collapseSettings ? null : settings,
  };
}

function buildCards(data, ui) {
  const cards = data.cards || [];
  const c = E.cardStats(cards);
  const lookup = ownerLookup(data.members);
  const combined = ui.cardShowAll ? c.combined : c.combined.slice(0, 6);
  const cardVMs = cards.map(card => {
    const pj = E.projectCard(card, 12);
    const cur = E.cardCurrent(card);
    const thisNet = E.flowNetAt(card, CUR_YM);
    const nowRate = E.rateAt(card, CUR_YM);
    const owner = lookup(card.ownerId);
    return {
      id: card.id,
      name: card.name || '未命名',
      bank: card.bank || '未填写银行',
      ownerName: owner,
      ownerText: owner ? ' · 归属 ' + owner : '',
      initial: (card.bank || card.name || '卡').trim().slice(0, 1),
      ratePct: pct(nowRate),
      monthlyInterest: fmt0(cur * nowRate / 12),
      current: fmt0(cur),
      thisNetShow: !!thisNet,
      thisNetText: `本月${thisNet > 0 ? '存入' : '取出'} ¥${fmt0(Math.abs(thisNet))}${num(card.balance) !== cur ? ` · 基准余额 ¥${fmt0(card.balance)}` : ''}`,
      thisNetColor: thisNet > 0 ? F.GREEN : F.ORANGE,
      flows: (card.flows || []).map(f => ({ id: f.id, desc: E.flowDesc(f) })),
      rates: (card.rateEvents || []).map(e => ({ id: e.id, text: `利率 ${pct(e.rate)}% · ${e.ym} 起` })),
      finalBalance: fmt0(pj.finalBalance),
      totalInterest: fmt0(pj.totalInterest),
    };
  });
  return {
    total: fmt(c.total),
    cardCount: cards.length,
    monthly: fmt0(c.monthly),
    futureInterest: fmt0(c.futureInterest),
    futureBalance: fmt(c.futureBalance),
    cards: cardVMs,
    tableRows: combined.map(r => ({
      ym: r.ym,
      inflow: r.inflow ? '+' + fmt0(r.inflow) : '—',
      outflow: r.outflow ? '−' + fmt0(r.outflow) : '—',
      interest: fmt0(r.interest),
      balance: fmt0(r.balance),
    })),
    cardShowAll: ui.cardShowAll,
  };
}

function invTypeTag(x) {
  if (x.type === 'stock') return { tagText: '股票', tagClass: '' };
  return (x.fundKind || 'equity') === 'bond'
    ? { tagText: '债券基金', tagClass: 'o' }
    : { tagText: '权益基金', tagClass: 'g' };
}

function dayPnLLabel(x) {
  if (x.type !== 'fund') return '当日';
  const d = String(x.priceDate || '');
  if (!d) return '最新净值日';
  if (d === TODAY) return '当日净值';
  return d.slice(5) + ' 净值日';
}

function isStaleFund(x) {
  return x.type === 'fund' && !!x.priceDate && String(x.priceDate) !== TODAY;
}

function invCardVM(x) {
  const tag = invTypeTag(x);
  const stale = isStaleFund(x);
  const hasDay = !stale && num(x.prev) > 0;
  const hasBreakeven = num(x.float) < 0 && num(x.breakeven) > 0;
  const hasRealized = !!num(x.realized);
  const meta = `${x.type === 'fund' ? '单位净值' : '现价'} ¥${fmtUnit(x.price)}${x.priceDate ? ' · 截至 ' + x.priceDate : ''}${x.ownerName ? ' · 归属 ' + x.ownerName : ''}${x.note ? ' · ' + x.note : ''}`;
  return {
    id: x.id,
    name: x.name || x.code || '未命名',
    code: x.code || '无代码',
    tagText: tag.tagText,
    tagClass: tag.tagClass,
    sharesText: fmtShares(x.shares),
    costPriceText: fmtUnit(x.costPrice),
    value: fmt(x.value),
    floatText: signedFmt(x.float),
    rateText: signedPct(x.rate),
    floatColor: plColor(x.float),
    stale,
    hasDay,
    dayLabel: dayPnLLabel(x),
    dayProfitText: signedFmt(x.dayProfit),
    dayRateText: signedPct(x.dayRate),
    dayColor: plColor(x.dayProfit),
    hasBreakeven,
    breakevenText: hasBreakeven ? (x.breakeven * 100).toFixed(2) : '',
    hasRealized,
    realizedText: hasRealized ? signedFmt(x.realized) : '',
    realizedColor: plColor(x.realized),
    metaText: meta,
    tradesLabel: `流水${x.trades && x.trades.length ? '(' + x.trades.length + ')' : ''}`,
  };
}

function groupVM(g, key, label) {
  return {
    key: key || '',
    label: label || '',
    count: g.count,
    value: fmt0(g.value),
    dayText: signedFmt(g.day),
    dayColor: plColor(g.day),
    staleNote: g.stale ? `（${g.stale} 只净值未出未计入）` : '',
    floatText: signedFmt(g.float),
    realizedText: g.realized ? ' · 已实现 ' + signedFmt(g.realized) : '',
    rateText: signedPct(g.rate),
    rateColor: plColor(g.rate),
  };
}

function buildInvest(data) {
  const st = E.invStats(data.investments);
  const lookup = ownerLookup(data.members);
  const items = st.items.map(x => Object.assign({}, x, { ownerName: lookup(x.ownerId) }));
  const equity = items.filter(x => x.type === 'fund' && (x.fundKind || 'equity') === 'equity').map(invCardVM);
  const bond = items.filter(x => x.type === 'fund' && x.fundKind === 'bond').map(invCardVM);
  const stock = items.filter(x => x.type === 'stock').map(invCardVM);
  return {
    totalValue: fmt(st.totalValue),
    count: items.length,
    totalCost: fmt0(st.totalCost),
    totalProfitText: signedFmt(st.totalProfit),
    totalProfitColor: st.totalProfit >= 0 ? '#F5BAAD' : '#A7D9BF',
    totalDayText: signedFmt(st.totalDay),
    totalDayRate: signedPct(st.totalDayRate),
    totalDayColor: plColor(st.totalDay),
    staleCount: st.staleCount,
    staleMark: st.staleCount ? ' *' : '',
    staleNote: st.staleCount ? `* 有 ${st.staleCount} 只基金今日净值尚未公布，其涨跌未计入当日盈亏（净值更新后刷新即计入）。` : '',
    totalFloatText: signedFmt(st.totalFloat),
    totalFloatColor: plColor(st.totalFloat),
    totalRealizedText: signedFmt(st.totalRealized),
    totalRealizedColor: plColor(st.totalRealized),
    totalRateText: signedPct(st.totalRate),
    totalRateColor: plColor(st.totalRate),
    equity: groupVM(st.equityFund, 'equity', '权益类基金'),
    bond: groupVM(st.bondFund, 'bond', '债券类基金'),
    stock: groupVM(st.stock, 'stock', '股票'),
    groups: [
      groupVM(st.equityFund, 'equity', '权益类基金'),
      groupVM(st.bondFund, 'bond', '债券类基金'),
      groupVM(st.stock, 'stock', '股票'),
    ],
    items: { equity, bond, stock },
  };
}

/* ---------------- 资产分析（基于已录入数据的粗略体检） ---------------- */
function buildAnalysis(data) {
  const ms = E.mortgageStats(data.mortgages);
  const c = E.cardStats(data.cards);
  const iv = E.invStats(data.investments);
  const ext = E.extraStats(data);
  const hasAny = (data.cards || []).length || (data.mortgages || []).length ||
    (data.investments || []).length || ext.assets.length || ext.liabilities.length || ext.policies.length;
  if (!hasAny) {
    return { has: false, rows: [], summaryText: '', summaryStatus: 'info', footnote: '' };
  }
  const assets = c.total + iv.totalValue + ext.totalAssets + ext.policyCash;
  const mortgageDebt = ms.remainPrincipal;
  const otherDebt = ext.totalLiabilities;
  const totalDebt = mortgageDebt + otherDebt;
  const monthlyPremium = ext.annualPremium / 12;
  const planNet = num(c.avgMonthlyPlanNet);
  const monthlyNet = c.monthly + planNet - ms.nextPay - monthlyPremium;
  const rows = [];

  // 1. 月度净现金流（与总览口径一致）
  const planTxt = Math.abs(planNet) < 0.005 ? '¥0' : (planNet < 0 ? '−' : '+') + '¥' + fmt(Math.abs(planNet));
  const flowBits = [`存款月息 ¥${fmt0(c.monthly)}`, `计划存取月均 ${planTxt}`, `下期月供 ¥${fmt0(ms.nextPay)}`];
  if (monthlyPremium > 0.005) flowBits.push(`保费月均 ¥${fmt0(monthlyPremium)}`);
  rows.push({
    key: 'cashflow',
    title: '月度账面现金流',
    value: (monthlyNet < 0 ? '−' : (monthlyNet > 0 ? '+' : '')) + '¥' + fmt(Math.abs(monthlyNet)),
    status: monthlyNet > 0.005 ? 'good' : 'info',
    statusText: monthlyNet > 0.005 ? '账面盈余' : (monthlyNet < -0.005 ? '需收入补足' : '账面持平'),
    hint: '未计工资等收入；' + flowBits.join(' · '),
  });

  // 2. 资产负债率 = 总负债 ÷ 总资产
  if (totalDebt <= 0.005) {
    rows.push({
      key: 'debt-ratio',
      title: '资产负债率',
      value: '0%',
      status: 'good',
      statusText: '无负债',
      hint: '当前没有房贷或其他负债',
    });
  } else if (assets <= 0.005) {
    rows.push({
      key: 'debt-ratio',
      title: '资产负债率',
      value: '—',
      status: 'danger',
      statusText: '资不抵债',
      hint: `总负债 ¥${fmt0(totalDebt)}，暂无资产记录`,
    });
  } else {
    const r = totalDebt / assets * 100;
    const st = r <= 30 ? ['good', '稳健'] : r <= 50 ? ['info', '适中'] : r <= 70 ? ['warn', '偏高'] : ['danger', '较高'];
    rows.push({
      key: 'debt-ratio',
      title: '资产负债率',
      value: r.toFixed(1) + '%',
      status: st[0],
      statusText: st[1],
      hint: `总负债 ¥${fmt0(totalDebt)}（房贷 ¥${fmt0(mortgageDebt)} + 其他 ¥${fmt0(otherDebt)}）÷ 总资产 ¥${fmt0(assets)}`,
    });
  }

  // 3. 应急金可支撑月数 =（存款 + 银行理财）÷（下期月供 + 保费月均）
  const bankWealth = ext.assets.filter(a => a.category === '银行理财').reduce((s, a) => s + num(a.value), 0);
  const liquid = c.total + bankWealth;
  const fixedOut = ms.nextPay + monthlyPremium;
  if (fixedOut <= 0.005) {
    rows.push({
      key: 'emergency',
      title: '应急金可支撑',
      value: '—',
      status: 'info',
      statusText: '无固定支出',
      hint: '暂无月供与保费支出，无需计算应急金覆盖',
    });
  } else {
    const months = liquid / fixedOut;
    const st = months >= 6 ? ['good', '充足'] : months >= 3 ? ['warn', '一般'] : ['danger', '偏紧'];
    rows.push({
      key: 'emergency',
      title: '应急金可支撑',
      value: (months >= 99 ? '99+' : months.toFixed(1)) + ' 个月',
      status: st[0],
      statusText: st[1],
      hint: `可用资金 ¥${fmt0(liquid)}（存款 + 银行理财）÷ 每月固定支出 ¥${fmt0(fixedOut)}（月供 + 保费月均）`,
    });
  }

  // 4. 房贷保障覆盖 = 寿险/重疾险/意外险保额合计 ÷ 房贷剩余本金
  const COVER_CATS = { '寿险': 1, '重疾险': 1, '意外险': 1 };
  const coverSum = ext.policies
    .filter(p => COVER_CATS[p.category])
    .reduce((s, p) => s + num(p.coverage), 0);
  if (mortgageDebt > 0.005) {
    if (coverSum <= 0.005) {
      rows.push({
        key: 'coverage',
        title: '房贷保障覆盖',
        value: '0%',
        status: 'info',
        statusText: ext.policies.length ? '未见保障保额' : '未录保单',
        hint: `房贷剩余本金 ¥${fmt0(mortgageDebt)}；仅统计寿险 / 重疾险 / 意外险保额，可在「家底」录入保单`,
      });
    } else {
      const ratio = coverSum / mortgageDebt * 100;
      const st = ratio >= 100 ? ['good', '已覆盖'] : ratio >= 50 ? ['warn', '部分覆盖'] : ['danger', '缺口较大'];
      rows.push({
        key: 'coverage',
        title: '房贷保障覆盖',
        value: Math.round(ratio) + '%',
        status: st[0],
        statusText: st[1],
        hint: `寿险 / 重疾 / 意外保额 ¥${fmt0(coverSum)} ÷ 房贷剩余本金 ¥${fmt0(mortgageDebt)}`,
      });
    }
  }

  // 5. 房产集中度 = 家底「房产市值」÷ 总资产
  const realEstate = ext.assets.filter(a => a.category === '房产市值').reduce((s, a) => s + num(a.value), 0);
  if (realEstate > 0.005 && assets > 0.005) {
    const r = realEstate / assets * 100;
    const st = r >= 70 ? ['warn', '高度集中'] : r >= 50 ? ['info', '偏高'] : ['good', '适中'];
    rows.push({
      key: 'concentration',
      title: '房产集中度',
      value: r.toFixed(1) + '%',
      status: st[0],
      statusText: st[1],
      hint: `房产市值 ¥${fmt0(realEstate)} ÷ 总资产 ¥${fmt0(assets)}`,
    });
  }

  // 6. 高息负债占比 = 信用卡 / 消费贷 ÷ 总负债（仅在有其他负债时展示）
  if (ext.liabilities.length && totalDebt > 0.005) {
    const HIGH_CATS = { '信用卡': 1, '消费贷': 1 };
    const highDebt = ext.liabilities
      .filter(l => HIGH_CATS[l.category])
      .reduce((s, l) => s + num(l.balance), 0);
    if (highDebt <= 0.005) {
      rows.push({
        key: 'high-debt',
        title: '高息负债占比',
        value: '0%',
        status: 'good',
        statusText: '无高息负债',
        hint: '其他负债中未记录信用卡或消费贷',
      });
    } else {
      const r = highDebt / totalDebt * 100;
      const st = r <= 5 ? ['good', '较低'] : r <= 15 ? ['warn', '偏高'] : ['danger', '较高'];
      rows.push({
        key: 'high-debt',
        title: '高息负债占比',
        value: r.toFixed(1) + '%',
        status: st[0],
        statusText: st[1],
        hint: `信用卡 / 消费贷 ¥${fmt0(highDebt)} ÷ 总负债 ¥${fmt0(totalDebt)}`,
      });
    }
  }

  const dangerCount = rows.filter(r => r.status === 'danger').length;
  const warnCount = rows.filter(r => r.status === 'warn').length;
  const summaryStatus = dangerCount > 0 ? 'danger' : (warnCount > 0 ? 'warn' : 'good');
  const summaryText = dangerCount > 0
    ? `${dangerCount} 项需留意`
    : (warnCount > 0 ? `${warnCount} 项可留意` : '整体稳健');
  return {
    has: rows.length > 0,
    rows,
    dangerCount,
    warnCount,
    summaryStatus,
    summaryText,
    footnote: '按已录入数据粗算，未计入工资等收入与日常支出；阈值仅为常见经验参考，不构成财务建议。',
  };
}

function buildExtra(data) {
  const ext = E.extraStats(data);
  const lookup = ownerLookup(data.members);
  const ownerText = id => lookup(id) || '共同 / 未指定';
  const assets = ext.assets.map(a => ({
    id: a.id,
    name: a.name,
    category: a.category || '其他',
    initial: (a.category || a.name || '资').trim().slice(0, 1),
    valueText: fmt0(a.value),
    ownerName: ownerText(a.ownerId),
    desc: `${a.category || '其他'} · 归属 ${ownerText(a.ownerId)}${a.note ? ' · ' + a.note : ''}`,
    note: a.note || '',
  }));
  const liabilities = ext.liabilities.map(l => ({
    id: l.id,
    name: l.name,
    category: l.category || '其他',
    initial: (l.category || l.name || '债').trim().slice(0, 1),
    balanceText: fmt0(l.balance),
    ownerName: ownerText(l.ownerId),
    repayDayText: l.repayDay ? `每月 ${l.repayDay} 日还款` : '未设还款日',
    desc: `${l.category || '其他'} · 归属 ${ownerText(l.ownerId)}${l.repayDay ? ' · 每月 ' + l.repayDay + ' 日还款' : ''}${l.note ? ' · ' + l.note : ''}`,
    note: l.note || '',
  }));
  const policies = ext.policies.map(p => {
    const freqText = p.payFreq === 'month' ? '月缴' : '年缴';
    const premiumText = `¥${fmt0(p.premium)}/${p.payFreq === 'month' ? '月' : '年'}`;
    const metaParts = [`保费 ${premiumText}`];
    if (num(p.coverage) > 0) metaParts.push(`保额 ¥${fmt0(p.coverage)}`);
    if (p.nextPayDate) metaParts.push(`下次缴费 ${p.nextPayDate}`);
    if (p.expireDate) metaParts.push(`保障至 ${p.expireDate}`);
    if (num(p.cashValue) > 0) metaParts.push(`现金价值 ¥${fmt0(p.cashValue)}`);
    return {
      id: p.id,
      name: p.name,
      category: p.category || '其他',
      tagText: p.category || '其他',
      initial: (p.category || p.name || '保').trim().slice(0, 1),
      insured: p.insured || '—',
      ownerName: ownerText(p.ownerId),
      coverageText: fmt0(p.coverage),
      premiumText: fmt0(p.premium),
      freqText,
      cashValueText: fmt0(p.cashValue),
      nextPayDate: p.nextPayDate || '',
      expireDate: p.expireDate || '',
      desc: `被保人 ${p.insured || '—'} · 归属 ${ownerText(p.ownerId)}`,
      metaText: metaParts.join(' · '),
      note: p.note || '',
    };
  });
  const assetSum = ext.totalAssets + ext.policyCash;
  const netExtra = assetSum - ext.totalLiabilities;
  return {
    assets,
    liabilities,
    policies,
    assetCount: assets.length,
    liabilityCount: liabilities.length,
    policyCount: policies.length,
    totalCount: assets.length + liabilities.length + policies.length,
    assetTotal: fmt0(ext.totalAssets),
    liabilityTotal: fmt0(ext.totalLiabilities),
    policyCash: fmt0(ext.policyCash),
    assetSumText: fmt0(assetSum),
    netExtraText: (netExtra < 0 ? '−' : '') + '¥' + fmt(Math.abs(netExtra)),
    netExtraColor: netExtra < 0 ? '#F0B08F' : '#F2E3C4',
    annualPremium: fmt0(ext.annualPremium),
    monthlyPremium: fmt0(ext.annualPremium / 12),
    hasAssets: assets.length > 0,
    hasLiabilities: liabilities.length > 0,
    hasPolicies: policies.length > 0,
    hasPremium: ext.annualPremium > 0,
    isEmpty: !assets.length && !liabilities.length && !policies.length,
  };
}

module.exports = {
  buildBanners, buildOverview, buildMortgage, buildCards, buildInvest, buildExtra, buildAnalysis,
  invCardVM, dayPnLLabel, isStaleFund,
};
