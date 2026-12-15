# 时点报告

本目录保存某一日期完成评审、迁移或验收时的证据快照，不承担当前事实入口。

- 当前运行事实以 `docs/README.md` 指向的持续维护文档和最新实测为准。
- 报告中的数量、版本、配置和故障状态只在报告日期有效。
- 新报告文件名使用 `HotLens-<主题>-YYYY-MM-DD.md`，写清直接证据和未验证项。
- 原始报告不删除；需要修正当前口径时更新对应的持续维护文档，并在新报告中记录变化。

## 报告索引

- [云端与 Mac 验证报告](hotlens-cloud-mac-verification-2026-12-09.md) — 2026-12-15 P0 部署、生产回执与 72 小时待验项。另见[逐榜覆盖](hotlens-coverage-gate-2026-12-09.md)和[退役清单](hotlens-webhook-decommission-checklist-2026-12-09.md)。

- [HotLens-boards-data-gate-2026-12-04.md](HotLens-boards-data-gate-2026-12-04.md) — 独立榜单 Task 1：小红书 RSC 提取与真实图片 CDN 数据门（2026-12-04）。门判定未通过：`IMAGE_ENABLED=false`、`IMAGE_HOSTS=[]`，相对封面不写入快照；404 根因未验证。
- [HotLens-boards-deployment-2026-12-04.md](HotLens-boards-deployment-2026-12-04.md) — 独立榜单 Task 11 发布部署 + Task 12 真实浏览器验收与 chips follow-up（2026-12-15）。最新 216/216 自动化测试、线上非视觉契约、桌面与 390px 模拟视口实测；物理设备 / 系统分享 / 剪贴板授权 / 读屏仍未验证；`0.10.0` 历史 NOT MET，`0.10.1` 本次 smoke 因线上 API 的 Node 网络/非 JSON 响应 NOT MET，回滚 prepared only。
- [HotLens-双路径UX优化验收-2026-12-04.md](HotLens-双路径UX优化验收-2026-12-04.md) — 可信首访目录、官网真实简报与文档归档的发布后验收（该时点 latest `0.10.1` 通过；不可变 `0.10.0` 残留偏差见报告 §8）。
- [HotLens-项目接手评审与技术说明书-2026-12-03.md](HotLens-项目接手评审与技术说明书-2026-12-03.md)
- [HotLens-R2迁移验收报告-2026-12-03.md](HotLens-R2迁移验收报告-2026-12-03.md)
