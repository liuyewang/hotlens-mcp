# ops — 定时任务与本机运维脚本

> 这一层跑在**本机**，不在 Cloudflare 上。云端采集与本机任务并行，详见[运维手册](../docs/ops-cloud-mac-runbook.md)。

每日英文简报已改由独立 Worker 发布。本机 `install-archive-cron.sh` 只用于[受控回退](../docs/ops-cloud-mac-runbook.md#英文简报独立运行)，避免重复计费。

## 为什么单独一层

2026-12-15 起，Worker 每天两次主动采集 31 个榜并派发 3 个浏览器任务。Mac 保留旧任务并运行消费者。保管本机 `~/.hotlens/cf.env`（0600），云端凭据通过 Worker secret 单独配置。公开读取不触发上游付费请求。

## 文件

| 文件 | 干什么 | 谁调用 |
|---|---|---|
| `snapshot-watchlist.mjs` | 读 `watchlist.json` → 抓 31 个榜 → 认证写入 R2 watch | `watchlist-daily.sh` |
| `watchlist.json` | **榜单清单本身**：hashid / 名称 / group / 来源。从 registry 同步 | 上面那个脚本 |
| `rebang-fetch.mjs` | 跑 ego 抓三个自建榜（小红书、拼多多、微信公众号），认证写入 R2 rebang | `rebang-daily.sh` |
| `ego-consumer.mjs` | 每 5 分钟轮询，使用 `ego/consumer-fetch.js` 逐个采集并回写 | `ai.hotlens.ego-consumer` |
| `ego/fetch-rebang.js` | 浏览器侧的抓取器，被上一个脚本以子进程调用 | `rebang-fetch.mjs` |
| `rebuild-index.mjs` | 从分片全量重建 `snapshot:index` | 手动，排障时 |
| `link-rebang-index.mjs` | 把自建榜补挂回索引 | 手动，排障时 |
| `watchlist-candidates.mjs` | 按 webhook 推送量排序，找出「经常更新但还没订阅」的榜 | 手动，想加榜时 |
| `watchlist-daily.sh` | launchd 入口：北京 21:00/22:00，判断纽约 09:00 才真跑 | `ai.hotlens.watchlist` |
| `rebang-daily.sh` | launchd 入口：07:10 / 13:10 / 19:10 / 23:50 | `ai.hotlens.rebang` |
| `webhook-daily.sh` | 23:50 兜底重建七日统计并归档，供核对云端结果 | `ai.hotlens.webhookstats` |

## 部署

脚本的**源码在仓库里，运行时副本在 `~/.hotlens`**。改完仓库里的，跑一次同步：

```bash
ops/install.sh --dry   # 先看差异
ops/install.sh         # 写入（旧的备份成 .bak）
```

**为什么是复制不是软链**：项目在 `~/Documents` 下，属 macOS TCC 保护目录，launchd 拉起的进程读不到。软链会让定时任务静默失败——踩过一次，token 变空串，下游全是 401。这条不要「优化」。

## 环境变量

| 变量 | 在哪 | 说明 |
|---|---|---|
| `CF_TOKEN` | `~/.hotlens/cf.env` | Cloudflare API token，`chmod 600`。定时任务优先读它 |
| `CLOUDFLARE_ACCOUNT_ID` | 同上 | 人工更正时与 `CF_TOKEN` 配对。项目 `.env` 不需要 Cloudflare 凭据 |
| `TOPHUB_KEY` | 同上 | 上游 tophubdata 的 key |
| `HOTLENS_HOME` | 可选 | 覆盖运行时目录，默认 `~/.hotlens` |
| `HOTLENS_PROJECT` | 可选 | 覆盖项目根路径，默认 `~/Documents/ChatGPT/热榜2英文MCP` |

各凭据按[凭证矩阵](../docs/ops-cloud-mac-runbook.md)分角色轮换。轮换后分别验证读取和写入权限。

## 一条不能破的规矩

`snapshot-watchlist.mjs` 返回的每个榜**必须带 `group`**。它曾经不带，worker 兜底成 `news`，重跑抓取会把所有榜静默挤进新闻分类——看起来正常，分类全错。现在脚本在 `pool()` 里显式透传 `group` / `groups`，不要删。

## 凭证在哪

**不在这个仓库里，也不该进来。**

| 用途 | 文件 | 说明 |
| --- | --- | --- |
| Cloudflare 部署与 KV 读写 | `~/.hotlens/cf.env` | `CF_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`，chmod 600 |
| 上游定时采集 | Worker secret 与 `~/.hotlens/cf.env` | `TOPHUB_KEY` |
| npm 发布 | `~/.npmrc` | 账号 `dahua666`（GitHub 是 `liuyewang`，别混） |
| 上面这些的位置索引 | `~/.hotlens/CREDENTIALS.md` | 只写"在哪"不写值，所以也没入 git |

发布想零凭据就走 `.github/workflows/publish.yml` 的 OIDC 路径（打 tag 即可），不要为了图省事把长期 token 塞进 GitHub Secrets。GitHub PAT 已经撤销过一次，`~/.hotlens/gh.env` 也随之删了。
