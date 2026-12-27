/* AiLGNS Whale Radar — dependency-free frontend */
(function () {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const EXPLORER = "https://browser.anubispace.org";
  const TZ_OFFSET = 8 * 3600 * 1000;
  const RUNTIME = window.__RADAR_CONFIG__ || { mode: "api" };
  const STATIC_MODE = RUNTIME.mode === "static";
  const DATA_FILES = {
    snapshot: STATIC_MODE ? "./data/snapshot.json" : "/api/snapshot",
    otc: STATIC_MODE ? "./data/otc.json" : "/api/otc",
  };
  const state = {
    snapshot: null,
    otc: null,
    tab: "flow",
    scope: "all",
    flowCat: "all",
    flowQuery: "",
    flowLimit: 40,
    whaleTier: "all",
    whaleQuery: "",
    orderSide: "all",
    orderBigOnly: false,
    otcFillThreshold: 1000,
    drawerAddress: null,
    refreshing: false,
    health: null,
  };

  const safe = (v) =>
    String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const lower = (v) => String(v || "").toLowerCase();
  const short = (v) => (v ? `${v.slice(0, 6)}…${v.slice(-4)}` : "—");
  const nf = (n, digits = 2) => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: digits });

  function fmtAi(n, digits = 3) {
    n = Number(n || 0);
    const a = Math.abs(n);
    if (a >= 100000) return nf(n, 1);
    if (a >= 100) return nf(n, 2);
    if (a >= 1) return nf(n, Math.max(digits, 2));
    if (a === 0) return "0";
    return n.toLocaleString("en-US", { maximumFractionDigits: 7 });
  }

  function fmtSignedAi(n, digits = 2) {
    n = Number(n || 0);
    if (Math.abs(n) < 0.000001) return "0";
    return `${n > 0 ? "+" : n < 0 ? "−" : ""}${fmtAi(Math.abs(n), digits)}`;
  }

  function fmtDai(n, compact = false) {
    n = Number(n || 0);
    const a = Math.abs(n);
    const sign = n < 0 ? "−" : "";
    if (compact && a >= 1e8) return `${sign}${(a / 1e8).toFixed(2)} 亿 DAI`;
    if (compact && a >= 1e4) return `${sign}${(a / 1e4).toFixed(2)} 万 DAI`;
    return `${sign}${nf(a, a < 1 ? 4 : 2)} DAI`;
  }

  function fmtSignedDai(n, compact = true) {
    n = Number(n || 0);
    if (Math.abs(n) < 1e-7) return "0 DAI";
    const s = fmtDai(Math.abs(n), compact);
    return `${n > 0 ? "+" : "−"}${s}`;
  }

  function fmtPrice(n) {
    return Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtPct(n, digits = 2) {
    if (n === null || n === undefined || !Number.isFinite(Number(n))) return "—";
    const v = Number(n);
    return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(digits)}%`;
  }

  function beijing(iso) {
    if (!iso) return { date: "—", time: "—", full: "—", year: "" };
    const d = new Date(new Date(iso).getTime() + TZ_OFFSET);
    const p = (x) => String(x).padStart(2, "0");
    return {
      year: d.getUTCFullYear(),
      month: p(d.getUTCMonth() + 1),
      day: p(d.getUTCDate()),
      hour: p(d.getUTCHours()),
      minute: p(d.getUTCMinutes()),
      second: p(d.getUTCSeconds()),
      date: `${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`,
      time: `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`,
      timeShort: `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`,
      full: `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`,
    };
  }

  function timeAgo(iso) {
    if (!iso) return "—";
    const sec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (sec < 10) return "刚刚";
    if (sec < 60) return `${sec} 秒前`;
    if (sec < 3600) return `${Math.floor(sec / 60)} 分钟前`;
    if (sec < 86400) return `${Math.floor(sec / 3600)} 小时前`;
    return `${Math.floor(sec / 86400)} 天前`;
  }

  function toast(text) {
    const el = $("#toast");
    el.textContent = text;
    el.classList.add("is-show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove("is-show"), 2600);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast("地址已复制");
    } catch {
      const t = document.createElement("textarea");
      t.value = text;
      t.style.position = "fixed";
      t.style.opacity = "0";
      document.body.appendChild(t);
      t.select();
      try { document.execCommand("copy"); toast("地址已复制"); } catch { toast("复制失败，请手动选择"); }
      t.remove();
    }
  }

  const TIER_LABEL = { core: "核心大户", watch: "观察大户", fallback: "Top 名单", market: "全市场活跃", tracked: "跟踪中" };
  const TONE = {
    dex_buy: "buy", dex_sell: "sell", otc_buy: "otc", otc_sell: "otc",
    add_liquidity: "lp", remove_liquidity: "lp", transfer_in: "transfer", transfer_out: "transfer",
    gauge_reward: "protocol", protocol_in: "protocol", protocol_out: "protocol",
  };
  const FLOW_FILTERS = [
    { id: "all", label: "全部", cats: null },
    { id: "buy", label: "买入", cats: ["dex_buy", "otc_buy"] },
    { id: "sell", label: "卖出", cats: ["dex_sell", "otc_sell"] },
    { id: "sell_pool", label: "卖到池子", cats: ["dex_sell"] },
    { id: "otc", label: "OTC", cats: ["otc_buy", "otc_sell"] },
    { id: "transfer", label: "转账", cats: ["transfer_in", "transfer_out"] },
    { id: "lp", label: "流动性", cats: ["add_liquidity", "remove_liquidity"] },
    { id: "protocol", label: "协议/奖励", cats: ["gauge_reward", "protocol_in", "protocol_out"] },
    { id: "large", label: "≥100 Ai 大单", large: true },
  ];

  function flowCatMatched(e, filter) {
    if (filter.large) return e.isLarge;
    if (!filter.cats) return true;
    return filter.cats.includes(e.category);
  }

  function matchesQuery(e, q) {
    if (!q) return true;
    const needle = q.toLowerCase().trim();
    return [e.actor, e.actorLabel, e.txHash, e.counterparty, e.counterpartyLabel, e.categoryLabel, e.category, e.actorShort, e.actorTier]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(needle));
  }

  function eventScope(e) {
    if (state.scope === "all") return true;
    if (state.scope === "tracked") return e.tracked;
    return !e.tracked;
  }

  const $id = (x) => document.getElementById(x);
  function setText(id, text) { const el = $id(id); if (el) el.textContent = text; }
  function setHtml(id, html) { const el = $id(id); if (el) el.innerHTML = html; }

  function pBadge(w) {
    if (!w) return "";
    const info = w.pLevelInfo || w.pLevel;
    if (info && typeof info === "object") {
      if (!info.evaluated) return `<span class="p-pill p-none" title="官方 P 等级尚未评估该地址">未评估</span>`;
      const lv = Number(info.level);
      return `<span class="p-pill p-${lv}" title="官方 P等级 P${lv}">P${lv}</span>`;
    }
    if (Number.isInteger(w.pLevel)) return `<span class="p-pill p-${w.pLevel}" title="官方 P等级 P${w.pLevel}">P${w.pLevel}</span>`;
    return `<span class="p-pill p-none" title="官方 P 等级尚未评估该地址">未评估</span>`;
  }

  function pLevelInfoOf(w) {
    const info = w.pLevelInfo || w.pLevel;
    return info && typeof info === "object" ? info : null;
  }

  async function loadData(showError = false) {
    try {
      const cacheBust = STATIC_MODE ? `?v=${Date.now()}` : "";
      const [snapRes, otcRes] = await Promise.all([
        fetch(DATA_FILES.snapshot + cacheBust, { cache: "no-store" }),
        fetch(DATA_FILES.otc + cacheBust, { cache: "no-store" }),
      ]);
      if (!snapRes.ok || !otcRes.ok) throw new Error(STATIC_MODE ? "已发布的数据快照暂不可用" : "数据接口暂不可用");
      const [snap, otc] = await Promise.all([snapRes.json(), otcRes.json()]);
      state.snapshot = snap;
      state.otc = otc;
      renderAll();
      const b = beijing(snap.meta.blockTimestamp);
      setText("liveText", `更新于 ${timeAgo(snap.meta.generatedAt)}`);
      if (showError) toast(STATIC_MODE ? "已重新加载最新已发布快照" : "数据已是最新");
    } catch (e) {
      setText("liveText", "数据暂不可用");
      if (showError) toast("加载失败：" + e.message);
      console.error(e);
    }
  }

  function renderAll() {
    if (!state.snapshot || !state.otc) return;
    renderHeader();
    renderFlow();
    renderWhales();
    renderOtc();
    renderProtocol();
    renderLevels();
    if (state.drawerAddress) renderDrawer();
  }

  function renderHeader() {
    const s = state.snapshot, o = state.otc;
    setText("aiPrice", fmtPrice(s.token.priceDai));
    setText("poolAi", `${fmtAi(s.market.reserveAi, 0)} Ai`);
    setText("poolDai", fmtDai(s.market.reserveDai, true));
    setText("totalSupply", `${fmtAi(s.token.totalSupply / 1e6, 2)}M`);
    setText("heroBlock", `区块 #${nf(s.meta.blockNumber, 0)}`);
    if (s.pLevels?.currentDay) setText("heroDay", `${s.pLevels.currentDay}`);
    else setText("heroDay", "—");
    setText("notableLine", nf(s.thresholds.notableTradeAi, 0));
    setText("otcSpot", `${fmtPrice(o.market.spotDai)} DAI`);
    setText("eventBadge", `${s.events.length} 条解码记录`);
  }

  // -------------------- FLOW TAB --------------------
  function kpiCard({ label, value, unit = "", sub = "", accent = "var(--mint)", glyph = "·", valueClass = "" }) {
    return `<div class="kpi" style="--accent:${accent}">
      <div class="kpi-top"><span class="kpi-label">${label}</span><span class="kpi-glyph">${glyph}</span></div>
      <div class="kpi-value ${valueClass}">${value}${unit ? `<small>${unit}</small>` : ""}</div>
      <div class="kpi-sub">${sub}</div>
    </div>`;
  }

  function renderFlow() {
    const s = state.snapshot, o = state.otc, m = s.metrics, price = s.token.priceDai;
    const tracked = s.events.filter((e) => e.tracked);
    const dexBuyCount = tracked.filter((e) => e.category === "dex_buy").length;
    const dexSellCount = tracked.filter((e) => e.category === "dex_sell").length;
    // KPIs
    const kpis = [
      kpiCard({ label: "跟踪外部大户", value: nf(m.trackedCount, 0), unit: "个", accent: "var(--cyan)", glyph: "◎", sub: `核心 <b>${m.coreCount}</b> · 观察 <b>${m.watchCount}</b> · 名单 <b>${m.fallbackCount}</b>` }),
      kpiCard({ label: "外部大户总持仓", value: fmtAi(m.trackedHoldingsAi, 2), unit: "AiLGNS", accent: "var(--lime)", glyph: "Σ", sub: `≈ <b>${fmtDai(m.trackedHoldingsUsd, true)}</b> · 占总供应 <b>${m.trackedSharePct.toFixed(3)}%</b>` }),
      kpiCard({ label: "24h 大户净流向", value: fmtSignedAi(m.netFlowAi, 2), unit: "AiLGNS", accent: m.netFlowAi >= 0 ? "var(--mint)" : "var(--rose)", glyph: "⇅", valueClass: m.netFlowAi >= 0 ? "pos" : "neg", sub: `≈ ${fmtSignedDai(m.netFlowUsd, true)} · 含转入 / 转出` }),
      kpiCard({ label: "24h DEX 买入", value: fmtAi(m.dexBuyAi, 2), unit: "AiLGNS", accent: "var(--mint)", glyph: "↗", sub: `${dexBuyCount} 笔 · ≈ ${fmtDai(m.dexBuyAi * price, true)}` }),
      kpiCard({ label: "24h DEX 卖出", value: fmtAi(m.dexSellAi, 2), unit: "AiLGNS", accent: "var(--rose)", glyph: "↘", sub: `${dexSellCount} 笔 · ≈ ${fmtDai(m.dexSellAi * price, true)}` }),
      kpiCard({ label: "OTC 大额挂单", value: nf(o.stats.bigOpenOrders, 0), unit: "笔", accent: "var(--violet)", glyph: "◇", sub: `挂单 ≥ <b>${fmtDai(o.thresholds.otcBigOrderDai, true)}</b> · 买盘墙上 <b>${fmtDai(o.stats.buyNotionalDai, true)}</b>` }),
    ];
    setHtml("kpiGrid", kpis.join(""));

    // Flow signal
    const buy = m.dexBuyAi, sell = m.dexSellAi, otcBuy = m.otcBuyAi || 0, otcSell = m.otcSellAi || 0;
    const maxBar = Math.max(buy, sell, otcBuy, otcSell, 0.0001);
    const bar = (label, value, cls) => `<div class="bar-row"><div class="bar-top"><span>${label}</span><b>${fmtAi(value, 2)} <span class="faint">Ai</span></b></div><div class="bar-track"><div class="bar-fill ${cls}" style="width:${value > 0 ? Math.max(2.5, (value / maxBar) * 100) : 0}%"></div></div></div>`;
    const e98 = s.whales.find((w) => String(w.label).includes("FEE_EXEMPT") || w.badge);
    let insight = "";
    if (e98) {
      const others = m.netFlowAi - e98.netFlowAi;
      insight = `<div class="insight">净流向主要集中在 <b>FEE_EXEMPT 免手续费地址</b>：它一项 <em>${fmtSignedAi(e98.netFlowAi, 2)} Ai</em>；其余跟踪大户合计 <em>${fmtSignedAi(others, 2)} Ai</em>。该地址高频双边成交，不等于单边看涨。</div>`;
    }
    const dexNet = buy - sell;
    setHtml("flowSignal", `
      <div class="signal-head">
        <div><small>跟踪大户 · 全动作净流向</small><b class="${m.netFlowAi >= 0 ? "pos" : "neg"}">${fmtSignedAi(m.netFlowAi, 2)} <span>AiLGNS</span></b><div class="signal-net">≈ ${fmtSignedDai(m.netFlowUsd, true)} · 24h</div></div>
        <span class="mini-tag">24H</span>
      </div>
      <div class="bars">
        ${bar("DEX 买入", buy, "buy")}${bar("DEX 卖出", sell, "sell")}${bar("OTC 买入", otcBuy, "otc")}${bar("OTC 卖出", otcSell, "otc")}
      </div>
      <div class="signal-note">DEX 净额 ${fmtSignedAi(dexNet, 2)} AiLGNS。这里只对比市场类买卖；普通转账、LP 和协议领取不纳入买卖力量。</div>
      ${insight}
    `);

    // Active whales
    const active = s.whales.slice().sort((a, b) => b.activityCount - a.activityCount || Math.abs(b.netFlowAi) - Math.abs(a.netFlowAi)).filter((w) => w.activityCount > 0).slice(0, 5);
    setHtml("activeWhales", active.length ? active.map((w) => `
      <button class="mini-whale" type="button" data-address="${safe(w.addressLower)}">
        <span class="mini-avatar">${String(w.rank).padStart(2, "0")}</span>
        <span class="mini-name"><b>${safe(w.label === "外部钱包" ? short(w.address) : w.label)} ${pBadge(w)}</b><small>${short(w.address)} · ${w.activityCount} 次动作</small></span>
        <span class="mini-net"><span class="${w.netFlowAi >= 0 ? "pos" : "neg"}">${fmtSignedAi(w.netFlowAi, 1)}</span><small>24h 净额 Ai</small></span>
      </button>`).join("") : `<div class="drawer-empty">这一窗口暂时没有跟踪大户的新动作。</div>`);

    // OTC mini
    const big = o.orders.filter((x) => x.isBig).slice(0, 2);
    setHtml("otcMini", `
      <div class="mini-quote-grid">
        <div class="mini-quote bid"><small>最优买价 Bid</small><b>${fmtPrice(o.market.bestBid)}</b></div>
        <div class="mini-quote"><small>现货 Spot</small><b>${fmtPrice(o.market.spotDai)}</b></div>
        <div class="mini-quote ask"><small>最优卖价 Ask</small><b>${fmtPrice(o.market.bestAsk)}</b></div>
      </div>
      ${big.map((x) => `<div class="mini-otc-order"><span class="badge ${x.side === "buy" ? "buy" : "sell"}">${x.side === "buy" ? "求购" : "出售"}</span><div><b>${fmtAi(x.amountAi, 2)} Ai @ ${fmtPrice(x.priceDai)}</b><small>${fmtDai(x.notionalDai, true)} · ${short(x.maker)}</small></div></div>`).join("")}
      <div class="mini-otc-foot"><span>${o.stats.liveOrders} 笔在挂 · ${o.stats.bigOpenOrders} 笔大单</span><button class="text-btn small" data-goto="otc" type="button">查看 OTC 大单 →</button></div>
    `);

    // Flow controls
    setText("scopeAllCount", s.events.length);
    setText("scopeTrackedCount", tracked.length);
    setText("scopeMarketCount", s.events.length - tracked.length);
    $$(".scope-btn").forEach((b) => b.classList.toggle("is-active", b.dataset.scope === state.scope));
    const base = s.events.filter((e) => eventScope(e) && matchesQuery(e, state.flowQuery));
    setHtml("flowChips", FLOW_FILTERS.map((f) => {
      const n = base.filter((e) => flowCatMatched(e, f)).length;
      return `<button class="filter-chip ${state.flowCat === f.id ? "is-active" : ""}" data-flow-cat="${f.id}" type="button">${f.label}<span>${n}</span></button>`;
    }).join(""));
    const selected = FLOW_FILTERS.find((f) => f.id === state.flowCat) || FLOW_FILTERS[0];
    const arr = base.filter((e) => flowCatMatched(e, selected));
    const slice = arr.slice(0, state.flowLimit);
    setHtml("flowBody", slice.map(eventRow).join(""));
    const empty = $("#flowEmpty");
    empty.classList.toggle("hidden", arr.length > 0);
    if (arr.length === 0) {
      empty.innerHTML = selected.large
        ? `<div class="empty-icon">∅</div><b>当前窗口没有单笔 ≥ ${s.thresholds.eventAi} AiLGNS 的动作</b><span>这是“单笔触发大单”线；下方门槛可改用全市场活跃成交或 OTC 大单。</span>`
        : `<div class="empty-icon">∅</div><b>当前筛选下没有记录</b><span>试一下更长的窗口、清除搜索，或换一个动作筛选。</span>`;
    }
    setText("flowFootNote", `显示 ${slice.length} / ${arr.length} 条 · 全窗口共解码 ${s.events.length} 条（跟踪大户 ${tracked.length}）· ${s.meta.windowHours}h`);
    $("#flowMoreBtn").style.visibility = slice.length < arr.length ? "visible" : "hidden";
  }

  function eventRow(e) {
    const t = beijing(e.timestamp);
    const labeled = e.tracked && e.actorLabel && e.actorLabel !== "外部钱包";
    const name = e.tracked ? (labeled ? e.actorLabel : short(e.actor)) : "全市场活跃地址";
    const sub = e.tracked ? (labeled ? short(e.actor) : `${short(e.actor)} · ${TIER_LABEL[e.actorTier] || e.actorTier || ""}`) : short(e.actor);
    const signed = `${e.direction === "in" ? "+" : "−"}${fmtAi(e.amountAi, 3)}`;
    const tone = TONE[e.category] || "transfer";
    const amountClass = ["dex_buy", "otc_buy", "transfer_in", "remove_liquidity", "protocol_in", "gauge_reward"].includes(e.category) ? "pos" : ["dex_sell", "otc_sell", "transfer_out", "add_liquidity", "protocol_out"].includes(e.category) ? "neg" : "";
    const largeBadge = e.isLarge ? ` <span class="badge big">大单 ≥${e.amountAi >= 100 ? 100 : ""}</span>` : "";
    const marketTag = !e.tracked ? ` <span class="badge market">全市场</span>` : "";
    return `<tr class="${e.isLarge ? "is-large-row" : ""}">
      <td><div class="time-cell"><b>${t.time}</b><small>${t.date}</small></div></td>
      <td><div class="actor"><button class="actor-link" type="button" data-address="${safe(e.actor)}">${safe(name)}</button><span class="actor-sub">${safe(sub)}${marketTag}</span></div></td>
      <td><span class="badge ${tone}">${safe(e.categoryLabel)}</span>${largeBadge}</td>
      <td class="right value-cell"><b class="${amountClass}">${signed}</b><small>AiLGNS</small></td>
      <td class="right value-cell"><b>≈ ${fmtDai(e.amountUsd)}</b></td>
      <td><div class="cp"><b title="${safe(e.counterparty || "")}">${safe(e.counterpartyLabel || e.counterparty || "—")}</b><small>${e.counterparty ? safe(short(e.counterparty)) : ""}</small></div></td>
      <td class="right"><a class="tx-link" href="${EXPLORER}/tx/${safe(e.txHash)}" target="_blank" rel="noreferrer" title="${safe(e.txHash)}">${safe(short(e.txHash))} ↗</a></td>
    </tr>`;
  }

  // -------------------- WHALES TAB --------------------
  function matchesWhale(w, q) {
    if (!q) return true;
    const needle = q.toLowerCase().trim();
    return [w.address, w.addressLower, w.label, w.badge, w.tier].filter(Boolean).some((v) => String(v).toLowerCase().includes(needle));
  }

  function renderWhales() {
    const s = state.snapshot;
    const ws = s.whales;
    const core = ws.filter((w) => w.tier === "core");
    const watch = ws.filter((w) => w.tier === "watch");
    const sum = (arr, k) => arr.reduce((x, w) => x + Number(w[k] || 0), 0);
    setHtml("whaleStats", `
      <div class="stat-mini"><small>核心大户</small><b class="pos">${core.length} <small style="font-size:11px;color:var(--faint)">个</small></b><span>合计 ${fmtAi(sum(core, "balanceAi"), 0)} AiLGNS</span></div>
      <div class="stat-mini"><small>观察大户</small><b style="color:var(--cyan)">${watch.length} <small style="font-size:11px;color:var(--faint)">个</small></b><span>合计 ${fmtAi(sum(watch, "balanceAi"), 2)} AiLGNS</span></div>
      <div class="stat-mini"><small>Top 名单兜底</small><b>${ws.filter((w) => w.tier === "fallback").length} <small style="font-size:11px;color:var(--faint)">个</small></b><span>外部钱包余额 Top ${s.thresholds.topExternal}</span></div>
      <div class="stat-mini"><small>24h 有动作的大户</small><b>${s.metrics.activeWhales} <small style="font-size:11px;color:var(--faint)">个</small></b><span>共 ${s.metrics.trackedEventCount} 条流向事件</span></div>
    `);
    $$("#tierSwitch button").forEach((b) => b.classList.toggle("is-active", b.dataset.tier === state.whaleTier));
    const filtered = ws.filter((w) => (state.whaleTier === "all" || w.tier === state.whaleTier) && matchesWhale(w, state.whaleQuery));
    setHtml("whaleBody", filtered.length ? filtered.map(whaleRow).join("") : `<tr><td colspan="10"><div class="empty-state"><div class="empty-icon">∅</div><b>没找到匹配的钱包</b><span>试试清除搜索或更换层级。</span></div></td></tr>`);
    setText("whaleFootNote", `显示 ${filtered.length} / ${ws.length} 个外部钱包 · 已按链上余额复核 · 更新时间 ${timeAgo(s.meta.generatedAt)}`);
  }

  function whaleRow(w) {
    const t = w.lastEvent ? beijing(w.lastEvent.timestamp) : null;
    const badge = w.badge ? `<span class="badge market">免手续费</span>` : "";
    const netCls = w.netFlowAi > 0 ? "pos" : w.netFlowAi < 0 ? "neg" : "faint";
    return `<tr class="row-click" data-address="${safe(w.addressLower)}">
      <td><span class="rank">#${String(w.rank).padStart(2, "0")}</span></td>
      <td><div class="whale-address"><b>${safe(w.label === "外部钱包" ? short(w.address) : w.label)} ${badge}</b><small>${short(w.address)}</small></div></td>
      <td><span class="tier-pill tier-${w.tier}">${TIER_LABEL[w.tier]}</span></td>
      <td class="right value-cell"><b>${fmtAi(w.balanceAi, 2)}</b><small>AiLGNS</small></td>
      <td class="right value-cell"><b>≈ ${fmtDai(w.balanceUsd, true)}</b><small title="${nf(w.balanceUsd, 2)} DAI"></small></td>
      <td class="right value-cell"><b>${w.sharePct.toFixed(4)}%</b></td>
      <td class="right value-cell"><b class="${netCls}">${fmtSignedAi(w.netFlowAi, 2)}</b><small>${w.activityCount ? `${w.activityCount} 次 · 最近 ${t.timeShort}` : "窗口内无动作"}</small></td>
      <td class="right"><div class="duo-num"><span class="b">+${fmtAi(w.dexBuyAi || 0, 2)}</span><span class="s">−${fmtAi(w.dexSellAi || 0, 2)}</span></div></td>
      <td class="right"><span class="cell-main">${w.activityCount || "—"}</span></td>
      <td class="right">${pBadge(w)}</td>
    </tr>`;
  }

  // -------------------- PROTOCOL TAB --------------------
  function renderProtocol() {
    const s = state.snapshot;
    const ps = s.protocolHolders || [];
    const sumAi = ps.reduce((a, p) => a + p.balanceAi, 0);
    const largest = ps[0];
    const poolSum = ps.filter((p) => p.kind === "pool").reduce((a, p) => a + p.balanceAi, 0);
    setHtml("protocolStats", `
      <div class="stat-mini"><small>协议 / 合约 / 池子地址</small><b>${ps.length} <small style="font-size:11px;color:var(--faint)">个</small></b><span>从外部大户榜中单独剔除</span></div>
      <div class="stat-mini"><small>这里列出的协议类持仓</small><b>${fmtAi(sumAi, 0)}</b><span>AiLGNS · 包含四大金库</span></div>
      <div class="stat-mini"><small>最大单一协议持仓</small><b>${fmtAi(largest?.balanceAi || 0, 0)}</b><span>${safe(largest?.label || "—")}</span></div>
      <div class="stat-mini"><small>其中：官方流动性池</small><b style="color:var(--cyan)">${fmtAi(poolSum, 0)}</b><span>AiLGNS 在各 DEX 池中的储备</span></div>
    `);
    setHtml("protocolBody", ps.map((p, i) => `
      <tr>
        <td><span class="rank">#${String(i + 1).padStart(2, "0")}</span></td>
        <td><div class="protocol-name"><b>${safe(p.label)}</b><small>${safe(p.address)}</small></div></td>
        <td><span class="kind-tag ${p.kind === "pool" ? "pool" : ""}">${p.kind === "pool" ? "流动性池" : p.kind === "contract" ? "合约" : "协议 / 关联"}</span></td>
        <td class="right value-cell"><b>${fmtAi(p.balanceAi, 0)}</b></td>
        <td class="right value-cell"><b>≈ ${fmtDai(p.balanceUsd, true)}</b></td>
        <td class="right value-cell"><b>${p.sharePct.toFixed(3)}%</b></td>
        <td><a class="addr-copy" href="${EXPLORER}/address/${safe(p.address)}" target="_blank" rel="noreferrer" title="${safe(p.address)}">${short(p.address)} ↗</a></td>
      </tr>`).join(""));
  }

  // -------------------- OTC TAB --------------------
  function renderOtc() {
    const o = state.otc;
    const m = o.market, st = o.stats, fills = o.fills || [];
    const threshold = state.otcFillThreshold;
    const bigFills = fills.filter((f) => f.daiAmount >= threshold).sort((a, b) => b.daiAmount - a.daiAmount);
    const bigSum = bigFills.reduce((s, f) => s + f.daiAmount, 0);
    const bigMax = bigFills[0]?.daiAmount || 0;
    const bigOrderBuy = o.orders.filter((x) => x.isBig && x.side === "buy").length;
    const bigOrderSell = o.orders.filter((x) => x.isBig && x.side === "sell").length;
    const kpis = [
      kpiCard({ label: "24h 场外成交额", value: fmtDai(st.fillsVolumeDai24h, true), accent: "var(--violet)", glyph: "⇄", sub: `<b>${st.fills24h}</b> 笔成交 · ${fmtAi(st.fillsVolumeAi24h, 2)} AiLGNS` }),
      kpiCard({ label: "买单挂单总额（求购 Ai）", value: fmtDai(st.buyNotionalDai, true), accent: "var(--mint)", glyph: "↑", sub: `<b>${st.buyOrderCount}</b> 笔 · 想买 ${fmtAi(st.buyDepthAi, 2)} AiLGNS` }),
      kpiCard({ label: "卖单挂单总额（出售 Ai）", value: fmtDai(st.sellNotionalDai, true), accent: "var(--rose)", glyph: "↓", sub: `<b>${st.sellOrderCount}</b> 笔 · 想卖 ${fmtAi(st.sellDepthAi, 2)} AiLGNS` }),
      kpiCard({ label: "大额挂单 ≥ $10,000", value: nf(st.bigOpenOrders, 0), unit: "笔", accent: "var(--amber)", glyph: "◆", sub: `买盘 ${bigOrderBuy} 笔 · 卖盘 ${bigOrderSell} 笔 · 最大 <b>${fmtDai(Math.max(0, ...o.orders.map((x) => x.notionalDai)), true)}</b>` }),
      kpiCard({ label: `大单成交 ≥ $${nf(threshold, 0)}`, value: nf(bigFills.length, 0), unit: "笔", accent: "var(--violet)", glyph: "✦", sub: bigFills.length ? `合计 <b>${fmtDai(bigSum, true)}</b> · 最大 <b>${fmtDai(bigMax, true)}</b>` : "当前门槛内暂无成交" }),
    ];
    setHtml("otcStats", kpis.join(""));
    $$("#orderSideSwitch button").forEach((b) => b.classList.toggle("is-active", b.dataset.side === state.orderSide));
    setHtml("otcOrderChips", `
      <button class="filter-chip ${!state.orderBigOnly ? "is-active" : ""}" data-order-big="0" type="button">全部挂单<span>${st.liveOrders}</span></button>
      <button class="filter-chip ${state.orderBigOnly ? "is-active" : ""}" data-order-big="1" type="button">只看大单 ≥ ${fmtDai(o.thresholds.otcBigOrderDai, true)}<span>${st.bigOpenOrders}</span></button>
    `);
    renderOtcOrders();
    renderOtcLadder();
    renderOtcFills();
    setText("otcFillFoot", `24h 共 ${fills.length} 笔成交 · 成交额 ${fmtDai(st.fillsVolumeDai24h)} · 仅展示 ≥ ${fmtDai(threshold)} 的 ${bigFills.length} 笔大单`);
  }

  function renderOtcOrders() {
    const o = state.otc;
    const rows = o.orders.filter((x) => (state.orderSide === "all" || x.side === state.orderSide) && (!state.orderBigOnly || x.isBig));
    setHtml("otcOrderBody", rows.map((x) => {
      const exp = beijing(x.expiry);
      return `<tr class="${x.isBig ? "is-big-row" : ""}">
        <td><span class="badge ${x.side === "buy" ? "buy" : "sell"}">${x.side === "buy" ? "求购 · 买盘" : "出售 · 卖盘"}</span>${x.isBig ? ` <span class="badge big">大单</span>` : ""}</td>
        <td class="right value-cell"><b class="${x.side === "buy" ? "pos" : "neg"}">${fmtPrice(x.priceDai)}</b></td>
        <td class="right value-cell"><b>${fmtAi(x.amountAi, 4)}</b><small>AiLGNS</small></td>
        <td class="right value-cell"><b>${fmtDai(x.notionalDai, true)}</b></td>
        <td><button class="actor-link" type="button" data-address="${safe(x.maker)}" title="${safe(x.maker)}">${safe(short(x.maker))}</button></td>
        <td><span class="escrow-tag ${x.escrowed ? "yes" : ""}" title="${x.escrowed ? "资产已由 OTC 合约托管" : "仅授权模式：资产保留在 maker 钱包，成交时直接划转"}">${x.escrowed ? "已托管" : "仅授权"}</span></td>
        <td><div class="expiry">${exp.date} ${exp.timeShort}<small>约 ${timeAgo(x.expiry)}到期</small></div></td>
      </tr>`;
    }).join(""));
    $("#otcOrderEmpty").classList.toggle("hidden", rows.length > 0);
  }

  function renderOtcLadder() {
    const m = state.otc.market;
    const pctToSpot = (p) => (p && m.spotDai ? ((p / m.spotDai - 1) * 100) : null);
    const rel = (p) => {
      const v = pctToSpot(p);
      return v === null ? "—" : `${fmtPct(v, 2)} vs 现货`;
    };
    const spotPos = Math.max(0, Math.min(100, ((m.spotDai - m.floorDai) / (m.ceilDai - m.floorDai)) * 100));
    setHtml("otcLadder", `
      <div class="ladder">
        <div class="ladder-spot-block"><small>DEX 现货基准（OTC 合约读价）</small><b>${fmtPrice(m.spotDai)}<span>DAI / AiLGNS</span></b></div>
        <div class="quote-row ask"><span class="quote-name"><i class="ask"></i>最优卖价 Ask</span><span class="quote-price"><b>${m.bestAsk == null ? "—" : fmtPrice(m.bestAsk)}</b><small>${rel(m.bestAsk)}</small></span></div>
        <div class="quote-row bid"><span class="quote-name"><i class="bid"></i>最优买价 Bid</span><span class="quote-price"><b>${m.bestBid == null ? "—" : fmtPrice(m.bestBid)}</b><small>${rel(m.bestBid)}</small></span></div>
        <div class="spread-band"><span>买卖价差</span><b>${m.spreadDai == null ? "—" : `${fmtPrice(m.spreadDai)} DAI · ${m.spreadPct.toFixed(2)}%`}</b></div>
        <div class="band-row">
          <div><span>社区挂单允许区间</span><span><b>${fmtPrice(m.floorDai)}</b> — <b>${fmtPrice(m.ceilDai)}</b></span></div>
          <div class="band-bar"><div class="band-marker" style="left:${spotPos}%"></div></div>
        </div>
        <div class="spread-band"><span>买盘挂单加权均价</span><b>${m.weightedBid == null ? "—" : fmtPrice(m.weightedBid) + " DAI"}</b></div>
        <div class="spread-band"><span>卖盘挂单加权均价</span><b>${m.weightedAsk == null ? "—" : fmtPrice(m.weightedAsk) + " DAI"}</b></div>
      </div>
      <div class="ladder-note">最小挂单 <b>${fmtAi(m.minOrderDai, 0)} DAI</b> · 单笔上限 <b>${fmtAi(m.maxOrderDai, 0)} DAI</b><br/>合约累计撮合量 <b>${fmtDai(m.cumulativeMatchedVolumeDai, true)}</b></div>
    `);
  }

  function renderOtcFills() {
    const o = state.otc;
    const th = state.otcFillThreshold;
    const raw = (o.fills || []).filter((f) => f.daiAmount >= th).sort((a, b) => b.daiAmount - a.daiAmount);
    const sumDai = raw.reduce((s, f) => s + f.daiAmount, 0);
    const sumAi = raw.reduce((s, f) => s + f.amountAi, 0);
    const vwap = sumAi > 0 ? sumDai / sumAi : null;
    const prices = raw.map((f) => f.priceDai);
    const summary = raw.length
      ? `<span class="summary-pill">达标 <b>${raw.length}</b> 笔</span><span class="summary-pill">成交额 <b>${fmtDai(sumDai, true)}</b></span><span class="summary-pill">占24h成交 <b>${((sumDai / o.stats.fillsVolumeDai24h) * 100).toFixed(1)}%</b></span><span class="summary-pill">加权均价 <b>${fmtPrice(vwap)} DAI</b></span><span class="summary-pill">价格区间 <b>${fmtPrice(Math.min(...prices))} – ${fmtPrice(Math.max(...prices))}</b></span>`
      : `<span class="summary-pill">当前门槛内没有成交</span>`;
    setHtml("fillsSummary", summary);
    setHtml("otcFillBody", raw.map((f) => {
      const t = beijing(f.timestamp);
      const sideBuy = f.takerSide === "buy";
      return `<tr class="${f.isBig ? "is-big-row" : ""}">
        <td><div class="time-cell"><b>${t.date} ${t.time}</b><small title="${safe(f.timestamp)}">${timeAgo(f.timestamp)}</small></div></td>
        <td><span class="badge ${sideBuy ? "buy" : "sell"}">${sideBuy ? "吃单买入" : "吃单卖出"}</span></td>
        <td class="right value-cell"><b>${fmtPrice(f.priceDai)}</b></td>
        <td class="right value-cell"><b>${fmtAi(f.amountAi, 4)}</b></td>
        <td class="right value-cell"><b>${fmtDai(f.daiAmount)}</b></td>
        <td class="right value-cell"><b class="fee-val">${fmtDai(f.daiFee)}</b></td>
        <td><span class="mono" title="${safe(f.maker || "")}">${f.maker ? safe(short(f.maker)) : "—"}</span></td>
        <td><span class="mono" title="${safe(f.taker)}">${safe(short(f.taker))}</span></td>
        <td class="right"><a class="tx-link" href="${EXPLORER}/tx/${safe(f.txHash)}" target="_blank" rel="noreferrer" title="${safe(f.txHash)}">${safe(short(f.txHash))} ↗</a></td>
      </tr>`;
    }).join(""));
    $("#otcFillEmpty").classList.toggle("hidden", raw.length > 0);
    $$("[data-otc-threshold]").forEach((b) => b.classList.toggle("is-active", Number(b.dataset.otcThreshold) === th));
  }

  // -------------------- P LEVELS TAB (data injected by collector) --------------------
  function renderLevels() {
    const s = state.snapshot;
    const holderEl = $id("levelsOverview");
    if (!holderEl) return;
    const data = s.pLevels;
    if (!data) {
      setHtml("levelsOverview", `<div class="empty-state"><div class="empty-icon">∅</div><b>本轮还没有 P等级数据</b><span>下一次采集会自动补齐。</span></div>`);
      setHtml("levelsWhaleDist", "");
      return;
    }
    const ov = data.overview || data;
    const dist = ov.distribution || [];
    const evaluated = Number(ov.evaluated || dist.reduce((a, x) => a + Number(x.members), 0));
    const max = Math.max(...dist.filter((x) => Number(x.level) > 0).map((x) => Number(x.members)), 1);
    const nonZero = dist.filter((x) => Number(x.level) > 0);
    const whaleLevels = s.whales.map((w) => {
      const info = pLevelInfoOf(w);
      if (!info || !info.evaluated) return { key: "none", label: "未评估", count: 0 };
      return { key: String(info.level), label: `P${info.level}`, count: 0 };
    });
    const distWhales = {};
    for (const w of s.whales) {
      const info = pLevelInfoOf(w);
      const k = info && info.evaluated ? String(info.level) : "none";
      distWhales[k] = (distWhales[k] || 0) + 1;
    }
    const miniDist = [...Object.entries(distWhales)].sort((a, b) => (a[0] === "none" ? 99 : Number(a[0])) - (b[0] === "none" ? 99 : Number(b[0])));
    setHtml("levelsOverview", `
      <div class="level-topline">
        <div><span>已评估地址总数</span><b>${nf(evaluated, 0)}</b></div>
        <div><span>评估日 / 当前协议日</span><b>第 ${ov.evaluationDay ?? ov.day ?? "—"} 日 <small>/ ${ov.currentDay ?? "—"}</small></b></div>
        <div><span>P1 及以上人数</span><b>${nf(evaluated - Number(dist.find((x) => Number(x.level) === 0)?.members || 0), 0)}</b></div>
        <div class="level-update"><span>数据更新时间</span><b>${timeAgo(data.fetchedAt || s.meta.generatedAt)}</b></div>
      </div>
      <div class="level-grid">
        ${dist.map((x) => {
          const lv = Number(x.level), members = Number(x.members);
          const isZero = lv === 0;
          return `<div class="level-card ${isZero ? "p-zero" : ""}">
            <div class="level-card-top"><span class="p-pill p-${lv}">P${lv}</span><small>${isZero ? "已评估 · 未达到 P1" : "官方等级"}</small></div>
            <b class="level-number">${nf(members, 0)} <small>人</small></b>
            <div class="level-bar"><i style="width:${isZero ? 100 : Math.max(2, (members / max) * 100)}%"></i></div>
            <small class="level-share">${evaluated ? ((members / evaluated) * 100).toFixed(2) : "0"}% · 占已评估</small>
          </div>`;
        }).join("")}
      </div>
      <div class="level-bottom">
        <div class="level-whale-card">
          <div class="eyebrow muted">WHALE P-LEVEL MIX</div>
          <h3>跟踪的 ${s.whales.length} 个外部大户，P 等级分布</h3>
          <div class="level-mini-chips">${miniDist.map(([k, n]) => `<span>${k === "none" ? "未评估" : "P" + k} <b>${n}</b></span>`).join("") || "—"}</div>
          <p>P 等级是官方按 veAiLGNS 美元价值及伞下区业绩等条件做的资格评估，不是按 AiLGNS 持仓量排名。大户榜中显示的是官方对每个地址的最新评估。</p>
        </div>
        <div class="level-thresholds">
          <div class="eyebrow muted">OFFICIAL THRESHOLD REFERENCE</div>
          <h3>官方 P 等级门槛参数</h3>
          <div class="threshold-grid">
            ${(ov.thresholds || []).map((t) => `<div><span class="p-pill p-${t.level}">P${t.level}</span><dl><dt>veUSD</dt><dd>${t.veUsd ? nf(Number(t.veUsd), 0) : "—"}</dd><dt>伞下区业绩</dt><dd>${t.zoneUsd ? fmtDai(Number(t.zoneUsd), true) : t.contains ? `包含 P${t.contains}` : "—"}</dd></dl></div>`).join("")}
          </div>
          <p class="faint small" style="margin:11px 0 0">门槛参数直接来自官方 level API；P6/P7 是按包含关系递进，具体资格以官方页面/合约为准。</p>
        </div>
      </div>
    `);
    const meta = data.meta || {};
    setHtml("levelsSync", `
      <div class="levels-sync-list">
        <div class="sync-row"><span>数据本次抓取</span><b>${timeAgo(data.fetchedAt || s.meta.generatedAt)}</b></div>
        <div class="sync-row"><span>官方评估日</span><b>第 ${ov.evaluationDay ?? ov.day ?? "—"} 日</b></div>
        <div class="sync-row"><span>大户 P 等级请求</span><b>${s.whales.length - (meta.failedAddresses || 0)} / ${s.whales.length} 成功</b></div>
        <div class="sync-row"><span>更新方式</span><b>${STATIC_MODE ? "GitHub Actions 定时采集并发布" : "随监测快照自动刷新"}</b></div>
        <div class="sync-row"><span>P等级缓存</span><b>${STATIC_MODE ? "随每次发布更新" : "最长 5 分钟"}</b></div>
        <div class="sync-row"><span>下次采集</span><b id="syncNext">${nextRefreshText()}</b></div>
      </div>
      <p style="margin-top:12px">数据源：<a class="tx-link" style="color:var(--muted)" href="https://awakehelix.io/api/v1/level" target="_blank" rel="noreferrer">awakehelix.io/api/v1/level ↗</a></p>
    `);
  }

  function nextRefreshText() {
    if (STATIC_MODE) return RUNTIME.scheduleText || "GitHub Actions 定时更新";
    const h = state.health;
    if (!h) return "查看中…";
    if (!h.nextRefreshAt) return h.refreshSeconds ? "即将安排…" : "自动刷新已关闭";
    const sec = Math.max(0, Math.round((new Date(h.nextRefreshAt).getTime() - Date.now()) / 1000));
    if (sec <= 0) return "即将开始";
    return sec >= 60 ? `约 ${Math.floor(sec / 60)} 分 ${sec % 60} 秒后` : `约 ${sec} 秒后`;
  }

  // -------------------- DRAWER --------------------
  function openDrawer(address) {
    state.drawerAddress = lower(address);
    const drawer = $("#addressDrawer"), backdrop = $("#drawerBackdrop");
    renderDrawer();
    backdrop.hidden = false;
    requestAnimationFrame(() => drawer.classList.add("is-open"));
    drawer.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
  }

  function closeDrawer() {
    state.drawerAddress = null;
    $("#addressDrawer").classList.remove("is-open");
    $("#addressDrawer").setAttribute("aria-hidden", "true");
    $("#drawerBackdrop").hidden = true;
    document.body.style.overflow = "";
  }

  function renderDrawer() {
    const a = state.drawerAddress;
    if (!a) return;
    const s = state.snapshot;
    const w = s.whales.find((x) => x.addressLower === a);
    const p = (s.protocolHolders || []).find((x) => x.addressLower === a);
    const events = s.events.filter((e) => lower(e.actor) === a);
    const label = w ? (w.label === "外部钱包" ? "外部钱包" : w.label) : p ? p.label : events[0]?.actorLabel || "活跃地址";
    const displayTitle = w?.label && w.label !== "外部钱包" ? w.label : w ? "外部钱包" : "全市场活跃地址";
    const info = w ? pLevelInfoOf(w) : null;
    const stats = w ? `
      <div class="drawer-stat-grid">
        <div class="drawer-stat"><small>当前持仓</small><b>${fmtAi(w.balanceAi, 3)} <span class="faint" style="font-size:10px">AiLGNS</span></b></div>
        <div class="drawer-stat"><small>折合 DAI</small><b>≈ ${fmtDai(w.balanceUsd, true)}</b></div>
        <div class="drawer-stat"><small>24h 净流向</small><b class="${w.netFlowAi >= 0 ? "pos" : "neg"}">${fmtSignedAi(w.netFlowAi, 3)} <span class="faint" style="font-size:10px">Ai</span></b></div>
        <div class="drawer-stat"><small>DEX 买入 / 卖出</small><b><span class="pos">+${fmtAi(w.dexBuyAi || 0, 2)}</span> <span class="faint">/</span> <span class="neg">−${fmtAi(w.dexSellAi || 0, 2)}</span></b></div>
        <div class="drawer-stat"><small>OTC 买 / 卖</small><b><span class="pos">+${fmtAi(w.otcBuyAi || 0, 2)}</span> <span class="faint">/</span> <span class="neg">−${fmtAi(w.otcSellAi || 0, 2)}</span></b></div>
        <div class="drawer-stat"><small>动作 / 占总供应</small><b>${w.activityCount || 0} <span class="faint" style="font-size:10px">次</span> · ${w.sharePct.toFixed(4)}%</b></div>
      </div>` : `<div class="drawer-note">该地址不在 Top ${s.thresholds.topExternal} 外部大户榜中；它的动作来自全市场活跃成交样本（单笔 ≥ ${s.thresholds.notableTradeAi} AiLGNS）。</div>`;
    const pDetail = info ? `
      <div class="drawer-section">
        <h3>官方 P 等级 <span>${info.evaluated ? `P${info.level}` : "未评估"}</span></h3>
        <div class="drawer-pgrid">
          <div><small>veUSD</small><b>${info.veUsd ? fmtDai(Number(info.veUsd), true) : "—"}</b></div>
          <div><small>自身 Power</small><b>${info.selfPower ? fmtAi(Number(info.selfPower), 2) : "—"}</b></div>
          <div><small>直接推荐数</small><b>${info.directCount ?? "—"}</b></div>
          <div><small>评估状态</small><b>${info.evaluated ? "已评估" : "未评估"}</b></div>
        </div>
      </div>` : "";
    setHtml("drawerContent", `
      <div class="drawer-kicker">ADDRESS DOSSIER · ${w ? "TRACKED WHALE" : "MARKET ACTOR"}</div>
      <h2 class="drawer-title">${safe(displayTitle)}</h2>
      <div class="drawer-address">${safe(w?.address || p?.address || events[0]?.actor || a)}</div>
      <div class="drawer-tags">
        ${w ? `<span class="tier-pill tier-${w.tier}">${TIER_LABEL[w.tier]}</span>${pBadge(w)}` : `<span class="badge market">全市场活跃</span>`}
        ${w?.badge ? `<span class="badge market">${safe(w.badge)}</span>` : ""}
        ${info ? `<span class="badge market">${info.evaluated ? `官方 P${info.level}` : "官方未评估"}</span>` : ""}
      </div>
      ${stats}
      ${pDetail}
      <div class="drawer-actions">
        <button class="drawer-action" type="button" data-copy="${safe(w?.address || events[0]?.actor || a)}">复制地址</button>
        <a class="drawer-action" href="${EXPLORER}/address/${safe(w?.address || events[0]?.actor || a)}" target="_blank" rel="noreferrer">Blockscout ↗</a>
        <button class="drawer-action" type="button" data-copy-filter="${safe(a)}">在流水中搜索此地址</button>
      </div>
      <div class="drawer-section">
        <h3>近 ${s.meta.windowHours}h 资金动作 <span>${events.length} 条</span></h3>
        ${events.length ? `<div class="drawer-events">${events.slice(0, 60).map((e) => {
          const t = beijing(e.timestamp);
          const tone = TONE[e.category] || "transfer";
          return `<div class="drawer-event">
            <div class="drawer-event-time">${t.date}<br/>${t.time}</div>
            <div class="drawer-event-main"><b><span class="badge ${tone}">${safe(e.categoryLabel)}</span></b><small>${safe(e.counterpartyLabel || e.counterparty || "—")} · <a class="tx-link" href="${EXPLORER}/tx/${safe(e.txHash)}" target="_blank" rel="noreferrer">${safe(short(e.txHash))} ↗</a></small></div>
            <div class="drawer-event-amount ${e.direction === "in" ? "pos" : "neg"}">${e.direction === "in" ? "+" : "−"}${fmtAi(e.amountAi, 3)} Ai</div>
          </div>`;
        }).join("")}</div>` : `<div class="drawer-empty">近 ${s.meta.windowHours} 小时没有该地址被捕获的动作。</div>`}
      </div>
      <div class="drawer-note">“净流向”只是 AiLGNS 转入与转出的差，不等于盈亏。普通钱包间的转账可能只是内部换仓；FEE_EXEMPT 地址的高频买卖也不代表单边看涨。</div>
    `);
  }

  // -------------------- EVENTS / NAV --------------------
  function switchTab(tab, updateHash = true) {
    if (!["flow", "whales", "otc", "protocol", "levels"].includes(tab)) tab = "flow";
    state.tab = tab;
    $$(".tab-link").forEach((b) => b.classList.toggle("is-active", b.dataset.tab === tab));
    $$(".tab-panel").forEach((p) => p.classList.toggle("is-active", p.id === `tab-${tab}`));
    if (updateHash && location.hash !== `#${tab}`) history.replaceState(null, "", `#${tab}`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function bindEvents() {
    document.addEventListener("click", (e) => {
      const tab = e.target.closest(".tab-link");
      if (tab) return switchTab(tab.dataset.tab, true);
      const goto = e.target.closest("[data-goto]");
      if (goto) return switchTab(goto.dataset.goto, true);
      const addr = e.target.closest("[data-address]");
      if (addr) return openDrawer(addr.dataset.address);
      const copy = e.target.closest("[data-copy]");
      if (copy) return copyText(copy.dataset.copy);
      const copyFilter = e.target.closest("[data-copy-filter]");
      if (copyFilter) {
        state.flowQuery = copyFilter.dataset.copyFilter;
        state.flowCat = "all";
        state.flowLimit = 40;
        const input = $("#flowSearch");
        if (input) input.value = state.flowQuery;
        closeDrawer();
        switchTab("flow", true);
        renderFlow();
        return;
      }
      const scope = e.target.closest(".scope-btn");
      if (scope) { state.scope = scope.dataset.scope; state.flowLimit = 40; return renderFlow(); }
      const flowChip = e.target.closest("[data-flow-cat]");
      if (flowChip) { state.flowCat = flowChip.dataset.flowCat; state.flowLimit = 40; return renderFlow(); }
      const tier = e.target.closest("#tierSwitch button");
      if (tier) { state.whaleTier = tier.dataset.tier; return renderWhales(); }
      const side = e.target.closest("#orderSideSwitch button");
      if (side) { state.orderSide = side.dataset.side; return renderOtc(); }
      const bigOnly = e.target.closest("[data-order-big]");
      if (bigOnly) { state.orderBigOnly = bigOnly.dataset.orderBig === "1"; return renderOtc(); }
      const threshold = e.target.closest("[data-otc-threshold]");
      if (threshold) { state.otcFillThreshold = Number(threshold.dataset.otcThreshold); return renderOtc(); }
    });
    $("#flowSearch").addEventListener("input", (e) => { state.flowQuery = e.target.value; state.flowLimit = 40; renderFlow(); });
    $("#whaleSearch").addEventListener("input", (e) => { state.whaleQuery = e.target.value; renderWhales(); });
    $("#flowMoreBtn").addEventListener("click", () => { state.flowLimit += 40; renderFlow(); });
    $("#drawerClose").addEventListener("click", closeDrawer);
    $("#drawerBackdrop").addEventListener("click", closeDrawer);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && state.drawerAddress) closeDrawer(); });
    window.addEventListener("hashchange", () => switchTab(location.hash.replace("#", "") || "flow", false));
    $("#refreshBtn").addEventListener("click", triggerRefresh);
  }

  async function triggerRefresh() {
    if (state.refreshing) return;
    state.refreshing = true;
    const btn = $("#refreshBtn");
    btn.disabled = true;
    btn.classList.add("is-spinning");
    try {
      if (STATIC_MODE) {
        await loadData(false);
        toast("已重新加载最新已发布快照");
        return;
      }
      const before = await fetch("/api/health", { cache: "no-store" }).then((r) => r.json());
      const prevAttempt = before.lastAttempt;
      await fetch("/api/refresh", { method: "POST" });
      toast("已触发链上采集，约 1 分钟完成…");
      let ok = false;
      for (let i = 0; i < 75; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        const h = await fetch("/api/health", { cache: "no-store" }).then((r) => r.json());
        if (h.lastAttempt && h.lastAttempt !== prevAttempt && !h.collecting) { ok = !h.lastError; break; }
      }
      if (ok) { await loadData(false); toast("链上数据已刷新"); }
      else toast("刷新超时，稍后会自动重试");
    } catch (e) {
      toast("刷新失败：" + e.message);
    } finally {
      state.refreshing = false;
      btn.disabled = false;
      btn.classList.remove("is-spinning");
      updateLive();
    }
  }

  async function updateLive() {
    if (STATIC_MODE) {
      const live = $("#liveChip");
      if (live) live.classList.remove("is-busy");
      if (state.snapshot) setText("liveText", `快照于 ${timeAgo(state.snapshot.meta.generatedAt)}`);
      const btn = $("#refreshBtn");
      if (btn) btn.disabled = state.refreshing;
      const syncNext = $("#syncNext");
      if (syncNext) syncNext.textContent = nextRefreshText();
      return;
    }
    try {
      const h = await fetch("/api/health", { cache: "no-store" }).then((r) => r.json());
      state.health = h;
      const live = $("#liveChip");
      if (h.collecting) { setText("liveText", "正在刷新链上数据…"); live.classList.add("is-busy"); }
      else {
        live.classList.remove("is-busy");
        setText("liveText", `更新于 ${timeAgo(state.snapshot?.meta.generatedAt || h.lastSuccess)}`);
      }
      $("#refreshBtn").disabled = state.refreshing || h.collecting;
      const syncNext = $("#syncNext");
      if (syncNext) syncNext.textContent = nextRefreshText();
    } catch {}
  }

  async function boot() {
    bindEvents();
    if (STATIC_MODE) {
      const label = $("#refreshBtn span");
      if (label) label.textContent = "重新加载";
      const btn = $("#refreshBtn");
      if (btn) btn.title = "重新加载最新已发布快照";
    }
    const initialTab = location.hash.replace("#", "") || "flow";
    if (["flow", "whales", "otc", "protocol", "levels"].includes(initialTab)) switchTab(initialTab, false);
    await loadData(false);
    updateLive();
    setInterval(() => loadData(false), STATIC_MODE ? 60000 : 30000);
    setInterval(updateLive, STATIC_MODE ? 30000 : 10000);
  }

  boot();
})();
