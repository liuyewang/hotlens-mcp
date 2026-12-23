# HotLens 重启首批获客草稿包（待用户一键审批，尚未外发）

- 日期：2026-12-23
- 配套主方案：[HotLens 30 天重启计划](hotlens-restart-plan-2026-12-23.md)
- 安全边界：**本文件全部是草稿。** 本轮没有发送任何邮件、没有提交任何外部表单、没有发社交私信或帖子。只有用户明确批准对应条目后，才按“执行分工”一节执行；单笔广告预算 **¥0**、买邮箱列表 **¥0**、CPS/返佣承诺 **¥0**。
- 发件身份与口径：发件人 **Guan Hualin**，署名 **HotLens**；若用邮箱发，统一用已验证的 `hello@hotlens.ai`（From / Reply-To 一致），并在正文明确 HotLens 是独立运营的中国数据源核查项目。付费品只如实描述为：**dated December 21, 2026 edition，US$19 单次购买 + 适用税款，5 页英文 PDF + CSV、15 个采访问题、8 个来源链接，7 天全额退款，不含未来更新**。绝不承诺报告能监控实时预警、保证独家新闻或覆盖全部条目英译。

---

## 1. 首批范围（≤3 类渠道，11 位候选 + 4 项配套动作 = 15 项待批动作）

为了同时满足“对象 10–15 位、首批动作 15–20 项、渠道不超过 3 类”，本包设计为：

- **触达对象共 11 位**（落在 10–15 区间），严格分为 3 类触达渠道：
  - **渠道 A：有公开个人/工作邮箱的署名作者（6 人）** → 适合 AI 获批后通过 `hello@hotlens.ai` 逐封代发并回读回执。
  - **渠道 B：公开联系页 / 作者联系页（3 人，未查到公开直达邮箱，绝不编造邮箱）** → 适合用户本人点提交（AI 预填草稿），或用户批准后 AI 代填、用户本人过验证码。
  - **渠道 C：独立 YouTube 频道入口（2 个；YouTube 商务邮箱常需登录并过人机验证）** → 适合用户本人查看/点提交；若用户想严控“仅限美国本土”，注意 C1 在加拿大，可直接跳过或用同模板另选美国作者。
- **配套落地页/样品信任动作 4 项（第 4 节 L1–L3 共 3 条文案改进 + L4 一次免费样品链接自检）**：只改展示与信任表达、**不改价格**，全部需用户批准后才改代码/发布；L4 为本地只读检查。11 + 4 = **首批 15 项待批动作**，处于 15–20 区间。
- 全部 11 位均**不在 12-20/21 已发个人邮箱名单内**（此前联系的是 `tips@theautopian.com`、`tips@cleantechnica.com`、`elena@evs4everyone.com`、`content@chargedevs.com`、`info@outofspecstudios.com`、`info@tflcar.com`、Electrek 通用联系表单和 EV Rider 表单）。注意：Electrek 通用表单之前提交过，所以渠道 A/B 中写 Electrek **具体作者本人**时不要再投通用表单，且邮件首句直接引用该作者本人的文章。

---

## 2. 11 位真实候选对象清单（均已只读搜索/抓取核实）

> 邮箱与联系页全部来自对方公开作者页、官网或文章署名页，**没有按姓名+域名猜邮箱**。文章标题、日期与 URL 经页面 HTML/JSON-LD、Substack 公开归档接口、YouTube 公开搜索结果或检索索引核对；个别对 `curl` 返回 403 的页面已单独标注核对口径，发送前人工再点一次链接确认页面正常即可。

### 渠道 A：公开个人邮箱（6 人，适合 AI 代发）

