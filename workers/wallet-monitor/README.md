# Polymarket 钱包交易与结算提醒（5分钟聚合监控）

独立的 Cloudflare Worker，不依赖 Dashboard、Vercel 或钱包私钥。

支持每 5 分钟监控多个钱包，每个钱包独立持久化检查点、待发通知和去重状态。
推送按地址显示自定义钱包名称，未匹配时仍显示原钱包地址。升级前单钱包地址对应的 Durable Object 名称不变，历史检查进度继续保留。

默认监控地址（3 个）：
- 0x9f7eb5bc88342f01d18754be0439fad79ec282ce
- 0x24816c037cdc2c9bd979e69d777541cf560a9b79
- 0x052f4191cd324a348835a846d34df5b0061e53fb

在 Cloudflare Production `WALLET_ADDRESSES` 变量中用逗号隔开地址；兼容仅设置 `WALLET_ADDRESS` 的旧部署。

## 通知范围

- BUY/SELL 成交：每轮按 token/方向/5 分钟合并后，仅当成交金额达到 `MIN_ACTIVITY_ALERT_USD`（默认 $100）才发送，包含方向、份数、成交金额、价格和市场链接；不再展示交易哈希链接。
- 新变为可赎回：区分 WIN（每份回款约 1 pUSD）、PARTIAL（正回款不足 1 pUSD）并提醒手动处理；LOSS（每份回款 0）单独提示。
- 实际 REDEEM：已核实到账金额达到 `MIN_ACTIVITY_ALERT_USD`（默认 $100）才通知；金额缺失时不静默过滤，到账金额不等于利润。结算 WIN/LOSS/PARTIAL 不受此门槛影响。
- 结算归零：仅当 Data API 的 redeemable 为 true 且 curPrice 为 0 时触发；单纯浮亏或低价不触发。
- 仓位提醒默认忽略投入/价值均小于 $5 的仓位；结算归零时保留之前记录的投入，避免零市值被过滤。成交活动全部读取并去重，推送阶段单独按 $100 金额门槛过滤，不会重置检查点。

首次运行只建立基线，不补发历史成交或已经可赎回/归零的仓位。
上线前已经赎回且消失的仓位不会补报。
若归零后在两次轮询之间已赎回而从持仓消失，会通过 REDEEM 活动提示零回款。

## 部署

需要 Node.js 22+ 和 Cloudflare 账号。SQLite Durable Objects 可用于 Workers Free 计划；
实际额度以账号和平台最新限制为准，不保证长期零成本。

在本目录执行：

~~~bash
node test.mjs
npx wrangler@4 login
npx wrangler@4 secret put PUSH_URL
npx wrangler@4 secret put WXPUSHER_SPT
npx wrangler@4 secret put MONITOR_SECRET
npx wrangler@4 deploy
~~~

PUSH_URL 输入你的完整 Server酱³ 推送地址：
https://<uid>.push.ft07.com/send/<sendkey>.send

WXPUSHER_SPT 输入 WxPusher App「我的 → SPT」里的个人令牌。配置后，每条通知会同时发送到 Server酱³ 和 WxPusher；两边都成功后才从 Outbox 移除，单边失败会只重试失败的通道。

MONITOR_SECRET 自行设为一个随机长字符串，用于保护手动测试/状态查询入口。
不要把 PUSH_URL、WXPUSHER_SPT 或 MONITOR_SECRET 提交到 GitHub。无需把浏览器的 Cookie、Origin、
Referer、User-Agent 等请求头复制过来；推送只需 JSON POST。

wrangler.json 已设置 3 个默认钱包地址、$5 仓位门槛、每 5 分钟 Cron、SQLite Durable Object 绑定和迁移。
部署会自动创建存储，不需要手建 KV。
Cron 配置传播可能需要约 15 分钟。实际提醒延迟还受 Polymarket 索引和推送通道影响，
并不保证交易发生后恰好 60 秒内送达。

## 手动验证

用实际部署地址替换 worker.example.workers.dev。先在终端设置 MONITOR_SECRET，
下面的变量不会写进源代码。

~~~bash
curl -X POST -H "Authorization: Bearer $MONITOR_SECRET" https://worker.example.workers.dev/test
curl -X POST -H "Authorization: Bearer $MONITOR_SECRET" https://worker.example.workers.dev/poll
curl -H "Authorization: Bearer $MONITOR_SECRET" https://worker.example.workers.dev/status
~~~

/test 仅发送测试通知；/poll 执行一轮检查；/status 返回初始化、检查时间和待发送数量。
首次 /poll 返回 initialized:true；之后没有新事件属于正常状态。

部署后查看 Workers Logs 确认没有持续错误。Data API 查询失败会保留原检查点并记录错误，后续 Cron 重试；
推送失败则保留 Outbox，不阻塞正常轮询，由 Durable Object Alarm 独立退避重试；如果两个通道只成功一个，下次只重试失败的通道。监控自身停机不能依靠同一个推送服务保证通知，必要时另配外部可用性监控。

## 去重与重试

每个钱包使用一个 Durable Object，合并同一实例内重叠的检查请求。
活动按交易哈希、类型、结果 token、方向、时间、金额、价格等字段去重；
一笔链上交易中的不同结果不会只因哈希相同而被丢弃。

活动从上次检查点向前重查 60 分钟，处理常见索引延迟；超过该窗口才被索引的记录可能漏报。
API 断线期间检查点不前进，恢复后从上次检查点补查；分页超限会明确失败，
不会默默截断数据。长时间离线且活动量极大时需要拆分时间窗口恢复。

