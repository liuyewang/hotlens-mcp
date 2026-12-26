# HotLens 文档地图

**接手先看[项目总览](08-项目总览与运维手册.md)**，了解目标、当前进度、下一次验收和未解决的问题。第一次使用服务请看[英文快速开始](../README.md#quick-start)。

## 按任务查找

| 我想做什么 | 从哪里开始 |
|---|---|
| 了解谁会买、为什么买、怎样验证 | [美国市场与选题报告](08-项目总览与运维手册.md#美国市场与选题报告) · [新能源汽车试读](https://hotlens.ai/#china-ev) · [综合试读](https://hotlens.ai/#story-pack) |
| 看今天的简报、引用一条排名 | [英文阅读页](https://hotlens.ai/#brief) · [引用方法](../README.md#how-to-cite-hotlens) |
| 调用 API、看时间和异常状态 | [公开接口](04-接口兼容层.md) · [Worker](../worker/README.md) |
| 核对费用或 Webhook | [上游计费](06-上游数据源-计费与Webhook.md) · [双跑成本](08-项目总览与运维手册.md#采集与成本) |
| 判断何时能关闭 Mac | [云端迁移与验收条件](ops-cloud-mac-runbook.md#11-脱离本机的迁移验收) |
| 排查采集、降级或回滚 | [云端与 Mac 运维](ops-cloud-mac-runbook.md) · [本机脚本](../ops/README.md) · [三个自采榜](07-rebang抓取.md) |
| 查凭证位置、改榜、发版 | [发布流程](09-发布流程与凭证.md) · [风险清单](10-踩坑与教训.md) |
| 检查代码和文案是否与线上一致 | [自检指南](13-自动进化.md) · [榜单注册表](../registry/boards.json) |

## 追溯历史

- [验收报告](reports/README.md)按项目查生产回执、覆盖情况和退役条件。部分报告由脚本直接读写，保留原路径。
- [历史档案](archive/README.md)只保留早期定位与产品设计取舍。早期逐日流水、旧发布清单以及已完成的 `superpowers/specs` 与实施计划不再入库囤积，可从整理前基线 `039f47c` 取回；旧结论以当时的版本和环境为限。

## 更新约定

1. 改现状，更新对应指南和总览中的结果。给数字标明时间和来源，区分本地通过、线上生效与实际使用。
2. 新报告补到报告索引，旧阶段记录放档案。个人信息、凭证、原始运营数据和临时日志留在本机。
3. 在仓库根目录运行 `node --test test/docs-layout.test.mjs` 检查本地链接与索引。代码改动另跑 `npm run check:p0`。

- 运维手册剪出的历史进度与外联完整记录：[历史运维附录](ops-handbook-archive-20261226.md)；Public API 更多接入代码示例：[public-api-recipes](public-api-recipes.md)。
