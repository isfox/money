# 家有账簿 · 微信小程序版

原生微信小程序实现，功能与网页版 `qiandai-offline.html` 保持一致：总览、多套房贷（利率变更 / 提前还款 / 摊还明细）、银行卡（资金变动 / 利率调整 / 复利）、投资（权益基金 / 债券基金 / 股票、买卖流水、行情刷新）、JSON 导出导入、密码加密备份、本机自动快照恢复、备份提醒。数据只保存在本机小程序存储中，不需要后端服务。

## 目录结构

```text
miniprogram/
├── app.js / app.json / app.wxss
├── project.config.json       # 开发者工具项目配置（appid 需替换）
├── sitemap.json
├── assets/icons/             # 底部导航与设置图标（PNG，96×96，透明底）
├── pages/index/
│   ├── index.js              # 页面状态、弹窗、交互、导入导出、行情刷新
│   ├── index.wxml            # 四个标签页与弹窗模板
│   └── index.wxss            # 墨蓝 + 暖白视觉系统（token 在 page 顶部）
└── utils/
    ├── format.js             # 数字 / 日期 / 颜色格式化
    ├── engine.js             # 房贷、银行卡、投资计算引擎
    ├── quotes.js             # 腾讯行情查询与解析
    └── views.js              # 生成 WXML 视图模型
```

> 界面说明（2026-12 改版）：采用"墨蓝 + 暖白"账本风格；四个页签各自拥有主色略有区分的 Hero 卡；摊还明细与银行卡 12 月预估改为移动端「账本行」（无需横向滚表）；底部标签栏为悬浮胶囊。设计 token 集中在 `index.wxss` 顶部的 `page { --bg / --ink / --gold ... }`，改色只需改这一处。

## 在微信开发者工具中运行

1. 打开微信开发者工具，选择「导入项目」，目录选择本仓库的 `miniprogram/`。
2. `project.config.json` 中的 `appid` 目前是 `touristappid`（测试号 / 游客模式）。正式开发请替换成自己的小程序 AppID。
3. 开发调试时已设置 `urlCheck: false`，也可以在开发者工具右上角「详情 → 本地设置」勾选「不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书」。
4. 编译后即可预览。首次打开为示例数据，可点顶部横幅「清空」后录入自己的数据。

## 行情接口与合法域名（重要）

投资页的「刷新」通过 `wx.request` 请求腾讯公开行情接口：

```text
https://qt.gtimg.cn/q=sh600519&r=...
```

- **开发者工具调试**：保持「不校验合法域名」即可直接请求。
- **真机预览 / 体验版 / 正式发布**：必须在微信公众平台配置服务器域名。路径：

  **小程序后台 → 开发管理 → 开发设置 → 服务器域名 → request 合法域名**，添加：

  ```text
  https://qt.gtimg.cn
  ```

  未配置时真机请求会失败，页面会提示「域名未在小程序后台配置」，此时仍可用「手动填」更新净值，其余功能不受影响。

- 接口返回 GBK 编码。代码用 `arraybuffer` 读取并解析价格、昨收、日期等 ASCII 字段；名称字段优先用 `TextDecoder('gbk')` 解码，不支持时自动回退到内置 `utils/gbk.js` 查表解码，因此基金 / 股票中文名称可直接带出。
- 行情源是第三方公开接口，可能变更或临时失效；失败不会影响已保存的数据。

## 数据存储、导出与导入

- 存储键与网页版一致：`qiandai_data_v1`，值为整份账目 JSON 字符串，使用 `wx.setStorageSync` 保存在本机。数据结构带 `version` 字段（当前 `2`），旧数据打开时自动规范化迁移。
- **导出备份**：点右上角齿轮「设置与数据 → 导出备份（JSON）」，会生成 `家有账簿备份-YYYY-MM.json` 并调起微信文件分享（`wx.shareFileMessage`）；不支持分享或失败时自动降级为复制 JSON 到剪贴板。文件写入在 `wx.env.USER_DATA_PATH` 下。
- **导出加密备份**：「导出加密备份（密码保护）」会要求设置至少 6 位密码，生成 `家有账簿加密备份-YYYY-MM.qdbak`（PBKDF2-HMAC-SHA256 派生密钥 + HMAC-SHA256-CTR 加密 + 完整性校验，纯 JS 实现无第三方依赖）。导入时自动识别加密格式并提示输入密码；密码错误或文件被改动会提示「密码错误或备份文件已损坏」。**忘记密码无法恢复**。
- **导入备份**：
  - 「导入备份（聊天文件）」：`wx.chooseMessageFile` 选择聊天中的 `.json` / `.qdbak` 文件（支持加密备份）。
  - 「从剪贴板导入备份」：读取剪贴板中的 JSON 或加密备份内容。
  - 导入前会弹出确认，显示将导入的房贷/银行卡/持仓数量；确认后才会覆盖，并自动把当前数据保存为本机快照。
- **本机自动快照**：导入前、清空所有数据前、以及删除房贷/记录/银行卡/变动/利率调整/交易/持仓前，会自动把当前整份数据存入本机快照（存储键 `qiandai_snapshots_v1`，最多保留最近 5 份）。在「设置与数据 → 恢复上次快照」可一键恢复，恢复前也会把当前数据另存为快照。
- 换手机 / 删除小程序前请先导出备份；数据不会自动云同步。

## 与网页版的对应关系

- 页面：单页 `pages/index/index`，底部标签栏切换 总览 / 房贷 / 银行卡 / 投资，弹窗使用自定义底部 sheet，确认框使用 `wx.showModal`。
- 计算口径与 `index.html` 完全一致，可直接导入网页版导出的 JSON 备份。
- 净值日期使用原生日期选择器（`picker mode="date"`），交易日期精确到日，利率生效月 / 放款月 / 资金变动月精确到月。

## 本地校验

项目未依赖 npm 包。开发时可使用 Node 做基础语法与逻辑校验：

```bash
node --check miniprogram/pages/index/index.js
node --check miniprogram/utils/engine.js
node --check miniprogram/utils/format.js
node --check miniprogram/utils/quotes.js
node --check miniprogram/utils/views.js
```

> 说明：小程序页面与 `wx.*` API 需在微信开发者工具中做最终真机/模拟器验收。