检测结果与待发送内容先一起写入持久存储，推送成功后才移出待发送列表。
数据 API 失败不会推进检查点。手机推送服务没有幂等键，因此若推送已被服务接收，
但响应丢失或在确认落盘前进程中断，重试仍可能造成重复，不能保证 exactly-once。

API 某些字段完全相同且无独立日志序号的重复成交可能无法彼此区分。
仓位列表使用偏移分页，在翻页期间快速变动时可能短暂重复或遗漏，下一轮再次检查。
本工具基于公开 Data API，提醒不等于链上最终审计结果。

## 文件

- worker.mjs：Cron、受保护的测试/查询接口、Durable Object。
- monitor.mjs：分页、基线、事件识别、持久 outbox、推送。
- data-api-circuit.mjs：跨钱包 Data API 请求闸门、429 熔断和指数退避。
- test.mjs：模拟数据与推送的行为检查。
- wrangler.json：Cloudflare 部署配置。

没有真实交易、撤单或赎回权限；仅查询和通知。

## 官方参考

- https://docs.polymarket.com/api-reference/core/get-user-activity
- https://docs.polymarket.com/api-reference/core/get-current-positions-for-a-user
- https://developers.cloudflare.com/workers/configuration/cron-triggers/
- https://developers.cloudflare.com/durable-objects/
- https://doc.sc3.ft07.com/en/serverchan3/server/api


## Message delivery audit

The worker stores per-wallet counters in each existing Durable Object (no reset):
- `auditSince`: epoch seconds when this version first initialized audit (not historical data).
- `alertsDetectedCount`, `lastAlertAt`, `lastAlertType`: alerts that met trigger conditions.
- `pushCount`, `lastPushAt`, `lastPushType`: notifications accepted by both configured push providers.
- `pushFailureCount`, `lastPushErrorAt`, `lastPushError`: delivery attempts that failed.
- `lastPushAttemptAt`, `lastPollAt`, `lastPollAlerts`, `lastPollAccepted`, `pending`:
  inspection and queue status (lastPollAt is the latest successful data-fetch checkpoint).

The protected `GET /status` returns these fields separately for each wallet. Worker Logs emit
`wallet_poll_success`, `wallet_alert_detected`, `push_attempted`,
`push_accepted`, and `push_failed`. These events include wallet, type, count
and time, but never PUSH_URL, WXPUSHER_SPT, MONITOR_SECRET, notification body, or market details.
A `push_accepted` means every configured push provider acknowledged the API request, **not** that
the phone displayed the message. A protected `POST /test` verifies the channel,
and does not change a wallet's push counters.

Existing checkpoint/outbox state is preserved. Historic notifications before
auditSince cannot be reconstructed, so pushCount and alertsDetectedCount start at
zero when audit is first initialized. TRADE/REDEEM now use `MIN_ACTIVITY_ALERT_USD` after aggregation to filter notifications only;
all observed events are still deduplicated, while resolution/risk alerts bypass the floor.

## 推送的钱包名称和当前持仓摘要

通知中的钱包展示名称（不区分大小写）：
- 0x9f7eb5bc88342f01d18754be0439fad79ec282ce → PigsWallet
- 0x052f4191cd324a348835a846d34df5b0061e53fb → ChrisZyy
- 0x24816c037cdc2c9bd979e69d777541cf560a9b79 → RealChris
- 其他钱包地址 → 原样显示地址。

成交、实际赎回、结算/可赎回通知均附加：预计结束、当前该选项总持仓（份）、
当前持仓市值（USDC）和买入均价（USDC/份）。信息来自同一轮
Data API /positions 的 size、currentValue、avgPrice、endDate。
这里的「总持仓」指本钱包在该市场 outcome/选项上的剩余份额，而不是单笔成交量；
不同市场选项不会被错误合并。预计结束日期属于市场元数据，不保证结算时间。
endDate 只有日期时注明「仅提供日期」；缺失或占位符标注「暂无数据」。
卖出全部持仓或持仓接口还没索引到时，数量、市值与均价会标注暂无数据，绝不拿单笔成交量代替。

不再展示 Polygonscan 交易哈希链接；保留 Polymarket 事件市场链接。
旧的持久化待发送消息也会移除交易哈希链接，但不能为历史消息反向补齐缺失的持仓快照。
钱包的 Durable Object ID、检查点、推送审计、Cron 和密钥均不变。

## 新版 Server酱通知格式

每条通知会使用 Cloudflare Secret 中已配置的通道：保留 `PUSH_URL` 可继续发送 Server酱³，设置 `WXPUSHER_SPT` 后会额外发送 WxPusher。Outbox 会记录每个通道的成功状态，故障重试时只发送尚未成功的通道。

- 锁屏标题 title：🟢 BUY / 🟠 SELL / 🏆 WIN / 🔴 LOSS / 🟣 PARTIAL / 💰 REDEEM + 钱包名称 + 主要金额。
- 通知摘要 short：市场名称、YES/NO、成交份数和单价或预计盈亏。
- 正文 desp：支持 Markdown 的市场、成交/结算信息、持仓摘要、预计结束时间与市场链接；不包含交易哈希链接。
- 若 redeemable=true 且 curPrice=1，则 WIN；curPrice=0 为 LOSS；0<curPrice<1 为 PARTIAL，需以最终规则为准。
- 结算盈亏仅在 Data API 的 grossInitialValue 或 initialValue 提供可用的剩余仓位成本时计算，属于估算，非历史全部净盈利。
- 每条推送尾部增加 **💳 钱包余额（链上 pUSD）**：通过 Polygon RPC 的 ERC-20 balanceOf 读取 Polymarket V2 的 pUSD（6 位小数），最多尝试两个 RPC 节点，查询失败只显示暂时无法获取，不阻止成交通知。
- 该余额不等于真正 Available balance：挂单占用可能使可下单金额更低；准确的 CLOB 可用余额需额外授权认证，本工具不收集任何钱包签名/密钥。
- 仅在有待推送消息时查询 pUSD，不增加每分钟空闲 Cron 的链上请求；同一轮推送共享余额结果。
- 修改不触碰 Durable Object 命名、存储结构、Cron、既有消息队列和计数。旧待发通知发送时也附加余额，但不会虚构历史成交数据。

