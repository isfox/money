/* 基础工具：常量、数字解析与格式化、日期运算、涨跌配色 */
const NOW = new Date();
const CUR_YM = `${NOW.getFullYear()}-${String(NOW.getMonth() + 1).padStart(2, '0')}`;
const TODAY = `${CUR_YM}-${String(NOW.getDate()).padStart(2, '0')}`;

const uid = () => Math.random().toString(36).slice(2, 9);
const num = v => Number(v) || 0;
// 解析输入框数字：容忍千分位逗号与空白，保留小数
const dec = v => Number(String(v == null ? '' : v).replace(/[,，\s]/g, '')) || 0;
// 利率统一保留 10 位小数，消除 2.9/100=0.028999999999999998 这类浮点误差
const normRate = v => Math.round(num(v) * 1e10) / 1e10;

function addCommas(intStr) {
  return intStr.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function fmtWith(n, minFrac, maxFrac) {
  const v = num(n);
  const sign = v < 0 ? '-' : '';
  let s = Math.abs(v).toFixed(maxFrac);
  let intPart = s;
  let frac = '';
  const dot = s.indexOf('.');
  if (dot >= 0) {
    intPart = s.slice(0, dot);
    frac = s.slice(dot + 1);
  }
  while (frac.length > minFrac && frac.endsWith('0')) frac = frac.slice(0, -1);
  return sign + addCommas(intPart) + (frac ? '.' + frac : '');
}

const fmt = n => fmtWith(n, 2, 2);
const fmt0 = n => {
  const v = Math.round(num(n));
  const sign = (v < 0 || (v === 0 && num(n) < 0)) ? '-' : '';
  return sign + addCommas(String(Math.abs(v)));
};
// 份额/股数保留小数（基金份额常见 4 位小数），最多 8 位，不四舍五入成整数
const fmtShares = n => fmtWith(n, 0, 8);
// 单位净值/成本单价：基金净值多为 4 位小数，至少 2 位、最多 6 位
const fmtUnit = n => fmtWith(n, 2, 6);

const pct = v => (num(v) * 100).toFixed(4).replace(/0+$/, '').replace(/\.$/, '');

const RED = '#C0432F';
const GREEN = '#2E7D5B';
const MUTED = '#7C8494';
const ORANGE = '#B4632F';
// 涨红跌绿（中国习惯）
const plColor = v => (num(v) > 0 ? RED : (num(v) < 0 ? GREEN : MUTED));
const signedPct = v => (num(v) > 0 ? '+' : '') + (num(v) * 100).toFixed(2) + '%';
const signedFmt = n => (num(n) > 0 ? '+' : '') + fmt(n);

function addMonths(ym, k) {
  const [y, m] = String(ym).split('-').map(Number);
  const t = (y || 2020) * 12 + ((m || 1) - 1) + k;
  return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`;
}

function monthDiff(a, b) {
  const [ay, am] = String(a).split('-').map(Number);
  const [by, bm] = String(b).split('-').map(Number);
  return (by - ay) * 12 + (bm - am);
}

// 时间戳 → YYYY-MM-DD HH:mm（快照时间显示用）
function fmtDateTime(ts) {
  const d = new Date(num(ts));
  if (isNaN(d.getTime())) return '';
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

module.exports = {
  NOW, CUR_YM, TODAY, uid, num, dec, normRate,
  fmt, fmt0, fmtShares, fmtUnit, pct,
  RED, GREEN, MUTED, ORANGE, plColor, signedPct, signedFmt,
  addMonths, monthDiff, fmtDateTime,
};
