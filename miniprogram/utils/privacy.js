/* 用户隐私授权辅助（基础库 >= 2.32.3；低版本自动降级为直接调用） */

const DEFAULT_CONTRACT = '《用户隐私保护指引》';

function getSetting() {
  return new Promise(resolve => {
    if (typeof wx === 'undefined' || typeof wx.getPrivacySetting !== 'function') {
      resolve({ supported: false, needAuthorization: false, privacyContractName: DEFAULT_CONTRACT });
      return;
    }
    wx.getPrivacySetting({
      success: res => resolve({
        supported: true,
        needAuthorization: !!(res && res.needAuthorization),
        privacyContractName: (res && res.privacyContractName) || DEFAULT_CONTRACT,
      }),
      fail: () => resolve({ supported: true, needAuthorization: false, privacyContractName: DEFAULT_CONTRACT }),
    });
  });
}

function openContract() {
  return new Promise((resolve, reject) => {
    if (typeof wx === 'undefined' || typeof wx.openPrivacyContract !== 'function') {
      reject(new Error('当前微信版本不支持打开隐私指引'));
      return;
    }
    wx.openPrivacyContract({
      success: () => resolve(true),
      fail: err => reject(err || new Error('打开隐私指引失败')),
    });
  });
}

function isPrivacyError(err) {
  const msg = String((err && (err.errMsg || err.message)) || err || '');
  return /privacy|scope is not declared|errno\s*112/i.test(msg);
}

function watchNeedAuthorization(onNeed) {
  if (typeof wx === 'undefined' || typeof wx.onNeedPrivacyAuthorization !== 'function') return false;
  wx.onNeedPrivacyAuthorization((resolve, eventInfo) => {
    try {
      onNeed(resolve, eventInfo || {});
    } catch (e) {
      /* 回调异常不阻断隐私授权流程 */
    }
  });
  return true;
}

module.exports = { DEFAULT_CONTRACT, getSetting, openContract, isPrivacyError, watchNeedAuthorization };