## V2 可靠性升级（2026-10-23）

- **每 5 分钟 Cron**：`*/5 * * * *`。同钱包、同 outcome token、同 BUY/SELL 方向、同五分钟 UTC bucket 内的拆单合并成一条通知；成交金额/份数求和，成交价格按金额加权。普通 TRADE/REDEEM 走 $100 推送门槛，WIN/LOSS/PARTIAL 等结算事件仍独立提醒。
- **可靠 Outbox**：先将检测到的事件、checkpoint 与待发消息存储到原 Durable Object，再尝试 Server酱。推送失败不会阻断新数据检测，原消息持久留队，由 DO Alarm 进行退避重试。
- **60 分钟活动回查窗口**：针对索引延迟保留 60 分钟重叠，结合逐 fill 的 activityKey 去重；极端超过窗口的索引延迟仍需更深的定期回查。
- **429/503 恢复**：生产路径由 `_system_data_api_circuit_v1` 统一协调三个钱包的 Data API 请求，默认全局间隔 2 秒、同一时间只保留一个请求租约；429 不再由每个钱包独立重试，而是统一遵守 `Retry-After`，无该字段时按 5 分钟起步的指数退避并加入抖动。短暂的正常间隔会等待，较长的全局退避会直接跳过本轮，保留原检查点。
- **健康指标**：每个钱包 DO 只持久化轮询错误和成功/失败次数；由 `_system_monitor_health_v1` 这个独立 Durable Object **统一发送 MONITOR 异常和恢复通知**。纯 429 连续失败 12 轮或距离上次成功超过 60 分钟才升级；其他错误连续失败 6 次或约 30 分钟升级；三个钱包均连续成功 3 次后发一条汇总恢复。发生同类新故障时 6 小时冷却。
- **Data API v2 Shadow**：每个钱包每六小时对 `/v2/positions` 进行一次只读游标分页查询，与当前 v1 仓位做 token 集合和 share 数量对照。仅记录数量与差异，不修改结算判断、PnL、Outbox 或检查点。`V2_SHADOW_ENABLED=true` 开启，设置为 false 关闭。v2 故障不会影响 v1 通知。
- **状态兼容**：本升级继续沿用全部钱包独立的 DO ID、pending、seen、checkpoint、audit，密钥和历史账本不需要迁移/重置。
- **状态接口**：原 `/status` 返回每个钱包的推送审计、Data API 错误分类、Retry-After 和当前退避状态；需带 `MONITOR_SECRET` 的新 `/monitor-health-status` 显示跨钱包告警协调器状态与其 Outbox 待发条数。


## V2 position lifecycle + winning ROI/APR + settlement net (2026-10-23)

1. Snapshot all nonzero /positions share sizes per token after each successful polling round. Classify a grouped BUY or SELL only if previous/current snapshots match the new fill quantity within tolerance; if API indexing is late, a transfer overlaps, or the wallet lacks a prior snapshot, keep generic BUY/SELL. Never infer EXIT from an absent row alone.
2. One same-token direction group across the entire polling round may become OPEN, ADD, TRIM or EXIT. Mixed sides or multiple 5-minute buckets remain BUY/SELL to avoid attribution errors. Confirmed EXIT displays 0 remaining shares.
3. Every BUY, including OPEN/ADD, displays conditional full-win GROSS ROI = (1 / current_avg_price - 1) x 100%, and SIMPLE annual APR = gross ROI x 365 / estimated remaining days. This assumes that specific outcome wins and each share redeems for $1; it is NOT probability-weighted expected return or guaranteed yield. Buy fees, gas and slippage are excluded. If Gamma only reports YYYY-MM-DD, APR uses end of that UTC date as a rough placeholder, not a settlement promise. Invalid/expired/<1 day windows suppress APR.
4. For new WIN/LOSS/PARTIAL transitions only, query Data API v2 /v2/positions with status=REDEEMABLE to obtain total_cost_usdc, an inclusive remaining-entry basis. Estimated net profit on still-held shares = shares x resolved payout price - total_cost_usdc. Display entry_fees_usdc for disclosure only (already included in basis; do NOT subtract twice). Any realized_pnl is separate historical realized PnL. Net excludes wallet gas and other off-platform expenses, and not earlier realized trading PnL.
5. If v2 is unavailable, cost missing or share amounts disagree with the v1 indexer, do not display a fabricated net figure. Optional gross-only estimate is clearly identified, without preventing the settlement notification.
6. Persist precise resolutionKind alongside legacy status to detect PARTIAL -> WIN changes. Existing redeemable/lost records migrate without duplicate historical settlement alerts. Wallet identity, current Durable Object checkpoint/outbox, 5-minute Cron, ServerChan and pUSD footer remain unchanged.


## 独立可用性检查（外部 watchdog）