| # | 姓名 / 栏目 | 公开邮箱与证据来源页 | 最近相关文章（标题 · 日期 · URL） | 为什么适合 & 已知边界 | 用模板 + 指定首段替换编号 |
|---|---|---|---|---|---|
| A1 | **Peter Johnson** · Electrek 作者 | `Peter@electrek.co`（公开写在 [作者页](https://electrek.co/author/peterjohnson/)：*“email him at Peter@electrek.co”*） | *BYD's new Qin Plus EV is bigger, offers more range, and still starts at $15,000* · **2026-12-16**（JSON-LD 核对） · https://electrek.co/2026/12/16/byds-new-qin-plus-ev-bigger-offers-more-range-still-starts-at-15000/ （另写过 [12-11 BYD 新 SUV 起价](https://electrek.co/2026/12/11/byds-new-suv-looks-like-defender-cheaper-more-power-and-ev-range/)） | 12 月内两次直接写中国车**人民币起售价换算成美元标题**，我们的 NIO 租电/整车双价 CSV 能立刻给他对照配置与附加条件。边界：是否能读中文、个人能否报销 $19 未确认；重点问哪类价格附加条件难查。 | 模板 A + 定制首段 **H-A1**（与模板 A 首段几乎一致，直接用即可） |
| A2 | **Kevin Williams** · InsideEVs Staff Writer | `Kevin.williams@insideevs.com`（InsideEVs 文章页公开 *“Contact the author: Kevin.williams@insideevs.com”*，搜索索引可见；雅虎转载亦列 `kevin.williams@insideevs.com`） | *After Driving Over 25 Chinese Cars, These Are The 6 I Would Buy* · 搜索索引日期 **2026-12-23**（InsideEVs 对 `curl` 返回 403，**发送前浏览器点开确认发布日**） · https://insideevs.com/news/804237/top-six-chinese-cars-wanted/ ；已核日期的备用文：*China Has Already Exported More Cars Than Last Year* · **2026-09-11** · https://finance.yahoo.com/energy/articles/china-already-exported-more-cars-154434901.html | 亲自开过 25+ 款中国车、长期写中美车型差异的美国署名作者，既有试驾体感也有具体配置/价格细节需求。边界：他去过中国多次，中文能力未知，不问“看不懂中文怎么办”，而问“哪类配置/补贴口径最难复核”。 | 模板 A + **H-A2** |
| A3 | **Suvrat Kothari** · InsideEVs 作者（电池与 EV 供应链方向） | `suvrat.kothari@insideevs.com`（多篇 InsideEVs 文章页公开 *“Contact the author: suvrat.kothari@insideevs.com”*） | 近期署名：*America's EV Revolution Is Happening Inside Its Factories* · **2026-12-22** · https://insideevs.com/features/818618/us-ev-supply-chain-gets-stronger/ ；中国相关代表文：*Xiaomi's Patented Solid-State Battery Could Go 745 Miles* · **2025-06-18** · https://insideevs.com/news/763045/xiaomi-solid-state-battery-ev/ （均已核 URL/日期） | 写中美电池供应链与充电/续航数字，容易遇到“宣传参数 vs 专利/公告原文口径”核查。边界：以电池技术稿为主，5 个整车选题包未必篇篇对口，先推免费核查价值、付费只轻提或不提（本模板不提价）。 | 模板 B 变体思路 + **H-A3**（首段单独给出，链接用免费 BYD 核查页或简报） |
| A4 | **Tim Levin** · InsideEVs 作者 | `tim.levin@insideevs.com`（多篇 InsideEVs 页面公开 *“Contact the author: tim.levin@insideevs.com”*） | *Another Chinese EV Player Just Landed In North America* · **2026-07-07** · https://insideevs.com/news/800900/leapmotor-mexico-sales-stellantis-chinese/ （2026 年内日期经检索核对；另长期写 BYD/中国汽车关税话题） | 关注中国车企进入北美/墨西哥的渠道、定价与本地化规则，这正好是需要核对中文公告“起售价 vs 当地落地价”的场景。边界：文章日期为 7 月（5 个多月前），开场不要假装“刚读到”或“昨天看到”，直接说“earlier coverage”。 | 模板 A + **H-A4** |
| A5 | **Fred Lambert** · Electrek 主笔/主编 | `fred@9to5mac.com`（公开写在 [作者页](https://electrek.co/author/fredericclambert/)） | *BYD's Denza Z takes Nürburgring production EV record*（页面展示标题 *BYD takes Nürburgring production EV record back from Porsche in 6:50*） · **2026-12-17**（JSON-LD 核对） · https://electrek.co/2026/12/17/byd-denza-z-nurburgring-production-ev-record-porsche/ | 刚写 Denza Z 纽北圈速纪录，而 12-21 付费包里的免费同源线索之一就是“腾势 9 月圈速为何出现在 12 月头条”（发布时间 vs 纪录类别核对），选题贴合度高。边界：资深主编收件量大、本人直接回冷邮件概率低于普通记者，期望放平。 | 模板 B（用 **H-A5** 首段把主题换成 Denza Z 纪录日期与免费简报） |
| A6 | **Tu Le** · Sino Auto Insights（Substack 周刊 + 播客） | 官网 https://www.sinoautoinsights.com/ 公开列出 `mailto:tle@sinoautoinsights.com`（本次实抓官网 HTML 确认） | *SAI Weekly 38–26: Year in Review \| The Year Legacy Auto (FINALLY) Pressed the Panic Button & China EV Inc...* · **2026-12-17** · https://sinoautoinsights.substack.com/p/sai-weekly-38-26-year-in-review-the | 独立 Substack 周刊主理人，**个人商业决策权最强**，每周做中美 EV 产业数据与政策综合。边界：他有深厚中国汽车行业背景、很可能懂中文——**绝不提“翻译困难”**，只把 HotLens 当“跨平台舆情/微博知乎线索初筛 + 原帖时间戳核对”工具问他是否用得上。 | 模板 C 结构 + **H-A6**（替换首段，弱化翻译、强调筛选噪声） |

### 渠道 B：公开联系页 / 作者页（3 人，未编造邮箱）

| # | 姓名 / 栏目 | 联系入口 URL（无公开直达邮箱） | 最近相关文章（标题 · 日期 · URL） | 为什么适合 & 已知边界 | 用模板 + 首段编号 |
|---|---|---|---|---|---|
| B1 | **Michael Dunne** · The Dunne Insights Newsletter（Substack 1.7k–8k 级垂直读者、独立汽车作者） | 官网联系页（实抓 HTTP 200，路径存在于官网导航）：https://www.dunneinsights.com/contact-us | *China Car Exports: Can't Stop, Won't Stop* · **2026-11-14** · https://newsletter.dunneinsights.com/p/china-car-exports-cant-stop-wont （另有 2026-09-21 *What Could Go Wrong When Trump Lets In Chinese Automakers?* · https://newsletter.dunneinsights.com/p/what-could-go-wrong-when-trump-lets ） | 独立 newsletter 作者、直接面向美国读者解释中国车企出口与产业竞争力，订阅制商业模式决定了他对“能给付费读者提供扎实选题角度”的内容最敏感。边界：在中国从业多年、中文能力未知，问其核查来源习惯而非假设不会中文；联系表单回复周期可能较长。 | 模板 C（正文即按 Dunne 文章写的，可直接用） |
| B2 | **Michelle Lewis** · Electrek 作者 | 作者页（含其公开社交/联系跳转，未查到公开邮箱）：https://electrek.co/author/michellelewis/ | *BYD’s 5-minute EV chargers are coming to the UK* · **2026-12-14 PT / 2026-12-15T00:00:56Z**（JSON-LD 时间戳） · https://electrek.co/2026/12/14/byd-5-minute-ev-chargers-are-coming-to-the-uk/ | 12 月刚写 BYD 闪充站出海数字，我们的免费 BYD 站点/充电枪口径核查页与她的选题直接相关，免费资料即刻可用。边界：作者页未公开直达邮箱，需通过页面列出的公开社交方式/联系入口留言；站内短信用短私信版（下方 T-DM）更自然。 | 模板 B（站内私信改用下方短版 **T-DM-B**） |
| B3 | **Jo Borrás** · Electrek 作者 | 作者页（未查到公开直达邮箱，勿猜测拼接）：https://electrek.co/author/joborras/ | *Buick Electra is going global – but will this Chinese-built EV come to the US?* · **2026-12-15** · https://electrek.co/2026/12/15/buick-electra-is-going-global-but-will-this-chinese-built-ev-come-to-the-us/ （JSON-LD 核对；另写 2026-12-12 *Zeekr celebrates 1 MILLION deliveries...* · https://electrek.co/2026/12/12/zeekr-celebrates-1-million-deliveries-as-it-plans-south-american-expansion/ ） | 同时写“中国制造的别克全球车回不回美国”和极氪 100 万交付出海，对中文公告里的销量/交付口径与地区上市差异有持续选题需求。边界：无公开邮箱，若作者页只能跳转 X/Bluesky 且无 DM 开放，**不强行发公开 @ 营销评论**，跳过即可（不计硬凑触达）。 | 模板 A 逻辑改用 **H-B3** 首段 |

### 渠道 C：独立 YouTube 频道入口（2 个，适合用户本人操作）

| # | 频道 / 主理人画像 | 联系入口 URL | 相关视频（标题 · 时间标签 · URL） | 为什么适合 & 已知边界 | 用模板 |
|---|---|---|---|---|---|
| C1 | **Simply Gregster EV** · 独立 EV 视频创作者（**在加拿大，非美国本土**，面向北美潜在购车观众） | 已核频道稳定 ID 主页：https://www.youtube.com/channel/UC7HbC2Cybfz2q_s8BaZKyfg （About 页：https://www.youtube.com/channel/UC7HbC2Cybfz2q_s8BaZKyfg/about ，商务邮箱显示与否取决于对方设置） | *First Look! 2027 JAECOO ET Chinese EV In Canada!* · YouTube 搜索页显示 **1d ago**（相对检索时点 12-23） · https://www.youtube.com/watch?v=UJ0TbBNTWVg （另有 *The Chinese EVs Coming To Canada In 2027! Full Tour* · 搜索显示 2mo ago · https://www.youtube.com/watch?v=kxMUFrX80Qk ） | 单人/小团队实拍中文品牌新车并追踪“何时进北美”，独立决定选题与工具采购；视频里讲价格/配置时需要核对中文发布会原文。边界：所在地是加拿大不是美国，若用户坚持只验证美国买家就跳过；YouTube 商务邮箱查看常有验证码。 | 用下方视频版短模板 **T-YT**（替换首段为 H-C1） |
| C2 | **EV.com** · EV 评测视频频道（海外英文 EV 受众；运营主体所在地未核实，标记未知） | 已核频道稳定 ID 主页：https://www.youtube.com/channel/UCnzfTFbdVJh8FFuRssmtfbg （About 页：https://www.youtube.com/channel/UCnzfTFbdVJh8FFuRssmtfbg/about ） | *XIAOMI Just Made the BEST Luxury SUV for LESS than $40K! Xiaomi SkyNomad N70 & N90 First Look!* · YouTube 搜索显示 **4mo ago** · https://www.youtube.com/watch?v=ZFeRdJE31Tw （另有 *Still the BEST EV from China? - ALL NEW 2026 Xiaomi SU7* · 6mo ago · https://www.youtube.com/watch?v=iQgX6aLv0Ik ） | 直接做小米 SU7/YU7、SUV 价格带内容的视频团队，US$19 包里的车型价格核查与 15 个采访问题能直接转成口播提问。边界：具体发布绝对日期需在 YouTube 页面点开核对（当前证据为检索时相对时间标签），运营团队规模与所在地未知。 | **T-YT**（首段用 H-C2） |

---

## 3. 三个主英文邮件模板（80–110 英文词，去营销套话）

- **词数口径**：正文词数（含最后两行署名、不含 `Subject:` 行，以空白分隔词计），三封实测分别为 **88、106、99 词**，均在 80–110 之间。下面同时给出全部草稿链接（均已实测 HTTP 200）。
- 替换规则：下表每位候选的 `H-*` 定制首段，用来替换对应模板的第一段（从称呼下一行到空行前的首段）。替换后发送前务必再跑一次 `len(body.split())` 检查落在 **80–110 词**；如果超出，优先删掉一句重复铺垫，不删链接和身份说明。
- 所有邮件建议纯文本或极简排版（不要 HTML 横幅、不要追踪像素、不要邮件跟踪——既有 `09` 手册也要求发信关闭链接跟踪），每封只放 1 个核心链接（模板 C 除外也建议只留免费简报链接，把 `/china-ev` 文字写清让读者自己点或下封再发）。为保守控制垃圾邮件特征，**C 模板发送时保留一个免费链接即可**（下面默认版给了两个链接、99 词；若删去整段 ` (Details: https://hotlens.ai/china-ev)` 只留免费简报链接，正文为 97 词）。

### 模板 A：中国车价格/配置口径（正文 88 词，适配 A1，A2/A4 用 H 段替换）

```text
Subject: The $15,000 headline vs. what a buyer actually pays

Hi Peter,

Your December 16 piece on the BYD Qin Plus starting around $15,000 raised a question: when a lower price goes into a headline, which conditions belong beside it?

For example, NIO’s ET5T lists at ¥170,800 with battery rental versus ¥278,800 outright. The ¥108,000 gap is upfront, not three-year savings. I put the trim terms in a free CSV:
https://hotlens.ai/nio-et5t-prices-2026-12.csv

I run HotLens, an independent source-checking project. On China prices, do terms like 置换 or 电池租用 take longer to verify than the base price?

Guan Hualin
HotLens
```

### 模板 B：充电站/接口口径（正文 106 词，适配 B2，A3/A5 用 H 段替换）

```text
Subject: Stations, units, or connectors in BYD charging stories

Hi Michelle,

Your December piece on BYD bringing 5-minute flash charging to the UK made me check how the station counts translate back home. One Chinese partner notice for BYD’s 10,000th flash-charging site specifies “10桩20把闪充枪” — 10 charging units and 20 connectors at that site, which cannot be multiplied into a national port count.

I paired the original Chinese notice and English notes on a free page you can open without signing up:
https://hotlens.ai/byd-flash-charging-stations

I built this independently through HotLens. When you compare Chinese and US charging networks, is the harder step finding the primary notice or checking what its unit actually counts?

Guan Hualin
HotLens
```

### 模板 C：独立 newsletter 选题来源（正文 99 词，适配 B1 Michael Dunne；付费与免费边界写明）

```text
Subject: Export lead vs. order-book noise for the newsletter

Hi Michael,

Your November piece “China Car Exports: Can’t Stop, Won’t Stop” separates factory shipments from retail demand. I run HotLens, an independent project tracking 34 Chinese boards with a free English daily brief:
https://hotlens.ai/#brief

I also publish a dated December 21 China EV pack (Details: https://hotlens.ai/china-ev): five leads, five PDF pages, a CSV, 15 interview questions, and eight sources. It is $19 once with a 7-day refund and no future updates included.

When a China EV claim surfaces on Weibo or a launch livestream, is source-checking the bottleneck, or deciding what matters to US readers?

Guan Hualin
HotLens
```

### 逐人定制首段（英文 `H-*` 替换段）与专用短私信

- **H-A1（Peter Johnson → 模板 A）**：模板 A 原首段已定制（点明 *December 16*、*BYD Qin Plus*、*$15,000*），直接用。
- **H-A2（Kevin Williams，替换模板 A 首段；替换后正文实测 99 词）**：
  > Your piece on the six Chinese cars you’d buy after driving over 25 stood out to me, especially how much the trim details change once a model leaves China. I work on checking those launch numbers against Chinese originals.
- **H-A3（Suvrat Kothari）**：建议用独立完整短邮件（避免硬套充电模板），草稿如下（正文实测 105 词）：
  > Subject: Battery claims, patents, and the number in between
  >
  > Hi Suvrat,
  >
  > Your December 22 piece on US battery factories made me think back to your reporting on Xiaomi’s solid-state patent claims: the mileage or density number in a headline often depends on test conditions buried in Chinese text.
  >
  > I run HotLens, a small independent project that tracks Chinese platforms and links original notices with English notes. Here is a free look at how we separate one site’s hardware count from a national network claim for BYD:
  > https://hotlens.ai/byd-flash-charging-stations
  >
  > When a Chinese battery announcement crosses into US coverage, is the slowest step finding the primary notice or pinning down what its test number actually measures?
  >
  > Guan Hualin
  > HotLens
- **H-A4（Tim Levin，替换模板 A 首段；替换后正文实测 94 词）**：
  > Your earlier coverage on Chinese EV brands entering North America—especially Leapmotor’s Mexico expansion—highlighted how differently prices and launch terms travel across borders. I run HotLens, where we check Chinese launch notices line by line.
- **H-A5（Fred Lambert，替换模板 B 首段与问题句，链接改为 `https://hotlens.ai/china-ev`）**：
  > Your December 17 piece on the Denza Z retaking the Nürburgring production EV record is a great example of a Chinese headline where timing and vehicle category matter. In the Chinese announcements, the lap claim and its publication date are easy to blur together; we keep both dates and the original wording side by side here:
  > https://hotlens.ai/china-ev
  >
  > （后接模板 B 的身份句并改为低压力问题：*When a Chinese track or charging record lands, is it faster for your desk to check our source sheet or pull the Chinese release directly?*）
- **H-A6（Tu Le，替换模板 C 首段）**：
  > Your SAI Weekly 38 year-in-review cut through a lot of legacy-auto noise on China EVs. You clearly don’t need help reading Chinese releases—I’m curious whether a filtered view of what Chinese social media is arguing about saves you triage time. HotLens tracks 34 Chinese boards and posts a free daily English brief:
  > https://hotlens.ai/#brief
  > （下一段保留模板 C 的 12-21 包简短透明介绍，或直接问：*When you build a weekly China EV section, do public Chinese social debates ever point you to stories your industry feeds miss?* 对 Tu Le 建议**不提 $19**，先求真实使用反馈。）
- **H-B3（Jo Borrás 私信/留言首段）**：
  > Your December piece on the Chinese-built Buick Electra going global—and whether it comes to the US—raises the exact kind of price and plant-origin questions that Chinese factory notices answer better than secondhand summaries. We put one of those checks (a NIO trim price vs. battery-lease price) into a free CSV here: https://hotlens.ai/nio-et5t-prices-2026-12.csv . Do you find Chinese plant and pricing notices straightforward to cross-check, or is the original wording the tricky part?
- **T-DM-B（给 Michelle Lewis 的公开社交/联系页短留言，约 70 词，不硬塞 80–110 邮件格式）**：

  ```text
  Hi Michelle — your December piece on BYD’s 5-minute chargers coming to the UK caught my eye. One detail we checked from a Chinese partner notice: the site labeled “10桩20把闪充枪” means 10 units and 20 connectors at that single location, not a national ratio. We put the Chinese notice and English notes on a free page (no signup): https://hotlens.ai/byd-flash-charging-stations — hope it’s a useful source check next time you compare network counts. Guan (HotLens)
  ```
- **T-YT（给 YouTube 创作者频道商务联系的邮件/留言模板）**：
  - 视频版默认正文（替换首段为对应 H-C1 / H-C2；模板主体配免费 CSV 链接，代入 H-C1 后正文实测 108 词、代入 H-C2 后 103 词）：

  ```text
  Subject: Source notes for your next Chinese EV video

  Hi there,

  [REPLACE WITH H-C1 OR H-C2]

  We put a free English check of NIO’s two ET5T starting prices (¥170,800 battery rental vs. ¥278,800 outright, and why that gap is not three-year savings) into a CSV you can download without an account:
  https://hotlens.ai/nio-et5t-prices-2026-12.csv

  I run HotLens independently. When you script a segment on a Chinese EV that isn’t sold in your market yet, do you check Chinese launch notices yourself, or rely on English coverage and machine translation?

  Guan Hualin
  HotLens
  ```
  - **H-C1**：`Your first-look video on the 2027 JAECOO ET heading into Canada made me think about how much detail viewers ask for once a Chinese model gets a real launch date and price.`
  - **H-C2**：`Your first-look coverage of Xiaomi’s N70 and N90 under-$40K positioning shows how fast price figures travel in YouTube titles—sometimes faster than the exact trim conditions behind them.`

---

## 4. 落地页 / 样品页 3 条“不改价”文案改进建议（未改代码、未上线）

以下建议只改 `site/` 或对应页面展示文案与链接位置，**不动 US$19 价格、不动 Waffo 商品、不改交付文件与 Worker Secret**。任何一条上线都必须：用户明确批准该条 → 本地修改与跑相关测试 → 另行取得 Pages 部署授权 → 部署后按正式域名验收。本任务未修改任何 `site/`、`worker/` 文件。

### L1：把购买区第一句话说成“买家能拿去干嘛”，AI 透明度保留但不当头牌

- **现状（页面原文）**：
  > Get five printable pages and a spreadsheet with 15 interview questions, eight source links, Chinese search terms and people to contact. Includes expanded reporting steps for the free examples above. **AI-assisted editorial guide dated December 21, 2026. No subscription or future editions included.**
- **建议替换文案（价格与退款不变）**：
  > Five reporting-ready China EV leads, each paired with the Chinese terms to check, the number to question, and three interview angles—plus 15 ready-to-ask reporting questions in a CSV. **One-time reference pack dated December 21, 2026. Prepared with AI assistance and linked to its Chinese sources; it is not a live feed and does not include future editions.**
- **理由**：保留 AI 参与透明（不隐瞒），但把买家收益（“采访能直接问的问题、该质疑的数字、中文检索词”）放到第一眼；把“dated”与“不是实时源”说得像在解释边界，而不是免责冷句。

### L2：在 CTA 旁放“先看同格式免费样品文件”按钮，并把 7 天退款挪到按钮正下方一行内

- **现状**：免费 CSV（`/nio-et5t-prices-2026-12.csv`）链接在上方段落里，和购买区的视觉绑定弱；付款按钮旁先讲验证邮箱与 30 分钟领取链接机制，读者容易觉得“买之前还要过好几关”。
- **建议具体改法**：
  - 在购买按钮（文案保持 *Get the guide · US$19* 不动）**左侧或正上方**加一个次级按钮：`Preview a real CSV file (free, no email)`，直接链到 `https://hotlens.ai/nio-et5t-prices-2026-12.csv`（已实测 HTTP 200，让买家付款前亲眼看到表格排版、字段和中英对照质量）。
  - 购买按钮正下方固定一行：`One-time US$19 + applicable tax · Full refund within 7 days · Delivered by email as a ZIP`；把现有 *Verify your email…expires in 30 minutes* 两行合并成一句小字说明放在这行下面：`You’ll confirm your email first; the download link works once and arrives with 30 minutes to claim it.`
  - 在购买卡底部加一行纯文本说明（防用户手打错误地址）：`Direct checkout page (if the section link doesn’t scroll): open the purchase page from this button.` ——不需要公开裸露 `/buy` 链接破坏归因，只需保证 CTA `href` 指向现有正确的支付 Worker `/buy`（已核 200）。

### L3：加一个“3 秒看懂为什么值得查”的信任对比框（用页面已核实事实，不编造用户评价或销量）

- **现状**：`0 客户、0 引用` 阶段不能伪造社会证明；页面中部虽然讲了价格差额，但购买前缺少一个并排对照“直接翻译标题会写错什么 vs 我们的 CSV 标出了什么”的小框。
- **建议在 `#buy` 上方插入 3 行对比框（数据均取自当前页面已展示内容）**：
  > **What a direct translation misses — and what the source notes flag**
  > - **ET5T:** ¥170,800 is the *battery-rental* price, not the car’s full purchase price (¥278,800). （页面已展示事实）
  > - **Order figures:** presale, locked orders (大定), and deliveries are different counts—don’t merge them into one “sales” number. （现有免费 AITO M7 核查同口径）
  > - **Station counts:** `10桩20把闪充枪` describes 10 units and 20 connectors at one site, not a network average. （现有 BYD 核查页同口径）
  >
  > 框下加一行链接文字：`Every claim links back to a dated Chinese page you can open yourself.`（链接到页面现有来源区锚点，不新建假背书）。
- **理由**：买家对静态 PDF 的最大疑虑是“AI 也能生成 5 页文字”。把**具体易错口径**摆出来，比说“专业深度编辑”更能证明这份底稿的价值，且全部可在公开页面当场核验。

### L4（第 4 项配套动作）：发送前只读样品健康自检

- 执行内容（零成本、无部署）：`curl` 检查草稿引用的 4 个链接与 `/china-ev` 的 CTA 链接返回 200（本次已在 12-23 预跑通过），并确认邮件里没有写 `hotlens.ai/buy`（这个地址 404）。
- 耗时：AI 自动 1 分钟，用户 0 分钟。

---

## 5. 哪些 AI 代发、哪些用户本人点提交，各花几分钟？

| 动作类型 | 涉及对象 | 谁执行（获批后） | 流程与回执核对 | 用户本人耗时估算 |
|---|---|---|---|---|
| **公开个人邮箱直邮（6 人：A1–A6）** | `Peter@electrek.co`、`Kevin.williams@insideevs.com`、`suvrat.kothari@insideevs.com`、`tim.levin@insideevs.com`、`fred@9to5mac.com`、`tle@sinoautoinsights.com` | **AI 获批后通过 Gmail 已授权别名 `hello@hotlens.ai` 代发**（逐封单独发，不群发、不 BCC 拼团），或由总管在用户批准后代发 | AI 每封发送后回读 **Gmail SENT**（核对 From/Reply-To=`hello@hotlens.ai`、收件人、Subject、正文一致），记录邮件 message id；之后只在既定复盘日（批 1 在 1-04）查退信和 Cloudflare 转发/Gmail 来信，不把 SENT 当“已读” | 审阅模板与勾选批准：**约 10 分钟一次性**；批准动作本身 **1 分钟**；发送后每周看汇总回信 **约 5 分钟**（AI 先整理） |
| **带验证码或公开联系页表单（B1，及其他类似表单）** | Michael Dunne `/contact-us`（以及未来出现的 reCAPTCHA 表单） | **用户本人点提交**；AI 可在用户授权的浏览器会话里先填好非验证码字段，把最终提交/验证码留给用户（若用户不想开浏览器，直接复制下方文本自填） | 提交后只有看到明确成功提示或收到确认邮件才记“表单已确认”；只表单清空/验证码通过不记成功（沿用项目既有教训）。拒绝重投 | 自填约 **2–3 分钟/份**；若 AI 预填、用户只点验证码和提交，约 **0.5–1 分钟/份** |
| **作者页无公开邮箱（B2、B3）** | Michelle Lewis、Jo Borrás（Electrek 作者页） | 先看作者页公开链接落到哪里：若跳到 X/Bluesky 公开资料且无开放 DM，**建议跳过不强发**（比发公开营销评论更专业）；若有作者个人联系表单或开放私信入口，**用户本人提交/发送**，AI 给短文案 `T-DM-B` | 私信发出记录“已发待回”，没有平台送达回执就标 `delivery unknown`，不当作已读 | 用户查看入口 + 决定是否发：约 **2 分钟/人**，最多 **4–6 分钟** |
| **YouTube 频道商务联系（C1、C2）** | Simply Gregster EV、EV.com 频道 About 页 | **用户本人**（通常要求登录 Google、点“查看电子邮件地址”并过 CAPTCHA） | 若未显示商务邮箱：不猜邮箱、不去第三方网站买/扒，直接放弃或改用公开授权的商务链接；显示后可用已授权邮箱发 `T-YT` 并回读 SENT | 每人登录查看/验证码/复制粘贴约 **2–3 分钟**，2 人合计 **4–6 分钟**（跳过 C1 加拿大对象则减半） |

**给用户的最低时间组合**：如果用户想**最省心地先跑第一步**——只勾选 Q1 选项 A（批准 6 封公开个人邮箱里的前 4–6 封）+ Q2 选一个发件认证处理方案，用户本人全程只需 **10–12 分钟审文案 + 1 分钟点批准**，其余发信、SENT 回执核对和复盘汇总都交给获批后的 AI；表单和 YouTube 的 5 个入口完全可留到批 2 或干脆跳过，不影响 30 天 60–80 人的整体触达计划（后续批次从同类公开邮箱作者池扩充）。

---

## 6. 发送前合规自检表（AI 代发前逐封打勾）

1. 收件地址与文章页/官网公开来源一致，且不在“已拒绝联系/已发过未重发名单”内。
2. 称呼姓名与文章作者一致（发前再点一次文章页，确认仍是该署名，且 Kevin Williams 的 12-23 文章日期已人工点开核对）。
3. 正文字数 80–110（邮件正文含署名；定制首段替换后重新计词），只有 1–2 个链接且全部 `curl` 返回 200，不含 `hotlens.ai/buy` 死链。
4. 商业身份透明（写明 independent project / Guan Hualin / HotLens），没有声称我们被某媒体引用、没有虚构客户或好评。
5. 若提到 US$19，必须同时出现 **December 21 edition / one-time / no future updates / 7-day refund**；若对方只是初次接触且模板定位是送免费样品（A/B 主模板），**不主动硬塞付款链接**，对方回复表示用了/感兴趣后再按手册三问中的报价话术问一次。
6. 不发任何付费工具、不买名单、不承诺返佣；对方一旦表示不感兴趣或要求停止，立即记录停发。
