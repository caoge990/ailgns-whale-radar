# AiLGNS Whale Radar · 大户雷达

Anubis 链上 AiLGNS 大户持仓与资金流向监测站。只读公开链上数据，不连接钱包、不需要私钥、不执行交易。

**亮色版已上线 GitHub Pages：[caoge990.github.io/ailgns-whale-radar](https://caoge990.github.io/ailgns-whale-radar/)**

**本地实时控制台：`http://127.0.0.1:8796/`**（`npm start` 启动）。

> 当前 UI 为日光版：暖白纸面 + 松石绿重点色 + 珊瑚红风险色。所有卡片、表格、OTC 订单簿、P 等级图和手机布局均已重新设计。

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
- `0xE98f…Cc00` 是 AiLGNS 的 `FEE_EXEMPT` 地址，属于外部活跃地址，仍纳入跟踪，并明确标注「免手续费 / 活跃买方」。它成交很频繁，**不能把它的高频买卖直接等同于单边看涨**。
- 单笔 ≥100 Ai 是“触发线”；当前 24h 窗口内该线常为 0 笔。页面同时保留 ≥5 Ai 的全市场活跃成交样本，并在流向中明确标「全市场」。两条线不混用。

## 流向分类口径

数据来自 AiLGNS ERC-20 `Transfer` 日志 + 候选交易回执解码，不是简单看“转出就等于卖”。

| 分类 | 链上判定 |
|---|---|
| DEX 买入 / 卖到 DEX 池 | 同一 tx 回执含已知 AiLGNS 池的 `Swap`；按该地址在整笔 tx 中的 AiLGNS **净余额变化**判断方向。卖方的卖出税转账也包含在净减少里 |
| OTC 买入 / OTC 卖出 | 同一 tx 回执含 OTC 合约 `OrderFilled`；按地址 AiLGNS 净流方向判断 |
| 添加 / 撤出流动性 | 同一 tx 含池子 `Mint` / `Burn`，且该地址有对应 Ai 净流出 / 流入 |
| 领取 Gauge 奖励 | AiLGNS 从 GaugeManager 转给该地址，且不命中 Swap/OTC/LP 规则 |
| 协议转入 / 转出 | 对手方为已标记协议 / 合约地址 |
| 收到转账 / 转出 | 其他钱包之间转移；**普通转仓不等于卖出**，不作为市场抛压 |

说明：

- `24h 净流向 = AiLGNS 转入 − 转出`，是链上余额搬运净额，不是交易盈亏，不等于已实现利润。
- DEX/OTC “买入/卖出”数量以地址的 AiLGNS 净余额变动计；卖出可能包含 3% 卖出税等费用，因此可能与仅“进池净额”略不同。
- 一次交易可能同时有 maker、taker、多个 fee 接收方；当前只生成对跟踪地址/全市场主要行为方的流向事件。
- 历史回看窗口默认为 **最近 24 小时**的转账日志（按最新约 86,400 个区块）；不是从创世重放。

## 全市场流向与 OTC 大单

### 流向总览

- 默认页签「01 资金流向」：KPI、24h 大户净流向、DEX/OTC 买卖力量、按池区分的资金流向流水、最活跃大户、场外快照。
- 流水可按「全部 / 只看跟踪大户 / 全市场活跃」与动作筛选：买入、卖出、卖到池子、OTC、转账、流动性、协议/奖励、≥100 Ai 大单。
- 点击任意地址打开资金详情抽屉：当前持仓、24h 净流向、DEX/OTC 买卖、地址完整动作时间线、官方 P 等级信息。

### OTC 大单

链上直读已通过 Blockscout 验证的 `AiLGNS_DAI_OTC`：`0x36E54093f671e906bad7Eff534A1A1283cC05a10`。

- **实时挂单**：`getLiveOrders(isBuy,offset,limit)`；字段含 id、maker、side、price1e18、remaining(AiLGNS)、escrowed、createdAt、expiry。当前两边全量读取（买单+卖单通常几十笔）。
- **大额挂单**：订单名义值 = `AiLGNS 数量 × 挂单 DAI 单价`，默认 **≥10,000 DAI**，页面可切「只看大单」。
- **成交**：Blockscout `OrderFilled` 日志解码，join `getOrder(id)` 得 maker/isBuy，近 24h 全量记录在 `data/otc.json`。
- **成交大单线**：因近 24h 最大 OTC 成交约 5,000 DAI，默认用 **≥1,000 DAI** 才看得到大单成交；页面可切 ≥$500 / ≥$1,000 / ≥$2,000 / ≥$10,000。**挂单大单线(10k)和成交大单线(1k)是分开的**，避免默认空表。
- **价格**：DEX 现货、社区允许挂单区间、最优买价/卖价、价差、加权均价、成交价、相对现货偏离。
- **费用**：OTC 合约 `FEE_BPS=30`（0.30%，由 AiLGNS 卖方支付）；另显示 AiLGNS 代币自身 sell fee 参数（3%）供参考，不要混淆。
- **方向**：成交表按吃单方 Taker 展示「吃单买入 / 吃单卖出」；Maker 是其对手盘。`isBuy=true` 是 Maker 想用 DAI 买 AiLGNS（买盘）；`isBuy=false` 是 Maker 想卖 AiLGNS（卖盘）。

### 全网 P 等级与大户 P 等级

数据源：`https://awakehelix.io/api/v1/level`（全网总览）与 `/api/v1/level/{address}`（逐个地址）。

- 全链**已评估**地址人数；P0 是「已评估但未达到 P1」，不是未评估。
- 未评估地址保持「未评估」，不硬算成 P0，也不当请求失败。
- 每次采集用当前 50 个外部大户地址读取/补齐 P 等级，随主快照一起更新；P 等级缓存 TTL 5 分钟（`LEVELS_CACHE_MS` 可调）。
- 模块独立在 `src/levels.js`，由 git 分支 `feature/p-levels` 并行实现后合并（commit `a610a2f`）。
- P 等级是官方按 veAiLGNS 美元价值与伞下区业绩等条件评估的资格，不是按 AiLGNS 持仓量排名。大户榜同时显示「持币层级」和「P 等级」，两者不可互相替代。
- 页面展示的 P 门槛参数原样来自官方 API；P6/P7 是包含关系递进。具体资格以官方为准。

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
- Pages 是纯静态：`dist/runtime-config.js` 把前端切到 `static` 模式，读取 `data/snapshot.json` + `data/otc.json`；顶部按钮变为「重新加载最新已发布快照」，不会也不能触发 GitHub Actions。
- 仓库里检入的 `data/*.json` 是当前/种子快照；每次 Actions 发布会把当次新采集的数据打进 Pages artifact，不回写、不污染 git 历史。
- 本地 `npm start` 仍然是 API 模式：可直接 `POST /api/refresh`，每 180 秒自动采集，功能比静态版多。
- **部署实测（2026-12-27）**：GitHub Actions [run 52063687354](https://github.com/caoge990/ailgns-whale-radar/actions/runs/52063687354) 的采集、冒烟测试、构建、上传、Pages 部署全部成功；公网 Edge 实测静态数据、P等级、50 行大户榜、抽屉与手机布局无脚本错误、无横向溢出。

公网亮色版实拍：[总览](docs/preview/online-flow.png)、[P 等级](docs/preview/online-levels.png)、[手机](docs/preview/online-mobile-flow.png)。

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

一次完整采集通常 **80–100 秒**：主要是扫描约 86,400 个区块的 AiLGNS 日志（约 30–40 万条 Transfer，只保留命中跟踪地址/大额/市场的候选后再取 ~600 笔回执）。服务每 180 秒调度一次，有互斥锁避免手动刷新与定时刷新重叠；页面每 30 秒拉最新 JSON 快照。

## API

- `GET /api/snapshot`：大户、流向、P等级合并快照。
- `GET /api/otc`：OTC 订单簿、价格、24h 成交。
- `GET /api/health`：采集是否运行、上次成功/失败、下次刷新时间。
- `POST /api/refresh`：立即触发一次采集（异步；只读公开数据；不涉及钱包/交易）。

## 数据与文件

| 路径 | 用途 |
|---|---|
| `src/collector.js` | 持币榜、协议标签、Transfer 扫描、回执分类、大户聚合、快照写入 |
| `src/otc.js` | OTC 实时订单、价格/价差、Blockscout 成交回填、getOrder side 映射 |
| `src/levels.js` | 官方 P 等级 overview + 地址逐条采集 + TTL 缓存/重试 |
| `src/labels.js` / `src/config.js` | 阈值、协议地址标签、池/合约地址 |
| `src/server.js` | 静态页面 + API + 定时刷新调度 |
| `public/` | 零前端依赖的 HTML/CSS/JS 看板 |
| `public/runtime-config.js` | 本地 API 模式配置；构建 Pages 时覆盖为 static |
| `scripts/build-pages.cjs` | 复制 public + data → `dist/`，注入静态运行时配置 |
| `.github/workflows/pages.yml` | 每 15 分钟定时采集、测试、构建并部署 GitHub Pages |
| `data/snapshot.json` | 最近一次主快照（约 600–700KB） |
| `data/otc.json` | 最近 OTC 快照 |
| `data/p-levels.json` | P 等级缓存（独立 TTL） |
| `scripts/smoke-test.cjs` | 数据一致性/在线健康检查 |
| `scripts/test-levels.cjs` | P 等级模块测试（来自 `feature/p-levels`） |

## 已知边界（请勿把估算当事实）

- 地址不等于人。交易所、OTC maker、做市地址、多钱包主体不会自动合并；当前不做同体聚类。
- 标签只自动覆盖官方地址簿/池子/已验证合约和少数已确认角色；其他协议内部地址可能仍显示为外部钱包，需人工补充 `src/config.js` 或标签。
- Blockscout 持币榜有索引延迟；采集时用 RPC `balanceOf` 对 Top 50 外部地址做余额复核。榜外的突发新大户要靠大额事件或下一次持币榜刷新才会出现。
- `FEE_EXEMPT` 地址目前贡献了跟踪大户的大部分 DEX 成交量；看“净流向”时务必结合页面侧栏提示，拆开看它的高频买卖与其余大户。
- 当前 AiLGNS/DAI 主池的普通地址“大池买入”受代币门控约束；有 `FEE_EXEMPT` 等地址仍可买入。页面按实际回执的 Swap 方向归类，不预设“只许卖”。
- 这是链上资金流情报，不是价格预测，也不是投资建议。