- Worker 公开但只读的 `GET /health` **无需 MONITOR_SECRET**，只返回 `{"ok":true|false,"checked":3}`，不会暴露钱包地址、持仓、检查点、余额、PUSH_URL、异常细节或其它私密数据。
- 健康标准：三个钱包 Durable Object 均已初始化，且 `lastSuccessAt` 距离现在不超过 20 分钟；所有钱包正常才返回 HTTP 200，否则返回 HTTP 503（`Cache-Control: no-store`）。此接口**不执行交易查询**，不影响 Cron、现有审计和 Outbox。
- 独立的 GitHub Actions `wallet-monitor-health.yml` 工作流在仓库默认 `main` 分支每十分钟探测该接口；若无法访问、超时、或返回非 200，自动新建/复用一个故障 Issue，恢复后留言并关闭。同一故障不反复创建 Issue。
- 监控站点：`https://polymarket-wallet-monitor.chriszyy3.workers.dev/health`。
- GitHub Actions 故障 Issue 通知由用户 GitHub 通知设置决定，**并不等于 Server酱消息或独立推送服务 SLA**；GitHub 定时工作流有延迟或无法触发的可能，需在高可靠要求下接入其他第三方 uptime 平台。
- 默认保持 `/status`、`/poll`、`/test` 的鉴权不变。不新增任何 API 密钥和钱包签名权限。


## Asset digest, redeem and market-risk alerts

**Daily (Beijing ~08:00)**: existing 5-minute Cron tries to prepare one three-wallet report from 08:00 Beijing onward. If the morning attempt cannot use all three fresh snapshots, a later tick that same day can catch up, labeled with its actual Beijing summary time; it does not re-fetch positions or create a missed prior-day report. Each wallet stores a fresh compact position snapshot after a successful poll; a separate coordinator Durable Object `_system_daily_digest_v1` accepts at most one report per Beijing calendar day. The message is persisted in the existing Outbox mechanism and retried if ServerChan is unavailable. No additional Cron schedules, database or API keys are needed.

The daily report separates on-chain wallet pUSD (not order-adjusted available balance), live/unresolved market-value estimates and potential unredeemed payouts. Their sums do not double-count redeemable positions. Gross floating PnL is a mark-to-market estimate based on currentValue and initialValue/avgPrice; it is not a fee-inclusive or realized net profit. Missing RPC/valuation data yields `unavailable`, not an invented zero.

**Redeemable cash**: a position must remain redeemable with positive estimated payout for at least 6 hours and be worth at least $5 before a `💰 CLAIM` reminder is emitted for the wallet. The same token can be reminded no more often than every 24 hours. All qualifying tokens in a wallet are grouped into a single alert per poll. Loss outcomes with zero payout are not advertised as reclaimable cash. Existing wallets seed new tracking state on rollout, preventing a wave of historical notices.

**Market price risk**: current, open, non-dust holdings from the Data API are monitored on the existing 5-minute poll. A risk event occurs when the *observed reference price* crosses below 0.90; or falls at least 5% below the wallet's average entry price; or falls by at least $0.05 in one successful polling interval. Multiple reasons per token and multiple tokens per wallet are grouped in one risk message, with a 24-hour per-token cooldown. On upgrade, observed marks silently initialize their baseline. These are price-based triggers, not executable order prices or liquidation advice.

Default Wrangler text vars:

- `DAILY_REPORT_ENABLED=true`
- `REDEEM_REMINDER_ENABLED=true`, `REDEEM_DELAY_HOURS=6`, `REDEEM_COOLDOWN_HOURS=24`, `MIN_REDEEM_USD=5`
- `RISK_ALERT_ENABLED=true`, `PRICE_ALERT_FLOOR=0.90`, `COST_DRAWDOWN_PCT=5`, `RAPID_DROP_POINTS=0.05`, `RISK_COOLDOWN_HOURS=24`
- `DATA_API_CIRCUIT_ENABLED=true`, `DATA_API_MIN_INTERVAL_MS=2000`

The default public `GET /health` still provides no personal portfolio values. New internal DO-only `/digest-snapshot`, `/digest-state`, `/digest-enqueue` routes are not exposed by the Worker's public HTTP routing. Existing protected `/status`, `/test` and `/poll` are unchanged. New storage fields only extend existing wallet DO state; no wallets, secrets, transaction permissions or checkpoints are reset.

## Tests

```bash
node workers/wallet-monitor/test.mjs
node workers/wallet-monitor/test-digest.mjs
```

## 自动赎回钱包通知策略（2026-10-24）

- 默认 `REDEEM_REMINDER_ENABLED=false`：停用“可赎回超过 6 小时”的 CLAIM 催办，适合已经自动赎回的钱包。该机制仍可按需手动开启。
- 新的 `REDEEM` 活动继续触发通知：当 Data API 返回正数 `usdcSize`，标题展示 `💰 已赎回 · <钱包名称> · $到账金额`，正文继续包含市场、选择、份数、活动报告的赎回到账金额与链上钱包余额。
- 零回款标为“零回款赎回”，没有可核实的金额则标为“赎回记录（到账待核实）”，不会误报已到账正数金额。
- WIN / LOSS / PARTIAL 结算结果仍按原机制单独提醒，不能取代链上实际赎回。日报保留“待赎回金额”作为统计，不再因此触发催办推送。
- 已持久化的交易去重记录和 Outbox 保留；不重置任何钱包状态，不更改 Cron 频率。


## 2026-10-24: Data API v2 主接口切换（旧版接口退役）

Polymarket 数据 API v1 官方迁移时间表标注 2026-10-24 退役。此 Worker 现已支持独立 `DATA_API_PRIMARY=v2` 主数据读取，且原 v1 读取逻辑保留为临时回滚选项。

