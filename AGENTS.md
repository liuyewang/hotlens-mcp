# 热榜2英文MCP（HotLens MCP）

- 默认分支 `main`；合并或发布走 PR，不直接推 `main`。合入 `main` 不触发 npm 发包（`.github/workflows/publish.yml` 仅在 `v*` tag 或手动触发时发布）。

## 环境与验收命令

- Node `>=18`（`package.json` engines）。
- **本机 Node 防坑**：agent shell 默认 `node` 若是 ChatGPT.app 内置运行时（OpenAI 签名），会因 Team ID 不匹配拒绝加载 npm 原生 `.node` 库。跑测试前统一使用官方 Node：
  `export PATH="$HOME/.local/share/node-v24.24.0-official/bin:$PATH"`（先确认该路径存在）。
- 快速测试：`npm test`。
- 提交/合并前完整门禁：`npm run check:p0`（依次执行 `npm test`、`npm run build`、`npm run typecheck:worker`、`npm run check:registry`）。只跑 `npm test` 会漏掉 worker 类型检查与 registry 同步校验。
- 改动落地页文案/结构后，上线按仓内 `scripts/check-site-release.mjs` 做正式域名回读；涉及支付价格、Waffo 商品、退款权益或订单锁的改动必须经 High 审查与站长批准。

## 浏览器与线上纪律

- 浏览器验收统一用 Ego Lite 独立 TaskSpace 后台空间，禁止 Playwright/Chrome DevTools MCP 做交互检查，禁止弹前台窗口打扰用户。
- 不把私有用户邮箱或未授权凭据写入仓库文档或提交记录。
