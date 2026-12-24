/* 行情查询：腾讯公开行情接口 qt.gtimg.cn
   股票 q=sh600519 → v_sh600519="1~名~600519~现价~昨收~…~20261204161453"
   场外基金 q=jj000001 → v_jj000001="000001~名~…~单位净值~累计~涨幅~2026-12-04"
   接口为 GBK 编码。这里用 arraybuffer 读取字节，数字/日期按 ASCII 解析；
   名称字段优先用原生 TextDecoder('gbk') 解码，不支持时回退到 gbk.js 查表解码。
   正式发布需在小程序后台把 https://qt.gtimg.cn 加入 request 合法域名。 */
const G = require('./gbk.js');

function invQuoteCode(inv) {
  const code = String(inv.code || '').trim().replace(/\s/g, '');
  if (!code) return '';
  if (inv.type === 'fund') return 'jj' + code.replace(/^(jj|sh|sz|bj)/i, '');
  if (/^(sh|sz|bj)/i.test(code)) return code.toLowerCase();
  if (/^(6|5|9)/.test(code)) return 'sh' + code;
  if (/^(4|8)/.test(code)) return 'bj' + code;
  return 'sz' + code;
}

function extractQuoteBody(raw) {
  const s = String(raw || '');
  const start = s.indexOf('"');
  const end = s.lastIndexOf('"');
  if (start >= 0 && end > start) return s.slice(start + 1, end);
  return s.trim();
}

function decodeName(latin1Name) {
  if (!latin1Name) return '';
  if (!/[^\x00-\x7F]/.test(latin1Name)) return latin1Name;
  try {
    if (typeof TextDecoder !== 'undefined') {
      const bytes = new Uint8Array(latin1Name.length);
      for (let i = 0; i < latin1Name.length; i++) bytes[i] = latin1Name.charCodeAt(i) & 0xff;
      const decoded = new TextDecoder('gbk').decode(bytes);
      if (decoded && decoded.indexOf('\uFFFD') < 0) return decoded;
    }
  } catch (e) { /* 某些运行环境不支持 gbk 解码，走查表回退 */ }
  return G.decodeGBK(latin1Name);
}

// 解析 v_xxx="..." 引号内的字段串
function parseQuoteBody(body, type) {
  const f = String(body || '').split('~');
  const name = decodeName(f[1] || '');
  if (type === 'fund') {
    const price = Number(f[5]);
    if (!(price > 0)) throw new Error('未取到净值');
    // f[7] 为日涨跌幅(%)，反推昨日净值作为当日盈亏基准
    const pct = Number(f[7]);
    const prev = (Number.isFinite(pct) && pct > -100) ? price / (1 + pct / 100) : 0;
    return { price, date: f[8] || '', name, prev: prev > 0 ? prev : 0 };
  }
  const price = Number(f[3]);
  if (!(price > 0)) throw new Error('未取到报价');
  const t = f[30] || '';
  const date = /^\d{14}$/.test(t) ? (t.slice(0, 4) + '-' + t.slice(4, 6) + '-' + t.slice(6, 8)) : '';
  // f[4] 为昨收价
  const prev = Number(f[4]);
  return { price, date, name, prev: prev > 0 ? prev : 0 };
}

function bytesToString(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  const CHUNK = 8192;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + CHUNK, bytes.length)));
  }
  return s;
}

function fetchQuote(inv) {
  const qc = invQuoteCode(inv);
  if (!qc) return Promise.reject(new Error('缺少代码'));
  const url = 'https://qt.gtimg.cn/q=' + qc + '&r=' + Date.now();
  return new Promise((resolve, reject) => {
    wx.request({
      url,
      method: 'GET',
      responseType: 'arraybuffer',
      timeout: 15000,
      success(res) {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new Error('HTTP ' + res.statusCode));
          return;
        }
        let raw = '';
        const d = res.data;
        if (typeof d === 'string') raw = d;
        else if (d && typeof d.byteLength === 'number') raw = bytesToString(d);
        else raw = String(d == null ? '' : d);
        const body = extractQuoteBody(raw);
        if (!body) { reject(new Error('接口无数据')); return; }
        try {
          resolve(parseQuoteBody(body, inv.type === 'stock' ? 'stock' : 'fund'));
        } catch (e) {
          reject(e);
        }
      },
      fail(err) {
        const msg = String((err && err.errMsg) || '');
        const code = err && err.errCode != null ? ' (' + err.errCode + ')' : '';
        if (/timeout|timed_out|time out/i.test(msg)) {
          reject(new Error('请求超时' + code + '：' + msg));
        } else if (/domain|not in domain list|合法域名/i.test(msg)) {
          reject(new Error('域名未加入 request 合法域名' + code + '：' + msg));
        } else if (/ssl|cert|handshake/i.test(msg)) {
          reject(new Error('HTTPS 证书校验失败' + code + '：' + msg));
        } else {
          reject(new Error('网络请求失败' + code + '：' + (msg || '未知错误')));
        }
      },
    });
  });
}

module.exports = { invQuoteCode, extractQuoteBody, parseQuoteBody, fetchQuote };