- `DATA_API_PRIMARY=v2`：核心仓位查询走 `/v2/positions`，核心买卖/实际赎回查询走 `/v2/activity`。接口使用标准 `{data,pagination}`、`pagination.next_cursor` 游标分页，禁止旧 `offset`；429 由账户级闸门统一退避，502/503/504 仍由 `data-client.mjs` 做有界重试。
- 字段适配：`token_id -> asset`、`current_size -> size`、`avg_price -> avgPrice`、`current_price -> curPrice`、`total_cost_usdc -> grossInitialValue`、`entry_cost_usdc -> initialValue`、`usdc_size -> usdcSize`、`transaction_hash -> transactionHash`，保留费用字段和市场标题、选项信息。
- `current_size` 是剩余份数，`total_size` 是累计买入份数，绝不能混用。缺失的仓位数量、活动身份、或游标异常直接失败，不当作零仓位并推进 checkpoint。
- 新老版本迁移第一轮，对已有 Durable Object 的近 60 分钟已通知事件按交易哈希、资产、方向、成交份数及时间进行兼容去重。旧队列、历史检查点、钱包标签、持仓快照和审计字段均不重置。
- 进入 v2 的第一轮，风险价格监控只更新当前基线，不把新旧来源的参考价格差异误报为风险事件。
- 原 `V2_SHADOW_ENABLED` 只用于 v1 主接口与 v2 并行对照；v2 已为主接口时自动跳过重复影子读取。
- 若需要快速回滚，仅可把 `DATA_API_PRIMARY` 改为 `v1`（前提是旧 API 尚可用）。不建议长期回滚到即将退役的 v1；应优先修复 v2。
- 测试：`node workers/wallet-monitor/test-v2-primary.mjs`，包括多页游标、旧事件桥接去重、真实 BUY/ADD/WIN/REDEEM、无损 checkpoint 以及异常数据失败保护。

## 低 Mark APR / 可考虑卖出提醒

- 默认开启：`LOW_APR_ALERT_ENABLED=true`。
- 触发阈值：`LOW_APR_THRESHOLD_PCT=10`。
- **触发依据与 Dashboard 统一为 Mark / Current APR**：使用 Data API 的 `curPrice` 计算，`APR = (1 / curPrice - 1) × 365 / remainingDays`。
- Mark APY 继续展示作复利参考，但**不参与触发**。
- CLOB Best Bid 的可执行 APR/APY 只用于说明真实退出条件，不参与是否发提醒。
- 若 Mark APR 低于阈值，即使 CLOB 暂时不可用，也仍会提醒，并把可执行价标为暂不可用。
- 恢复门槛：`LOW_APR_RECOVER_PCT=12`。触发后只有 Mark APR 恢复到 12% 以上才重新武装。
- 检查频率：`LOW_APR_CHECK_MINUTES=30`；Wallet Monitor 本身仍每 5 分钟轮询。
- 重复提醒冷却：`LOW_APR_COOLDOWN_HOURS=24`。
- 延续 `MIN_POSITION_USD=5` 过滤小仓位。
- 推送包含：钱包、市场/方向、Mark 价、Mark APR、Mark APY、持仓价值、Best Bid、可执行 APR/APY、买一深度、持仓数量、均价和预计结束日期。
- 日期型 `endDate` 按美东当天结束估算，与 Dashboard 的结算日口径保持一致。
- 兼容旧 `LOW_APY_*` 环境变量作为临时 fallback；新部署只写入 `LOW_APR_*`。


## 普通交易/赎回推送金额门槛（2026-10-28）

- `MIN_ACTIVITY_ALERT_USD=100`：对 BUY、SELL、REDEEM **普通活动通知**，低于 $100 不推送，**恰好 $100 会推送**。
- 先用现有五分钟拆单合并，再按 `usdcSize` 判断，避免多笔小额 fill 单独刷屏。若 `usdcSize` 缺失，只有当 `size × price` 可核实时才估算；两者都不可靠则保留通知，避免误删重要事件。
- 过滤**只影响新通知入队**，不影响历史活动的去重、原有检查点、钱包持仓、DO 快照与日报；已持久化 Outbox 的旧消息继续正常投递。
- **不受过滤影响**：WIN、LOSS、PARTIAL 结算通知，低 APR 与价格风控，MONITOR 故障/恢复，日常资产报告及任何独立异常告警。
- 若不希望过滤，可以将变量改为 `MIN_ACTIVITY_ALERT_USD=0`。未设置变量的旧部署也保持全部成交活动推送的兼容行为。
- 这是**成交/赎回金额过滤**，并非对浮动市值、日内 P&L 或单次价格涨跌的 $100 门槛。


## 多钱包 MONITOR 限流防抖和聚合告警

