# AiLGNS Whale Radar · 大户雷达

Anubis 链上 AiLGNS 大户持仓与资金流向监测站。只读公开链上数据，不连接钱包、不需要私钥、不执行交易。

**公网在线（科技感亮色版：冰白玻璃 + HUD 青色 + DAI 算力倒计时终端）→ [https://caoge990.github.io/ailgns-whale-radar/](https://caoge990.github.io/ailgns-whale-radar/)**

> 本地开发预览仍可用：[http://127.0.0.1:8796/](http://127.0.0.1:8796/)。科技感亮色版已于 2026-12-27 推送到 GitHub `main` 并通过 GitHub Actions 成功发布；Actions 已重新启用，继续按约 15 分钟定时采集部署（GitHub 定时任务可能排队延后，页面显示的是实际快照时间）。

> 新 UI 是冷色科技亮色主题：冰白玻璃面板、细网格背景、电光蓝→青色渐变、局部深色 HUD 数字仪表；`public/tech.css` 作为覆盖层保留上方原亮色底稿。主页面抬头新增「用 DAI 买算力」倒计时：读取 ailgns.ai `/api/v1/helix/state` 的今日存入 / 上限 / 剩余额度 / 算力倍率，按北京时间每天 `00:00` 重置、`12:00` 加开 1,000,000 DAI 的规则每秒倒数；**倒计时以 Anubis RPC 最新区块时间校准**后以单调时钟推进，不用访客电脑的系统时间当链上时间。抬头只保留状态与倒计时，不放详情链接卡片。
>
> 抬头的「今日抢额明细」另外从 [ailgns.ai 每日复盘](https://ailgns.ai/data/deposits) 读取并展示：两轮额度达 99% 的用时、最大单笔存入及地址、最后一笔存入时间（UTC+8）、抢到额度的唯一地址数、首次存入地址数与总存入笔数。该 HTML 页面响应较慢且会波动，所以服务端把它与链上时钟/额度状态分开缓存：用上次成功的同日明细立即展示并在后台刷新，不会拖慢倒计时。
>
> 数据新鲜度有明确提示：主额度/链上时钟刷新失败时标签改为「刷新失败 · 显示缓存」并列出旧缓存时间与错误；每日摘要刷新失败或超过 2 倍缓存周期未更新也会在抬头显示黄色警告。不会把旧数据继续标成实时值。

![资金流向总览](docs/preview/flow.png)

## 这个站点回答什么

- **谁是大户**：外部钱包余额 Top 50，分层展示；协议金库、流动性池、合约单独放在「协议地址」，不混入外部大户榜。
- **大户在做什么**：把 DEX 买入、卖到池子、OTC 换手、普通转账、添加/撤出流动性、协议奖励分开。先看资金流，再看持仓。
- **场外 OTC 大单**：链上直读 AiLGNS/DAI OTC 合约的实时买单/卖单、价差、成交价、24h 成交与达门槛的大单成交。参考站点：[otc.ailgns.io](https://otc.ailgns.io)。
- **全网 P 等级人数**：展示全链已评估地址的 P0～P7 人数分布，并同步展示外部大户榜每个地址的官方 P 等级。

## 大户口径（已确认）

| 层级 | 标准 |
|---|---|
| 核心大户 | 当前 AiLGNS 余额 ≥ **20,000 AiLGNS** |
| 观察大户 | 余额 ≥ **100 AiLGNS**（且未达核心线） |
| Top 名单兜底 | 剔除协议/合约/池子后，外部钱包余额 **Top 50** |
| 单笔触发大单 | 单笔 AiLGNS 余额变动 ≥ **100 AiLGNS** |
| 全市场活跃成交样本 | 参与 DEX/OTC/流动性动作，单笔 ≥ **5 AiLGNS**；用于让流向列表不至于因“100 Ai 级大单稀少”而空屏 |

补充口径：

- **这是外部钱包榜**。官方协议地址、已识别合约、RocketSwap 流动性池，以及已确认的协议管理员关联地址会放到「协议地址」。
- `0xE98f…Cc00` 是 EOA，链上 `isFeeExempt=true`；官方 DApp 配置同时把它标为 `TOKEN_OPERATOR_ACCOUNT`（Token Operator 运营账户）。页面标签为「Token Operator · 免手续费」。是否把它继续放在「外部 Top50」尚待产品确认（若移出需补第 51 个外部钱包，并会大幅改变 DEX 直买统计）；当前仍保留跟踪，但其高频买卖不代表普通散户单边看涨。
- 单笔 ≥100 Ai 是“触发线”；当前 24h 窗口内该线常为 0 笔。页面同时保留 ≥5 Ai 的全市场活跃成交样本，并在流向中明确标「全市场」。两条线不混用。

## 流向分类口径

数据来自 AiLGNS ERC-20 `Transfer` 日志 + 候选交易回执解码，不是简单看“转出就等于卖”。

| 分类 | 链上判定 |
|---|---|
| DEX 直接买入 / 卖到 DEX 池 | 同一 tx 回执含已知 AiLGNS 池的 `Swap`，且交易入口不是 Turbine；按该地址在整笔 tx 中的 AiLGNS **净余额变化**判断方向。卖方的卖出税转账也包含在净减少里。普通钱包的直接买入受 `buyFeeBps` 门禁限制；当前跟踪大户里只有 Token Operator（链上 `FEE_EXEMPT`）地址有 DEX 直接买入记录 |
| 涡轮代买（`turbine_buy`） | 普通钱包调用 Turbine 的 `activate(uint256,uint256,uint256)`（selector `0xd96c5110`，tx.to 为 Turbine 合约）。钱包支付 DAI，由带有免手续费权限的 Turbine 合约在底池执行 Swap，再把 AiLGNS 发给钱包。它计入大户总流入和净流向，但**单独列示，不计入 DEX 直接买入** |
| 涡轮 24h 解锁（`turbine_unlock`） | 对手方为 Turbine 且回执含 `TurbineUnlocked(address,uint256,uint256)`：此前买入后被锁定的 AiLGNS 到期释放。全动作净流向仍包含这笔余额流入，但会单列并从「剔除解锁后的净流向」中扣除；它不是奖励，也不是新增买盘 |
| OTC 买入 / OTC 卖出 | 同一 tx 回执含 OTC 合约 `OrderFilled`；按地址 AiLGNS 净流方向判断 |
| OTC 挂单托管 / 撤单退回 | `ailgns.dev` 的 `AilgnsOtcEscrow` 合约 `Created` 后 maker 把 AiLGNS 存进卖单托管（`otc_lock`，不是已成交卖出）；`Closed` 后 AiLGNS 原路退回（`otc_unlock`，不是买入）。真实 `Filled` 按 AiLGNS 净流方向归 `otc_sell` / `otc_buy` |
| 添加 / 撤出流动性 | 同一 tx 含池子 `Mint` / `Burn`，且该地址有对应 Ai 净流出 / 流入 |
| 领取 Gauge 奖励 | AiLGNS 从 GaugeManager 转给该地址，且不命中 Swap/OTC/LP 规则 |
| 协议转入 / 转出 | 对手方为已标记协议 / 合约地址 |
| 收到转账 / 转出 | 其他钱包之间转移；**普通转仓不等于卖出**，不作为市场抛压 |

说明：

- `24h 净流向 = AiLGNS 转入 − 转出`，是链上余额搬运净额，不是交易盈亏，不等于已实现利润。该净额包含涡轮 24h 到期解锁回流；页面同时给出「剔除解锁后的净流向」。
- DEX/OTC “买入/卖出”数量以地址的 AiLGNS 净余额变动计；卖出可能包含 3% 卖出税等费用，因此可能与仅“进池净额”略不同。
- 一次交易可能同时有 maker、taker、多个 fee 接收方；当前只生成对跟踪地址/全市场主要行为方的流向事件。
- 历史回看窗口默认为 **最近 24 小时**的转账日志（按最新约 86,400 个区块）；不是从创世重放。

## 全市场流向与 OTC 大单

### 流向总览

- 默认页签「01 资金流向」：KPI、24h 大户净流向、DEX/OTC 买卖力量、按池区分的资金流向流水、最活跃大户、场外快照。
- 流水可按「全部 / 只看跟踪大户 / 全市场活跃」与动作筛选：买入、卖出、卖到池子、OTC、OTC托管/退回、涡轮代买、涡轮24h解锁、转账、流动性、协议/奖励、≥100 Ai 大单。
- 点击任意地址打开资金详情抽屉：当前持仓、24h 净流向、DEX/OTC 买卖、地址完整动作时间线、官方 P 等级信息。

### OTC 大单

链上直读已通过 Blockscout 验证的 `AiLGNS_DAI_OTC`：`0x36E54093f671e906bad7Eff534A1A1283cC05a10`。

- **实时挂单**：`getLiveOrders(isBuy,offset,limit)`；字段含 id、maker、side、price1e18、remaining、escrowed、createdAt、expiry。**已验证源码：`Order.remaining` 对买单是 DAI、对卖单才是 AiLGNS**；页面把买单的 DAI 余额 ÷ 挂单价换算成拟买 AiLGNS，名义值直接取 DAI 余额，避免重复乘价。表中数量是仍有剩余的挂单量，可能已部分成交。
- **当前可成交性**：每轮调用合约的 `checkSolvency(uint256[])`。买单与已托管卖单恒为可成交；仅授权卖单会逐笔核对 maker 的 AiLGNS 余额与授权。页面同时展示名义卖深和当前可成交卖深；余额/授权不足的授权单标「授权不足」且可成交量只按 `fillable` 计入。最新实测 0 笔授权不足。
- **大额挂单**：订单名义值按真实名义额判断，默认 **≥1,000 DAI**（修正单位后实际在挂单最大约 2.5k DAI；原先误报的 10k+ 大买墙并不存在），页面可切「只看大单」。
- **成交**：Blockscout `OrderFilled` 日志解码，join `getOrder(id)` 得 maker/isBuy，近 24h 全量记录在 `data/otc.json`。
- **成交大单线**：因近 24h 最大 OTC 成交约 5,000 DAI，默认用 **≥1,000 DAI** 才看得到大单成交；页面可切 ≥$500 / ≥$1,000 / ≥$2,000 / ≥$10,000。成交额/费/价格是毛额口径（卖家另付 0.30% 费）。
- **价格**：DEX 现货、社区允许挂单区间、最优买价/卖价、价差、加权均价、成交价、相对现货偏离。
- **费用**：OTC 合约 `FEE_BPS=30`（0.30%，由 AiLGNS 卖方支付）；另显示 AiLGNS 代币自身 sell fee 参数（3%）供参考，不要混淆。
- **方向**：成交表按吃单方 Taker 展示「吃单买入 / 吃单卖出」；Maker 是其对手盘。`isBuy=true` 是 Maker 想用 DAI 买 AiLGNS（买盘）；`isBuy=false` 是 Maker 想卖 AiLGNS（卖盘）。
- **覆盖范围**：本页订单簿、挂单/成交明细和报价来自 `otc.ailgns.io` 的 `AiLGNS_DAI_OTC`（`0x36E5…`）。资金流向还识别第二个 `ailgns.dev` AiLGNS OTC escrow（`0x4e730…bc15`）：`Filled` 是真实成交（手续费 1%，从吃单方收到的币里扣）；`Created` 且 Ai 净流出是卖单托管（`otc_lock`），`Closed` 且 Ai 净流入是撤单/过期退回（`otc_unlock`）。第二场所只并入流向与 OTC 买卖汇总，不混入本页订单簿。两个场所的 `otcVenue` 字段分别标注为 `ailgns.io` / `ailgns.dev`。

### 全网 P 等级与大户 P 等级

数据源：`https://awakehelix.io/api/v1/level`（全网总览）与 `/api/v1/level/{address}`（逐个地址）。

- 全链**已评估**地址人数；P0 是「已评估但未达到 P1」，不是未评估。
- 未评估地址保持「未评估」，不硬算成 P0，也不当请求失败。
- 每次采集用当前 50 个外部大户地址读取/补齐 P 等级，随主快照一起更新；P 等级缓存 TTL 5 分钟（`LEVELS_CACHE_MS` 可调）。
- 模块独立在 `src/levels.js`，由 git 分支 `feature/p-levels` 并行实现后合并（commit `a610a2f`）。
- P 等级是官方按 veAiLGNS 美元价值与伞下区业绩等条件评估的资格，不是按 AiLGNS 持仓量排名。大户榜同时显示「持币层级」和「P 等级」，两者不可互相替代。
- 页面展示的 P 门槛参数原样来自官方 API；P6/P7 是包含关系递进。具体资格以官方为准。
- **P4+ 高等级地址列表**（P 等级总览页）：官方没有全量名单接口，所以用第三方候选地址发现，再逐个调用官方 `/level/{address}` 与 `/community/{address}` 核验。当前官方 P4+ 共 6 个（P5×2、P4×4），命中 6/6，名单完整；展示官方 `team` 伞下总人数、直推、间推、官方 `teamActivePower`（团队生效算力，DAI，不含个人算力）作为伞下业绩，以及推荐树下 P1+ 成员分布。**不能用「1 DAI→2.5 算力」的兑换率去除 `teamActivePower`；官方 App 直接把该字段显示为 DAI。**
- **伞下 P 级成员是近似参考值，不是官方全量**：第三方候选只覆盖官方 P1+ 的 525/557（缺 32 个），所以表内 P级成员数字是经过官方等级校验的候选集统计；页面已明确标注。高等级名单本身是官方逐地址核验完整的。
- **地址查询**：输入任意地址，本地 API 模式调用 `/api/level-profile`（服务端代理官方 level + community，单地址缓存 60 秒）；GitHub Pages 静态模式由浏览器直连 `https://awakehelix.io/api/v1/level/{addr}` 与 `/community/{addr}`（官方已返回 `access-control-allow-origin: *`，已在静态产物实测通过）。展示伞下总人数、直推/间推、伞下业绩、锁仓价值、自身 Power、三档区业绩、官方原因和升级差额。P1–P5 按官方 thresholds 逐项计算 veUSD 与三区各自缺口；P6/P7 是包含关系，公开接口不给分区 P 级人数，页面明确说明无法精确计算这一项。
- **团队生效算力的来源**：`community.teamActivePower` 只汇总伞下成员由 **DAI 申购并已生效**的 Power（`PowerDaiReleased` / active 状态），不含个人，不含仍在排队的 `pendingPower`，**也不含销毁 LGNS 换取的 Power（`PowerBurnReleased`）**。不要把它与 `/api/v1/power/{address}.summary.activePower` 混为一谈：后者是成员个人的生效算力，可以包含 DAI 申购和 LGNS burn-for-power；团队字段只取其中 DAI 申购的已生效部分。官方前端还把团队算力拆为「直推线贡献」与「更深层」，但该接口只给聚合值。
- **三区业绩 ≠ 团队生效算力**：官方 `level.zones` 是最大的直推线中由 DAI 申购产生的业绩，再按日衰减后的「区业绩」值；它既不是未衰减的 `teamActivePower`，也不包含 LGNS 销毁换取的 Power。实测地址 `0xd8aa…a0c4`：团队生效算力 4,022 Power，对应伞下 DAI 本金约 1,608.8 DAI（×2.5）；其中一条直推线曾用 305.8、571、732 DAI 申购，Power 764.5、1,427.5、1,830，按 0.2795%/天衰减到当天的区业绩约 1,277.17，就是官方 `zones[0]`。该团队另有 79,000 Power 来自 LGNS 销毁（`PowerBurnReleased`），既不在 `teamActivePower` 的 4,022 内，也不在三区业绩内。
- **数据三态与真实时间**：官方 `evaluated=false` 显示「未评估」；接口失败且无缓存显示「暂缺」；接口失败但有旧值显示「P等级*」虚线徽标，并在总览同步区给出新抓取 / 缓存 / 旧值 / 暂缺数量。`pLevels.meta.overviewFetchedAt` 记录官方总览真正抓取时间，旧缓存回退会给出 warning 与错误原因；不再把请求失败算成官方未评估。大户地址级请求失败时会保留旧缓存（带 `stale` 与 `cachedAt`），而不是把已有 P 等级清成 null。

## 页面与预览

| 页面 | 内容 |
|---|---|
| 01 资金流向（默认） | 先看钱往哪走：KPI、买卖力量、大单流水、活跃大户、OTC 快照 |
| 02 大户榜 | 50 个外部钱包、层级筛选/搜索、余额/24h 净流向/DEX 买卖/动作数/**P 等级** |
| 03 OTC 大单 | 实时订单簿、价格位置、可调门槛的大单成交 |
| 04 协议地址 | 协议金库、国库、池子、合约持仓单列 |
| 05 P 等级总览 | 全网 P0–P7 人数、占比、官方门槛、钱包 P 等级分布、定时更新状态 |

更多截图：`docs/preview/whales.png`、`docs/preview/otc.png`、`docs/preview/levels.png`、`docs/preview/mobile-flow.png`。

### GitHub Pages 静态模式

- **公网展示**：[https://caoge990.github.io/ailgns-whale-radar/](https://caoge990.github.io/ailgns-whale-radar/)
- **仓库**：[https://github.com/caoge990/ailgns-whale-radar](https://github.com/caoge990/ailgns-whale-radar)
- `.github/workflows/pages.yml`：push 到 `main`、手动 `workflow_dispatch`、或 GitHub Actions 定时都会触发：采集最新数据 → `npm test` → 构建 `dist/` 静态站点 → 部署 Pages。
- Actions 定时表达式为 **每 15 分钟**（UTC cron）。GitHub 的 schedule 不保证准点，繁忙时可能延后；页面顶部始终显示真实的「快照于 X 分钟前」，P 等级总览页也会显示 GitHub Actions 定时方式，不假装是实时。
- Pages 是纯静态：`dist/runtime-config.js` 把前端切到 `static` 模式，读取 `data/snapshot.json` + `data/otc.json` + `data/p-level-network.json`；单地址查询由浏览器用官方 API 的 CORS 直连。顶部按钮变为「重新加载最新已发布快照」，不会也不能触发 GitHub Actions。
- 仓库里检入的 `data/*.json` 是当前/种子快照；每次 Actions 发布会把当次新采集的数据打进 Pages artifact，不回写、不污染 git 历史。
- 本地 `npm start` 仍然是 API 模式：可直接 `POST /api/refresh`，每 180 秒自动采集，功能比静态版多。
- **部署实测（2026-12-27）**：GitHub Actions [run 52063687354](https://github.com/caoge990/ailgns-whale-radar/actions/runs/52063687354) 的采集、冒烟测试、构建、上传、Pages 部署全部成功；公网 Edge 实测静态数据、P等级、50 行大户榜、抽屉与手机布局无脚本错误、无横向溢出。
- **科技亮色版部署（2026-12-27 16:24 UTC+8）**：GitHub Actions [run 52080729100](https://github.com/caoge990/ailgns-whale-radar/actions/runs/52080729100) 成功；公网版本已实测新主题、OTC/涡轮拆分、P4+ 名单、地址实时查询（官方CORS）与静态快照。CI 曾因每日摘要的最大存入完整地址解析过窄失败，已修为容错提取 title/href/全局地址并允许仅显示官方短地址。

公网科技亮色版实拍：[发布后总览](docs/preview/public-pages-live.png)。

## 运行

```powershell
cd E:\deepseekfiles\ailgns-whale-radar
npm install
npm run collect     # 立即采集一次：大户榜、24h 流向、OTC、P等级 → data/snapshot.json / data/otc.json / data/p-levels.json
npm run build:pages # 生成 dist/ 静态站点（GitHub Pages 用）
npm start           # http://127.0.0.1:8796/ ，并在后台每 180 秒自动采集
npm test            # 数据一致性 + 服务健康检查（在线检查不可达时只做离线校验）
```

Windows 也可直接双击 `start.cmd`。

环境变量：

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | `8796` | 本地监听端口 |
| `HOST` | `127.0.0.1` | 默认仅本机访问；局域网/公网暴露前自行加反向代理/认证 |
| `REFRESH_MS` | `180000` | 主快照自动刷新周期（毫秒）；`0` 关闭自动刷新 |
| `WINDOW_HOURS` | `24` | 流向回看窗口 |
| `OTC_WINDOW_HOURS` | `24` | OTC 成交回看窗口 |
| `LEVELS_CACHE_MS` | `300000` | P 等级独立缓存 TTL |
| `ANUBIS_RPC_URL` | `https://rpc.anubispace.org` | Anubis RPC |

首次或缓存失效时完整采集通常 **80–100 秒**：主要是扫描约 86,400 个区块的 AiLGNS 日志（约 30–40 万条 Transfer，只保留命中跟踪地址/大额/市场的候选后再取 ~600 笔回执）。之后使用 **滚动增量缓存**（`data/flow-cache.json`，本地运行文件、已 gitignore）：只扫描上次区块之后并额外回看 64 个区块，保留仍在 24h 窗口内的已解码事件，逐条回执失败会进入待重试队列，不因单笔 RPC 失败丢掉后续。Top50 跟踪集合变化、缓存版本升级、缓存缺失或窗口断档时自动退回全量重扫。实测第二次采集日志扫描由约 43 秒降到约 0.6 秒、整轮由约 86 秒降到约 12 秒；冷启动仍较慢。服务每 180 秒调度一次，有互斥锁避免手动刷新与定时刷新重叠；页面每 30 秒拉最新 JSON 快照。GitHub Actions 每次全新 runner 无本地缓存时会全量扫描。

## API

- `GET /api/snapshot`：大户、流向、P等级合并快照。
- `GET /api/otc`：OTC 订单簿、价格、24h 成交。
- `GET /api/power`：实时读取 ailgns.ai 的 DAI 算力申购额度（服务端缓存 20 秒），供抬头倒计时与进度条使用。
- `GET /api/level-leaders`：P4+ 高等级地址及伞下网络摘要（官方逐地址校验结果）。
- `GET /api/level-profile?address=0x…`：实时查询单个地址官方 P 等级、伞下人数、业绩与升级差额。
- `GET /api/health`：采集是否运行、上次成功/失败、下次刷新时间。
- `POST /api/refresh`：立即触发一次采集（异步；只读公开数据；不涉及钱包/交易）。

## 数据与文件

| 路径 | 用途 |
|---|---|
| `src/collector.js` | 持币榜、协议标签、Transfer 扫描、回执分类、大户聚合、快照写入 |
| `src/otc.js` | OTC 实时订单、价格/价差、Blockscout 成交回填、getOrder side 映射 |
| `src/levels.js` | 官方 P 等级 overview + 地址逐条采集 + TTL 缓存/重试 |
| `src/power.js` | ailgns.ai DAI 算力额度读取、单位归一化与定时规则字段 |
| `src/labels.js` / `src/config.js` | 阈值、协议地址标签、池/合约地址 |
| `src/server.js` | 静态页面 + API + 定时刷新调度 |
| `public/` | 零前端依赖的 HTML/CSS/JS 看板 |
| `public/runtime-config.js` | 本地 API 模式配置；构建 Pages 时覆盖为 static |
| `scripts/build-pages.cjs` | 复制 public + data → `dist/`，注入静态运行时配置 |
| `.github/workflows/pages.yml` | 每 15 分钟定时采集、测试、构建并部署 GitHub Pages |
| `data/snapshot.json` | 最近一次主快照（约 600–700KB） |
| `data/otc.json` | 最近 OTC 快照 |
| `data/p-levels.json` | P 等级缓存（独立 TTL） |
| `data/flow-cache.json` | 本地增量扫描缓存（运行时文件，不提交）；全量扫描自动重建 |
| `scripts/smoke-test.cjs` | 数据一致性/在线健康检查 |
| `scripts/test-levels.cjs` | P 等级模块测试（来自 `feature/p-levels`） |

## 已知边界（请勿把估算当事实）

- 地址不等于人。交易所、OTC maker、做市地址、多钱包主体不会自动合并；当前不做同体聚类。
- 标签只自动覆盖官方地址簿/池子/已验证合约和少数已确认角色；其他协议内部地址可能仍显示为外部钱包，需人工补充 `src/config.js` 或标签。
- Blockscout 持币榜有索引延迟；采集时用 RPC `balanceOf` 对 Top 50 外部地址做余额复核。榜外的突发新大户要靠大额事件或下一次持币榜刷新才会出现。
- `0xE98f…Cc00`（Token Operator，链上免手续费）目前贡献了跟踪大户的大部分 DEX 成交量；看“净流向”时务必结合页面侧栏提示，拆开看它的高频买卖与其余大户。它是否应从「外部 Top50」移到协议运营分组仍需单独确认，因为这会影响下一位外部钱包的纳入和全部流向汇总。
- 当前 AiLGNS/DAI 主池的普通地址“大池买入”受代币门控约束；Token Operator 等有免手续费权限的地址仍可买入。页面按实际回执的 Swap 方向归类，不预设“只许卖”。
- 这是链上资金流情报，不是价格预测，也不是投资建议。
