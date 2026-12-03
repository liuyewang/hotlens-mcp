# ops — 定时任务与本机运维脚本

> 这一层跑在**本机**，不在 Cloudflare 上。所有会花钱的调用都在这里。

## 为什么单独一层

Worker 里没有任何能花钱的代码路径（见 `../docs/08` 第四章）。抓取、上传、归档这些要花上游额度的动作，全部由本机 launchd 触发，凭据放在本机 `~/.hotlens/cf.env`（`chmod 600`），不上 Cloudflare。

## 文件

| 文件 | 干什么 | 谁调用 |
|---|---|---|
| `snapshot-watchlist.mjs` | 读 `watchlist.json` → 抓 33 个订阅榜 → 写 `snapshot:watch:0` → 重建 `snapshot:index` | `watchlist-daily.sh` |
| `watchlist.json` | **榜单清单本身**：hashid / 名称 / group / 来源。加榜减榜只改它 | 上面那个脚本 |
| `rebang-fetch.mjs` | 跑 ego 抓三个自建榜（小红书、拼多多、微信公众号），写 `snapshot:rebang:0` | `rebang-daily.sh` |
| `ego/fetch-rebang.js` | 浏览器侧的抓取器，被上一个脚本以子进程调用 | `rebang-fetch.mjs` |
| `rebuild-index.mjs` | 从分片全量重建 `snapshot:index` | 手动，排障时 |
| `link-rebang-index.mjs` | 把自建榜补挂回索引 | 手动，排障时 |
| `watchlist-candidates.mjs` | 按 webhook 推送量排序，找出「经常更新但还没订阅」的榜 | 手动，想加榜时 |
| `watchlist-daily.sh` | launchd 入口：北京 21:00/22:00，判断纽约 09:00 才真跑 | `ai.hotlens.watchlist` |
| `rebang-daily.sh` | launchd 入口：07:10 / 13:10 / 19:10 / 23:50 | `ai.hotlens.rebang` |
| `webhook-daily.sh` | 归档当日 webhook 计数 | `ai.hotlens.webhookstats` |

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
| `TOPHUB_KEY` | 同上 | 上游 tophubdata 的 key |
| `HOTLENS_HOME` | 可选 | 覆盖运行时目录，默认 `~/.hotlens` |
| `HOTLENS_PROJECT` | 可选 | 覆盖项目根路径，默认 `~/Documents/ChatGPT/热榜2英文MCP` |

**token 轮换要改两份**：`~/.hotlens/cf.env` 和项目 `.env`。漏改会让定时任务静默失败（写 401 而不是报错退出），轮换后必须 `tail ~/.hotlens/rebang/cron.log` 确认 `exit=0`。

## 一条不能破的规矩

`snapshot-watchlist.mjs` 返回的每个榜**必须带 `group`**。它曾经不带，worker 兜底成 `news`，重跑抓取会把所有榜静默挤进新闻分类——看起来正常，分类全错。现在脚本在 `pool()` 里显式透传 `group` / `groups`，不要删。

## 凭证在哪

**不在这个仓库里，也不该进来。**

| 用途 | 文件 | 说明 |
| --- | --- | --- |
| Cloudflare 部署与 KV 读写 | `~/.hotlens/cf.env` | 变量名 `CF_TOKEN`，chmod 600 |
| 上游 tophub 额度 | 项目根 `.env` | `tophub_data_key`，`.env` 已在 gitignore |
| npm 发布 | `~/.npmrc` | 账号 `dahua666`（GitHub 是 `liuyewang`，别混） |
| 上面这些的位置索引 | `~/.hotlens/CREDENTIALS.md` | 只写"在哪"不写值，所以也没入 git |

发布想零凭据就走 `.github/workflows/publish.yml` 的 OIDC 路径（打 tag 即可），不要为了图省事把长期 token 塞进 GitHub Secrets。GitHub PAT 已经撤销过一次，`~/.hotlens/gh.env` 也随之删了。