- **轮询节奏**：维持 `*/5 * * * *`。3 个钱包 DO 独立检查点，启动时间错峰约 2.5 秒；某一个钱包被限流不会令其他钱包的正常持仓活动丢失。
- **429 防抖**：客户端对可重试错误最多两次有界重试；尊重 `Retry-After` 头，不会等待几十分钟占用 Worker。钱包 DO 记住允许重试的最早时刻，并在需要时跳过若干 Cron tick。跳过不会算成功，也不会前进活动 checkpoint。到期后继续从上次成功记录补查。
- **错误信息**：日志和钱包审计仅记录安全的端点路径、HTTP 状态、Retry-After 秒数、CF Ray 或 request ID（存在且格式合规时）；不记录 URL 参数、推送密钥或交易细节。
- **单份合并告警**：专用 DO `_system_monitor_health_v1` 在三个钱包本轮轮询结束时评估并通过**自己的持久化 Outbox**仅发送一份汇总 MONITOR 异常/恢复推送。送达失败使用 DO Alarm 重试。
- **分流监控推送门槛**：同一钱包的同一数据流（成交、持仓或行情）连续标记异常至少 60 分钟才推送；恢复即清除对应计时。分流监控新告警间隔至少 24 小时，未推送的短暂异常不发送恢复通知。实时健康状态、轮询与外部检查不受影响。
- **旧版全量轮询触发门槛**：纯 429 连续 12 轮失败或最后一次成功已经超过 60 分钟（含正在 Retry-After 暂停的情况）；其他持续性数据/运行时错误连续 6 轮。忽略零星 429。
- **恢复门槛**：全部监控钱包均至少连续 3 轮检查成功，且最近成功时间不陈旧，才会发一条统一恢复通知；单次成功不能清除告警。
- **旧版全量轮询再次告警冷却**：同一监控服务在 6 小时内不会重复发送新的 MONITOR 故障消息；若短暂恢复后又故障，冷却期内会静默记录并继续检查，只有确实再次超过冷却且仍持续故障时才发送。持续同一故障不会每 6 小时自动骚扰。
- **可调配置**：`MONITOR_429_FAILURE_ROUNDS=12`、`MONITOR_OTHER_FAILURE_ROUNDS=6`、`MONITOR_429_ALERT_MINUTES=60`、`MONITOR_RECOVERY_SUCCESS_ROUNDS=3`、`MONITOR_ALERT_COOLDOWN_HOURS=6`。
- **查看状态**：`curl -H "Authorization: Bearer $MONITOR_SECRET" https://worker.example.workers.dev/monitor-health-status`，不会对外公开。
- **不变**：$100 成交/赎回过滤、WIN/LOSS、低综合 APR、CLOB 风控、日报及独立的公开 `GET /health` 不变。独立的 GitHub Actions 外部可用性检查仍可探测 Worker 全局停机。
- **升级边界**：新的协调器从第一次升级后的 Cron 建立状态，旧三个钱包的检查点和 pending 通知全部保留，不重置历史活动。此前已排队的旧 MONITOR 通知若尚未发送，仍需按原 Outbox 语义投递。


## 429 全局服务容量保护与成交持续监控（2026-11-11）

- **2026-11-11 改为与 Dashboard 相同的 `/v2/positions` 查询方式**：`status=OPEN`、`filter_type=TOKENS`、`filter_amount=0`、`limit=500`、完整 cursor 分页；不传 `include_archived`（默认 `false`），不指定排序（默认按 `CURRENT_VALUE`）。用户明确选择与 Dashboard 统一。与原版不同，**归档市场中仍持有的仓位将不会出现在常规持仓快照中**，其相关结算/风控提醒可能缺失；即使未出现，也不得推断该仓位已清仓、已赎回或亏损。交易/赎回活动通过独立 `/v2/activity` 同步，仍按活动明细推送。
- 新增独立 DO `_system_data_api_circuit_v1` 的**跨钱包 Data API 429 熔断与请求闸门**：所有直接访问 `data-api.polymarket.com` 的钱包请求共用一个 2 秒最小间隔和单请求租约。任何 `/v2/activity` 或 `/v2/positions` 429 都会暂停全局请求；无 `Retry-After` 时从 5 分钟开始按次数指数退避，最长默认 60 分钟，并加入随机错峰。同一时间只允许一个恢复探针。
- Cron 仍为每 5 分钟，三钱包的完整轮询继续顺序执行；全局闸门会把短暂请求间隔自动拉开，第一钱包触发 429 后后续钱包不会继续撞同一限流。BUY/SELL/REDEEM 活动检查频率保持不变。
- **活动查询与持仓查询解耦**：`/v2/positions` 返回 429 或被熔断时，已初始化的钱包会单独查询完整 cursor 的 `/v2/activity`，核实 TRADE/REDEEM 的 transaction_hash、token_id、时间、方向和金额。成功后可发送精确的 BUY/SELL/REDEEM 活动通知，仍按 $100 门槛/5分钟合并。**不把这些交易反推为首次建仓、清仓或已结算**，不发基于陈旧持仓价格的 APR、WIN/LOSS 或风控提醒；成交通知正文明确说明当前仓位数据暂不可核实。
- 新增独立 `activityCheckpoint`，只有整个活动分页完整成功后才前进；保存 `seen` 和持久化 Outbox 避免重复通知。原有 `checkpoint`、`lastSuccessAt`、持仓快照、追踪状态仍以**完整持仓及活动都成功**为准，失败不会覆盖为零仓位。全量恢复后按活动检查点重读重叠窗口，回收已去重事件并重新评估持仓状态。
- 如果 `/v2/activity` 也报错：不推进任何活动检查点，抛错进入原有 MONITOR 故障记录与汇总告警；仍保留历史未发送通知。
- Data API 响应的 `x-trace-id` 及 JSON `trace_id`/`code` 按严格格式清洗后存储，供 `/status` 与汇总 MONITOR 诊断；不存储完整上游 URL、钱包地址参数或访问密钥。全局熔断状态可通过需要 `MONITOR_SECRET` 的 `GET /data-api-circuit-status` 检查；原有 `/position-circuit-status` 仍保留为持仓专项后备熔断状态。
- 独立 `GET /health` 仍依据**完整持仓刷新**时间判断健康；仅活动还在同步但持仓陈旧时会显示不健康，避免误报“一切正常”。MONITOR 汇总通知在可确认时展示活动最近成功时间。
- 禁止将异步限流视为钱包没有仓位；不自动交易、不改变风险阈值、5分钟成交监控或每日资产播报。此前独立 MONITOR 恢复须所有钱包连续完整成功 3 次。
- `DATA_API_CIRCUIT_ENABLED=true` 开启账户级闸门，`DATA_API_MIN_INTERVAL_MS=2000` 控制健康状态下的最小请求间隔；需要紧急回滚时可设为 `false`。原有 `POSITION_CIRCUIT_ENABLED` 仍可单独控制持仓专项后备熔断。
- 回归测试：`node workers/wallet-monitor/test-data-api-circuit.mjs` 与 `node workers/wallet-monitor/test-position-circuit.mjs`，覆盖全局请求间隔、Retry-After、恢复探针、长退避和不向上游重复请求。


