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

function buildOverview(data) {
  const ms = E.mortgageStats(data.mortgages);
  const c = E.cardStats(data.cards);
  const iv = E.invStats(data.investments);
  const debt = ms.remainPrincipal;
  // 总资产 = 银行卡余额 + 投资持仓市值；净资产 = 总资产 − 房贷剩余本金
  const assets = c.total + iv.totalValue;
  const net = assets - debt;
  const scale = assets + debt;
  const assetPct = scale > 0 ? Math.round(assets / scale * 100) : 0;
  // 月度净现金流 = 银行卡月息 + 未来 12 个月计划存取净额的月均 − 下期月供
  const planNet = num(c.avgMonthlyPlanNet);
  const monthlyNet = c.monthly + planNet - ms.nextPay;
  const planNetText = Math.abs(planNet) < 0.005
    ? '¥0'
    : (planNet < 0 ? '−' : '+') + '¥' + fmt(Math.abs(planNet));
  const cardRows = (data.cards || []).map(card => {
    const cur = E.cardCurrent(card);
    const rate = E.rateAt(card, CUR_YM);
    return {
      id: card.id,
      name: card.name || '未命名',
      bank: card.bank || '未填写银行',
      initial: (card.bank || card.name || '卡').trim().slice(0, 1),
      desc: `年利率 ${pct(rate)}% · 月息 ¥${fmt0(cur * rate / 12)}`,
      balance: fmt0(cur),
    };
  });
  const mortgageRows = ms.list.map(({ m, s }) => ({
    id: m.id,
    name: m.name,
    desc: `${pct(m.annualRate)}% · ${m.termYears} 年 · ${m.method === 'equal' ? '等额本金' : '等额本息'} · 剩 ${s.monthsLeft} 期`,
    remainTotal: fmt0(s.remainTotal),
  }));
  return {
    net: fmt(net),
    netSign: net < 0 ? '−' : '',
    netAbs: fmt(Math.abs(net)),
    totalAssets: fmt0(assets),
    cardsTotal: fmt0(c.total),
    investValue: fmt0(iv.totalValue),
    netFormula: `存款 ¥${fmt0(c.total)} + 投资 ¥${fmt0(iv.totalValue)} − 房贷剩余本金`,
    remainPrincipal: fmt0(debt),
    monthlyCost: fmt0(ms.nextPay),
    monthlyIncome: fmt0(c.monthly),
    monthlyPlanNetText: planNetText,
    hasPlanFlow: Math.abs(planNet) >= 0.005,
    monthlyNetText: (monthlyNet < 0 ? '−' : (monthlyNet > 0 ? '+' : '')) + '¥' + fmt(Math.abs(monthlyNet)),
    // 月度净现金流：盈余用松绿、缺口用赭石（不与涨红跌绿混淆）
    monthlyNetColor: monthlyNet > 0 ? '#2E7D5B' : (monthlyNet < 0 ? '#B4632F' : '#7C8494'),
    hasBreakdown: scale > 0,
    assetPct,
    debtPct: 100 - assetPct,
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
  const methodName = m.method === 'equal' ? '等额本金' : '等额本息';
  const events = (m.events || []).slice().sort((a, b) => String(a.ym).localeCompare(String(b.ym)));
  const allFuture = s.rows.filter(r => r.ym >= CUR_YM);
  const schedule = ui.showAll ? s.rows : allFuture.slice(0, 12);
  return {
    has: true,
    count: ms.count,
    list: ms.list.map(({ m: x, s: xs }) => ({
      id: x.id,
      name: x.name,
      isCurrent: x.id === m.id,
      desc: `¥${fmt0(x.principal)} · ${pct(x.annualRate)}% · ${x.method === 'equal' ? '等额本金' : '等额本息'}`,
      ratePct: pct(x.annualRate),
      methodShort: x.method === 'equal' ? '等额本金' : '等额本息',
      remainTotal: fmt0(xs.remainTotal),
      nextPay: fmt0(xs.nextPay),
    })),
    showGrandTotal: ms.count > 1,
    grandRemainTotal: fmt0(ms.remainTotal),
    grandNextPay: fmt0(ms.nextPay),
    current: {
      name: m.name,
      methodName,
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
  const combined = ui.cardShowAll ? c.combined : c.combined.slice(0, 6);
  const cardVMs = cards.map(card => {
    const pj = E.projectCard(card, 12);
    const cur = E.cardCurrent(card);
    const thisNet = E.flowNetAt(card, CUR_YM);
    const nowRate = E.rateAt(card, CUR_YM);
    return {
      id: card.id,
      name: card.name || '未命名',
      bank: card.bank || '未填写银行',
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
  const meta = `${x.type === 'fund' ? '单位净值' : '现价'} ¥${fmtUnit(x.price)}${x.priceDate ? ' · 截至 ' + x.priceDate : ''}${x.note ? ' · ' + x.note : ''}`;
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
  const items = st.items;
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

module.exports = {
  buildBanners, buildOverview, buildMortgage, buildCards, buildInvest,
  invCardVM, dayPnLLabel, isStaleFund,
};