## Auto Sell Planner · Mark APR Dry Run (V1, 2026-11-11)

- 此阶段**完全只读**。不会连接钱包、签名、提交、取消或更改真实挂单，也不会创建虚构的订单 ID。自动 SELL 只是一条计划，不是实际订单。
- 复用 Cloudflare Worker 原有每 5 分钟 Cron。仅在正常取得完整持仓时，按同一次位置快照更新 `autoSellPlan`，不额外请求 Data API；429 熔断或 activity-only 降级时，不覆盖最后一次完整计划。
- 独立于现有 `LOW COMBINED APR`：后者仍按综合 Mark + Holding Rewards APR 每 30 分钟检查、10% 触发和 12% 恢复；本模块仅使用 **Mark APR** 计算 SELL 理论价。默认目标 `AUTO_SELL_TARGET_MARK_APR_PCT=12`，`AUTO_SELL_DRY_RUN_ENABLED=true`（不配置变量时即默认 Dry Run 开启），也可在 Cloudflare vars 中关闭或调整。
- 每个钱包的现有 Durable Object 中新增 `autoSellPlan` 持久化字段，按 Token ID 存储计划。包括仓位份额、Mark APR、预计结算日、未按 Tick 取整的理论价、模拟变更意向和最近完成检查时间。仅利用已有同钱包 DO，不重建 Namespace，也不覆盖原有 checkpoints/推送队列。
- 只在已授权的 Worker `GET /auto-sell-plans` 返回三钱包合并的只读状态。不会公开钱包仓位或目标价。
- Worker 没有读取 Tick Size、订单簿、可用份额和现有挂单，因此**不提供可执行挂单价格**：`proposedLimitPrice:null`，仅提供 `theoreticalPrice`。不发新的模拟状态提醒，以免造成推送噪音。
- Dashboard 的打开盘口详情会每五分钟刷新一次当前合约 CLOB 报价和 Mark APR（页面前台可见时），使用当前验证过的 Tick Size 将理论 SELL 价格**向上取整**；如果目标价已超过市场允许的价格上限，不会向下强行调整，而是显示不可执行状态。它仍不查询钱包实际可用于下单的 shares、已有卖单、交易费，因此所有价格和金额仅供规划。
- Dashboard 的 Target APR 保存在浏览器本地，默认显示 12%（每个 Token 可单独设置）。它**还未同步到 Cloudflare Worker**：后台统一使用 12% 或环境变量配置。后续实现真实交易前，必须将策略配置持久化到后端，并验证钱包授权、订单占用和订单生命周期。
- 目标价随剩余预计期限动态提高；市场在 endDate 后仍未 resolve 时不能计算有效目标 APR。实际延迟结算将改变年化，且合约结算输掉时损失本金。
- Tests: `npm test`, `npm run check`, `node workers/wallet-monitor/test-auto-sell-planner.mjs`; 当前低 APR 通知不改阈值、不改行为。

## 2026-11-29: adaptive rate-limit fairness and history catch-up

- Every scheduled poll checks the internal last attempted position-query timestamp and orders wallets oldest-first (rotating ties). No additional Polymarket API request is made by this scheduling read.
- After a 429, exponential backoff and Retry-After remain unchanged. For one hour starting at the first successful recovery query (even after a long Retry-After), the next expensive position query waits at least four minutes after each successful query. Ordinary successes do not extend that one-hour recovery window. Trade/activity polling continues on every existing five-minute tick. This favors fair coverage and avoids immediately bursting the API again; holdings/settlement checks can be delayed. The 20-minute public health freshness limit and existing alert deduplication are unchanged. No guarantee is made that provider-side 429s will disappear.
- Daily GitHub portfolio snapshots retry at 09:10, 11:23, 15:43 and 20:37 Beijing time. Retry only missing or inconsistent wallets and preserve the first real successful daily capture. GitHub schedules remain best-effort; no backdated prices are fabricated.
- The external GitHub watchdog runs at minute 3, 13, 23, 33, 43 and 53; a health failure appears in the run summary even when the issue-deduplication workflow itself completed successfully. The existing outage issue stays open until a fresh HTTP 200.

### Hybrid Vercel reader V1 (opt-in)
Cloudflare keeps the five-minute Cron, Durable Objects, alert deduplication and daily digest. When a dedicated POSITION_READER_TOKEN secret is configured, one position read attempt is permitted per tick (four-minute global spacing); three healthy wallets rotate approximately every 15 minutes while activities remain on their five-minute cadence. The fixed Vercel POST endpoint /api/internal/monitor-positions requires an independently generated 256-bit token and a wallet allowlist in POLYMARKET_MONITOR_READER_TOKEN and POLYMARKET_MONITOR_READER_WALLETS. It reads only the approved V2 position query, preserves pagination and Retry-After, and rejects stale responses. No raw positions cache, arbitrary forwarding, automatic provider switching, or trade execution is introduced. Existing 20-minute freshness guards and exponential backoff remain. Without the Worker token the legacy direct reader remains the default; only change mode as an explicit operator decision after checking outstanding rate-limit windows. Deploy Vercel first; configure both secrets outside git; validate unauthorized rejection and real authenticated production polling. Never print or commit token values. If hybrid fails, keep the activity feed active and report stale positions; do not bypass an upstream 429. Roll back code/config through the known previous Worker version only after respecting cooldowns.

### V3.1 event-driven wallet monitoring (hybrid mode)
- Cloudflare still wakes every five minutes. Activity V2 is read before any heavy wallet request. All new TRADE/REDEEM events, including below the notification threshold, mark that wallet for reconciliation. Activity failure preserves its checkpoint; a positions failure does not prevent activity-only notifications. A discrepant newly indexed trade permits one delayed confirmation read; never infer a full exit from a missing row alone.
- Real V2 positions are read through Vercel on baseline migration, once daily from 08:00 Beijing, on new activity, or when an observed closed market needs wallet confirmation. Catch-up can refresh old snapshots only until the daily report is queued; daily reports require actual same-morning-or-later snapshots within 20 minutes and no pending reconciliation. A closed market is not proof of redemption or a winning payout. Unconfirmed closed positions are rechecked at most hourly after a successful wallet read; rate-limit state remains authoritative.
- Each clean wallet's retained verified holdings are re-priced using batched Gamma condition_ids (open first, missing IDs queried closed), exactly matching outcome-token IDs, every 15 minutes. Invalid/missing market data is not a zero price, doesn't delete baselines and doesn't trigger a heavy positions fallback. Gamma mark is indicative, not executable; migration seeds price-risk baselines without false cross-source alerts, retaining cooldowns. Existing low combined APR check uses fresh market marks, reward eligibility and CLOB bid, at most every 30 minutes. No risk calculations from a known dirty holdings snapshot. Daily digest still uses only actual wallet positions. Activity-only notices explicitly withhold unverified position quantities.
- /health returns aggregate component counts in hybrid mode: activity 20-minute freshness, daily positions after 08:30 Beijing (and pending reconciliation under 20 minutes), market 35-minute freshness. Normal planned gaps no longer imply 20-minute position failure. The existing account-wide alert coordinator deduplicates actual component outages. Positions/market cadence is bounded by provider backoff and missed Cron invocations. Unseen transfers/splits/merges outside the existing TRADE/REDEEM activity filter reconcile at the next daily wallet snapshot; no invented holdings. The daily history GitHub Actions workflow is unchanged.
- Runtime uses existing Vercel auth and DO bindings; no new secrets/resources, no order submission. Set EVENT_DRIVEN_MONITOR_ENABLED=false to restore V3.0 while preserving shared limiter and checkpoint state. No automatic provider fallback.

Activity Retry-After is persisted independently of wallet positions. A transient activity failure does not mark a still-fresh feed unhealthy until three failures or the 20-minute age limit. Holding-reward eligibility is matched to each condition, even when multiple held outcomes share one event slug; each slug is read once per APR check.

Worker outbound requests use redirect:manual, explicitly rejecting 3xx. The Workers Fetch API does not implement redirect:error; do not use it in Worker modules. The Vercel Node runtime has its separate read policy.


## V3.2 daily history source

The existing five-minute Cron also captures the daily 08:00 Beijing history after each wallet's real full-position refresh succeeds. It reuses the same position response stored in that wallet's Durable Object and reads the pUSD cash balance once; it does not issue a second positions request. A dedicated SQLite table in the existing Durable Object namespace stores one immutable snapshot per configured wallet and Beijing calendar day.

Read-only public endpoints:
- /history/portfolio?address=0x... returns portfolio history for a configured wallet (omit address for all configured wallets).
- /history/positions?date=YYYY-MM-DD returns the daily per-token snapshot.

These records are the primary Dashboard source. The Dashboard merges them with the public GitHub JSON archive, preferring Cloudflare for dates captured there and using GitHub for older dates or Cloudflare outages. The GitHub Actions history workflow mirrors Cloudflare records into the existing JSON files first; it falls back to direct capture only for wallets still missing or when the Cloudflare history endpoint is unavailable. No additional binding, database, secret or cron product is required. The existing ServerChan digest/outbox and five-minute activity polling are unchanged.

## V3.4 indexed cash-flow ledger

Each configured wallet has its own indexed ledger Durable Object. After complete daily history, the existing Cron attempts at most one wallet per tick in Beijing 08:20–10:00 or 20:00–22:00, at most two attempts per wallet/day. The first read covers the earliest configured historical valuation; subsequent reads replace a three-day overlap and extend the range. SQL publishes coverage and daily success atomically; a failed read never overwrites valid coverage. The shared ledger cooldown honors upstream Retry-After. The existing dedicated reader token is read-only: the new Vercel reader fetches official data and the Worker exposes only a scoped GET for stored coverage; no external ledger writes or trading routes are added. Dashboard uses complete durable indexed coverage within a 36-hour freshness limit, otherwise bounded live fallback (except known provider cooldown). Native user-pnl cashflow_net is compared on exact UTC observations when available; discrepancies suppress intersecting periods. This is an official-source consistency check, not an independent Polygon audit. Historical corrections older than the overlap and unindexed transfer classes remain possible. No raw transaction-level ledger is published into the public GitHub archive.
