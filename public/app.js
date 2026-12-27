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
    otcFillThresholdFromSource: false,
    drawerAddress: null,
    refreshing: false,
    health: null,
    power: null,
    staticFetchClock: null,
    pLeaders: null,
    pLeadersError: null,
    levelProfile: null,
    levelProfileError: null,
    levelSearchLoading: false,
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

  function fmtShare(pct) {
    const n = Number(pct || 0);
    if (!Number.isFinite(n)) return "—";
    if (n === 0) return "0%";
    if (Math.abs(n) < 0.0001) return n.toFixed(8).replace(/0+$/, "").replace(/\.$/, "") + "%";
    return n.toFixed(4) + "%";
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

  function timeUntil(iso) {
    if (!iso) return "到期时间未知";
    const ms = new Date(iso).getTime() - Date.now();
    if (ms <= 0) return "已到期";
    const mins = Math.max(1, Math.ceil(ms / 60000));
    if (mins < 60) return `${mins} 分钟后到期`;
    const hours = Math.floor(mins / 60);
    const rest = mins % 60;
    if (hours < 24) return `${hours} 小时${rest ? ` ${rest} 分` : ""}后到期`;
    return `${Math.floor(hours / 24)} 天 ${hours % 24} 小时后到期`;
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
    dex_buy: "buy", dex_sell: "sell", turbine_buy: "turbine", turbine_unlock: "turbine", otc_buy: "otc", otc_sell: "otc", otc_lock: "lock", otc_unlock: "lock",
    add_liquidity: "lp", remove_liquidity: "lp", transfer_in: "transfer", transfer_out: "transfer",
    gauge_reward: "protocol", protocol_in: "protocol", protocol_out: "protocol",
  };
  const FLOW_FILTERS = [
    { id: "all", label: "全部", cats: null },
    { id: "buy", label: "DEX/OTC 直接买入", cats: ["dex_buy", "otc_buy"] },
    { id: "turbine", label: "涡轮代买", cats: ["turbine_buy"] },
    { id: "unlock", label: "涡轮24h解锁", cats: ["turbine_unlock"] },
    { id: "sell", label: "卖出", cats: ["dex_sell", "otc_sell"] },
    { id: "sell_pool", label: "卖到池子", cats: ["dex_sell"] },
    { id: "otc", label: "OTC", cats: ["otc_buy", "otc_sell"] },
    { id: "otc_lock", label: "OTC托管/退回", cats: ["otc_lock", "otc_unlock"] },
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
    const info = w.pLevelInfo;
    const stale = Boolean(w.pLevelMeta?.stale);
    if (info && typeof info === "object") {
      const staleTag = stale ? "*" : "";
      const staleTitle = stale ? `；本次刷新失败，显示缓存于 ${w.pLevelMeta?.fetchedAt || "较早时间"} 的旧值` : "";
      if (!info.evaluated) return `<span class="p-pill p-none ${stale ? "p-stale" : ""}" title="官方 P 等级尚未评估该地址${staleTitle}">未评估${staleTag}</span>`;
      const lv = Number(info.level);
      return `<span class="p-pill p-${lv} ${stale ? "p-stale" : ""}" title="官方 P等级 P${lv}${staleTitle}">P${lv}${staleTag}</span>`;
    }
    return `<span class="p-pill p-missing" title="官方 P 等级接口本次查询失败，无法确认等级（不是官方未评估）">暂缺</span>`;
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
      const receivedPerf = performance.now();
      if (!snapRes.ok || !otcRes.ok) throw new Error(STATIC_MODE ? "已发布的数据快照暂不可用" : "数据接口暂不可用");
      if (STATIC_MODE) {
        // HTTP Date is generated by the origin/CDN, not by the visitor's clock.
        const dateHeader = snapRes.headers.get("date");
        if (dateHeader && Number.isFinite(Date.parse(dateHeader))) {
          state.staticFetchClock = { serverMs: Date.parse(dateHeader), perfMs: receivedPerf };
        }
      }
      const [snap, otc] = await Promise.all([snapRes.json(), otcRes.json()]);
      state.snapshot = snap;
      state.otc = otc;
      if (!state.otcFillThresholdFromSource && otc.thresholds?.otcBigFillDai) {
        state.otcFillThreshold = Number(otc.thresholds.otcBigFillDai);
        state.otcFillThresholdFromSource = true;
      }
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
    renderPower();
    renderFlow();
    renderWhales();
    renderOtc();
    renderProtocol();
    renderLevels();
    renderLeaders();
    renderLevelProfile();
    if (state.drawerAddress) renderDrawer();
  }

  // -------------------- DAI -> POWER COUNTDOWN / BANNER --------------------
  function nextPowerRound(nowMs = Date.now()) {
    // Asia/Shanghai has no DST: local midnight === 16:00 UTC on the previous UTC date.
    const shanghai = new Date(nowMs + TZ_OFFSET);
    const midnight = Date.UTC(shanghai.getUTCFullYear(), shanghai.getUTCMonth(), shanghai.getUTCDate()) - TZ_OFFSET;
    const noon = midnight + 12 * 3600 * 1000;
    if (nowMs < noon) return { at: noon, kind: "topup", label: "下一轮 · 12:00 加开额度", short: "距 12:00 加开" };
    return { at: midnight + 24 * 3600 * 1000, kind: "reset", label: "下一轮 · 00:00 额度重置", short: "距 00:00 重置" };
  }

  let powerClockAnchor = null;
  function chainNowMs() {
    // Anchor to the latest Anubis block timestamp read over RPC. After the initial
    // synchronization, advance with performance.now() (monotonic), never the wall clock.
    const p = state.power || state.snapshot?.power;
    if (powerClockAnchor?.ref !== p) {
      powerClockAnchor = null;
      const c = p?.chainTime;
      const ts = c?.timestampMs || (p?.blockTime ? p.blockTime * 1000 : 0);
      const calibrated = Date.parse(c?.calibratedAt || p?.fetchedAt || "");
      if (ts && Number.isFinite(calibrated)) {
        let chainMsAtReceive = null;
        let perfAtReceive = performance.now();
        // API mode: the server sends its own send-time stamp together with the cached reading.
        if (p?.serverNowMs) chainMsAtReceive = ts + Math.max(0, p.serverNowMs - calibrated) + Math.max(0, p.receiveLagHalfMs || 0);
        // Static Pages mode: use the HTTP Date of the snapshot response (origin/CDN time).
        else if (STATIC_MODE && state.staticFetchClock && ts === c?.timestampMs) {
          chainMsAtReceive = ts + Math.max(0, state.staticFetchClock.serverMs - calibrated);
          perfAtReceive = state.staticFetchClock.perfMs;
        }
        // Last-resort offline fallback only; never used for the normal API or Pages paths.
        if (chainMsAtReceive === null) chainMsAtReceive = ts;
        powerClockAnchor = { ref: p, chainMs: chainMsAtReceive, perfMs: perfAtReceive };
      }
    }
    if (powerClockAnchor) return powerClockAnchor.chainMs + (performance.now() - powerClockAnchor.perfMs);
    return Date.now();
  }

  function updatePowerClock() {
    const now = chainNowMs();
    const ev = nextPowerRound(now);
    const total = Math.max(0, Math.ceil((ev.at - now) / 1000));
    const hh = String(Math.floor(total / 3600)).padStart(2, "0");
    const mm = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
    const ss = String(total % 60).padStart(2, "0");
    setText("cdHours", hh);
    setText("cdMinutes", mm);
    setText("cdSeconds", ss);
    setText("powerCountdownLabel", ev.label);
    const ageEl = $id("powerDataAge");
    if (ageEl && state.power?.fetchedAt) {
      const blockNo = state.power.chainTime?.blockNumber;
      ageEl.textContent = blockNo ? `链上时钟 · 区块 #${blockNo}` : `链上时钟已校准 · 快照 ${timeAgo(state.power.fetchedAt)}`;
      ageEl.title = `Anubis 链上时间基准；额度快照 ${timeAgo(state.power.fetchedAt)}`;
    }
  }

  function renderPower() {
    const banner = $id("powerBanner");
    if (!banner) return;
    const p = state.power || state.snapshot?.power;
    const warningEl = $id("powerWarning");
    const showPowerWarning = (messages) => {
      if (!warningEl) return;
      warningEl.classList.toggle("hidden", !messages.length);
      warningEl.textContent = messages.length ? `⚠ ${messages.join(" ｜ ")}` : "";
    };
    if (!p || !p.deposits) {
      banner.classList.add("is-unavailable");
      setText("powerStateTag", "额度数据待同步");
      setText("powerRemaining", "当前剩余额度暂未读取");
      showPowerWarning([state.snapshot?.meta?.powerError || "官方 DAI 算力额度接口暂不可用；倒计时仍按最近链上区块估计。"].filter(Boolean));
      updatePowerClock();
      return;
    }
    banner.classList.remove("is-unavailable");
    const d = p.deposits;
    const cap = Number(d.dailyCapDai || 0);
    const today = Number(d.todayDai || 0);
    const remaining = Number(d.remainingDai || 0);
    const hasQuota = Boolean(d.open) && remaining > 0.000001;
    banner.classList.toggle("is-live", hasQuota);
    banner.classList.toggle("is-soldout", !hasQuota);
    const baseStale = Boolean(p.stale || p.refreshError || p.uiRefreshError);
    const warnings = [];
    if (baseStale) {
      warnings.push(`额度/链上时钟刷新失败，显示 ${timeAgo(p.fetchedAt)} 的缓存（不是实时值）：${p.refreshError || p.uiRefreshError || "上游接口超时"}`);
    }
    if (p.recapError) {
      warnings.push(`今日抢额明细刷新失败${p.recap ? `，显示 ${timeAgo(p.recap.fetchedAt)} 的缓存` : "，当前无可用明细"}：${p.recapError}`);
    } else if (p.recapStale) {
      warnings.push(`今日抢额明细已超过 2 倍缓存周期未成功刷新，抓取于 ${timeAgo(p.recap?.fetchedAt)}，不是实时值。`);
    }
    showPowerWarning(warnings);
    setText("powerStateTag", baseStale ? "刷新失败 · 显示缓存" : !d.open ? "当前未开放" : hasQuota ? "当前可存入" : "本轮已抢完");
    setText("powerRemaining", !d.open ? "当前未开放存入" : hasQuota ? `当前剩余 ${nf(remaining, 2)} DAI` : "本轮额度已抢完 · 等下一轮");
    setText("powerRate", `1 DAI → ${p.power?.rateMultiplier ?? "—"} 算力`);
    setText("powerToday", nf(today, 0));
    setText("powerCap", nf(cap, 0));
    const fill = $id("powerProgressFill");
    if (fill) fill.style.width = `${cap > 0 ? Math.min(100, Math.max(0, (today / cap) * 100)) : 0}%`;
    const recap = p.recap;
    if (recap) {
      const speed = recap.rounds?.length
        ? recap.rounds.map((r, i) => `${i ? `<span class="pm-divider">/</span>` : ""}<b>${nf(r.seconds, 0)}</b><small>秒</small><em>${safe(r.window)} 场</em>`).join("")
        : `<b>—</b>`;
      const topAddr = recap.maxDepositor ? short(recap.maxDepositor) : recap.maxDepositorShort;
      setHtml("powerMetrics", `
        <div class="pm-item pm-speed">
          <span class="pm-label">抢额速度 <i>达 99% 用时</i></span>
          <span class="pm-value">${speed}</span>
          <span class="pm-sub">两轮主额度节奏 · 之后仍有零头补单</span>
        </div>
        <div class="pm-item pm-max">
          <span class="pm-label">最大一笔存入</span>
          <span class="pm-value"><b>${nf(recap.maxDepositDai, 0)}</b><small>DAI</small></span>
          <span class="pm-sub"><b title="${safe(recap.maxDepositor || "")}">${safe(topAddr)}</b> · 今日单地址最高</span>
        </div>
        <div class="pm-item pm-last">
          <span class="pm-label">最后一笔零头存入</span>
          <span class="pm-value"><b>${safe(recap.lastDepositAt)}</b><small>UTC+8</small></span>
          <span class="pm-sub">零头补单时间 · 不是主额度售罄时点</span>
        </div>
        <div class="pm-item pm-people">
          <span class="pm-label">抢到额度的地址</span>
          <span class="pm-value"><b>${nf(recap.participants, 0)}</b><small>个</small></span>
          <span class="pm-sub">首次存入 <b>${nf(recap.firstTimeAddresses, 0)}</b> 个 · 共 <b>${nf(recap.depositTransactions, 0)}</b> 笔</span>
        </div>
      `);
    } else {
      setHtml("powerMetrics", "");
    }
    updatePowerClock();
  }

  async function refreshPower() {
    if (STATIC_MODE) {
      state.power = state.snapshot?.power || state.power;
      renderPower();
      return;
    }
    try {
      const reqPerf = performance.now();
      const res = await fetch("/api/power", { cache: "no-store" });
      const recvPerf = performance.now();
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const p = await res.json();
      if (p?.ok) {
        state.power = p;
        // Symmetric-network correction: serverNowMs was captured at roughly the round-trip midpoint.
        p.receiveLagHalfMs = Math.max(0, (recvPerf - reqPerf) / 2);
        powerClockAnchor = null; // re-anchor with serverNowMs on the next tick
      } else throw new Error(p?.error || "算力额度接口返回失败");
    } catch (e) {
      const prev = state.power || state.snapshot?.power || null;
      if (prev) state.power = { ...prev, uiRefreshError: e.message || String(e) };
      console.warn("DAI power banner:", e.message);
    }
    renderPower();
  }

  function renderHeader() {
    const s = state.snapshot, o = state.otc;
    setText("aiPrice", fmtPrice(s.token.priceDai));
    setText("poolAi", `${fmtAi(s.market.reserveAi, 0)} Ai`);
    setText("poolDai", fmtDai(s.market.reserveDai, true));
    setText("totalSupply", `${fmtAi(s.token.totalSupply / 1e6, 2)}M`);
    setText("heroBlock", `区块 #${nf(s.meta.blockNumber, 0)}`);
    const heroDayValue = s.pLevels?.currentDay ?? s.power?.currentDay ?? null;
    setText("heroDay", heroDayValue == null ? "—" : `${heroDayValue}`);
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
    const turbineBuyCount = tracked.filter((e) => e.category === "turbine_buy").length;
    const turbineBuyAi = m.turbineBuyAi || 0;
    const turbineUnlockAi = m.turbineUnlockAi || 0;
    // KPIs
    const kpis = [
      kpiCard({ label: "跟踪外部大户", value: nf(m.trackedCount, 0), unit: "个", accent: "var(--cyan)", glyph: "◎", sub: `核心 <b>${m.coreCount}</b> · 观察 <b>${m.watchCount}</b> · 名单 <b>${m.fallbackCount}</b>` }),
      kpiCard({ label: "外部大户总持仓", value: fmtAi(m.trackedHoldingsAi, 2), unit: "AiLGNS", accent: "var(--lime)", glyph: "Σ", sub: `≈ <b>${fmtDai(m.trackedHoldingsUsd, true)}</b> · 占总供应 <b>${m.trackedSharePct.toFixed(3)}%</b>` }),
      kpiCard({ label: "24h 大户净流向", value: fmtSignedAi(m.netFlowAi, 2), unit: "AiLGNS", accent: m.netFlowAi >= 0 ? "var(--mint)" : "var(--rose)", glyph: "⇅", valueClass: m.netFlowAi >= 0 ? "pos" : "neg", sub: `≈ ${fmtSignedDai(m.netFlowUsd, true)} · 含涡轮解锁 +${fmtAi(turbineUnlockAi, 2)} Ai` }),
      kpiCard({ label: "24h 大户 DEX 直接买入", value: fmtAi(m.dexBuyAi, 2), unit: "AiLGNS", accent: "var(--mint)", glyph: "↗", sub: `${dexBuyCount} 笔 · 由钱包直接发起 · ≈ ${fmtDai(m.dexBuyAi * price, true)}` }),
      kpiCard({ label: "24h 大户 DEX 卖出", value: fmtAi(m.dexSellAi, 2), unit: "AiLGNS", accent: "var(--rose)", glyph: "↘", sub: `${dexSellCount} 笔 · ≈ ${fmtDai(m.dexSellAi * price, true)}` }),
      kpiCard({ label: "OTC 大额挂单", value: nf(o.stats.bigOpenOrders, 0), unit: "笔", accent: "var(--violet)", glyph: "◇", sub: `挂单 ≥ <b>${fmtDai(o.thresholds.otcBigOrderDai, true)}</b> · 买盘名义额 <b>${fmtDai(o.stats.buyNotionalDai, true)}</b>` }),
    ];
    setHtml("kpiGrid", kpis.join(""));

    // Flow signal
    const buy = m.dexBuyAi, sell = m.dexSellAi, otcBuy = m.otcBuyAi || 0, otcSell = m.otcSellAi || 0;
    const maxBar = Math.max(buy, sell, turbineBuyAi, otcBuy, otcSell, 0.0001);
    const bar = (label, value, cls) => `<div class="bar-row"><div class="bar-top"><span>${label}</span><b>${fmtAi(value, 2)} <span class="faint">Ai</span></b></div><div class="bar-track"><div class="bar-fill ${cls}" style="width:${value > 0 ? Math.max(2.5, (value / maxBar) * 100) : 0}%"></div></div></div>`;
    const e98 = s.whales.find((w) => w.badge || String(w.label).includes("Token Operator"));
    let insight = "";
    if (e98) {
      const others = m.netFlowAi - e98.netFlowAi;
      insight = `<div class="insight">净流向主要集中在 <b>${safe(e98.label)}</b>：它一项 <em>${fmtSignedAi(e98.netFlowAi, 2)} Ai</em>；其余跟踪大户合计 <em>${fmtSignedAi(others, 2)} Ai</em>。该地址高频双边成交，不等于单边看涨。</div>`;
    }
    const dexNet = buy - sell;
    setHtml("flowSignal", `
      <div class="signal-head">
        <div><small>跟踪大户 · 全动作净流向</small><b class="${m.netFlowAi >= 0 ? "pos" : "neg"}">${fmtSignedAi(m.netFlowAi, 2)} <span>AiLGNS</span></b><div class="signal-net">≈ ${fmtSignedDai(m.netFlowUsd, true)} · 24h</div></div>
        <span class="mini-tag">24H</span>
      </div>
      <div class="bars">
        ${bar("DEX 直接买入", buy, "buy")}${bar("DEX 卖出", sell, "sell")}${bar("涡轮代买", turbineBuyAi, "turbine")}${bar("OTC 买入", otcBuy, "otc")}${bar("OTC 卖出", otcSell, "otc")}
      </div>
      <div class="signal-note">DEX 直接净额 ${fmtSignedAi(dexNet, 2)} AiLGNS。另有涡轮代买 <b>+${fmtAi(turbineBuyAi, 2)} Ai</b>（${turbineBuyCount} 笔）：普通用户付 DAI，由 Turbine 合约代为从底池买入，单独统计，不计入 DEX 直接买入。全动作净流向含 24h 到期解锁回流 <b>+${fmtAi(turbineUnlockAi, 2)} Ai</b>；剔除解锁后为 <b>${fmtSignedAi(m.netFlowAi - turbineUnlockAi, 2)} Ai</b>。这里只对比市场类买卖；普通转账、LP 和协议领取不纳入买卖力量。</div>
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
    const amountClass = ["dex_buy", "turbine_buy", "turbine_unlock", "otc_buy", "transfer_in", "remove_liquidity", "protocol_in", "gauge_reward"].includes(e.category) ? "pos" : ["dex_sell", "otc_sell", "transfer_out", "add_liquidity", "protocol_out"].includes(e.category) ? "neg" : "";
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
    const badge = w.badge ? `<span class="badge market">${safe(w.badge)}</span>` : "";
    const netCls = w.netFlowAi > 0 ? "pos" : w.netFlowAi < 0 ? "neg" : "faint";
    return `<tr class="row-click" data-address="${safe(w.addressLower)}">
      <td><span class="rank">#${String(w.rank).padStart(2, "0")}</span></td>
      <td><div class="whale-address"><b>${safe(w.label === "外部钱包" ? short(w.address) : w.label)} ${badge}</b><small>${short(w.address)}</small></div></td>
      <td><span class="tier-pill tier-${w.tier}">${TIER_LABEL[w.tier]}</span></td>
      <td class="right value-cell"><b>${fmtAi(w.balanceAi, 2)}</b><small>AiLGNS</small></td>
      <td class="right value-cell"><b>≈ ${fmtDai(w.balanceUsd, true)}</b><small title="${nf(w.balanceUsd, 2)} DAI"></small></td>
        <td class="right value-cell"><b>${fmtShare(w.sharePct)}</b></td>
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
      kpiCard({ label: "卖单挂单总额（出售 Ai）", value: fmtDai(st.sellNotionalDai, true), accent: "var(--rose)", glyph: "↓", sub: `<b>${st.sellOrderCount}</b> 笔 · 名义 ${fmtAi(st.sellDepthAi, 2)} Ai · 当前可成交 ${fmtAi(st.sellFillableAi ?? st.sellDepthAi, 2)} Ai${(st.insolventSellOrders || 0) > 0 ? ` · <b class="neg">${st.insolventSellOrders} 笔授权不足</b>` : ""}` }),
      kpiCard({ label: `大额挂单 ≥ ${fmtDai(o.thresholds.otcBigOrderDai, true)}`, value: nf(st.bigOpenOrders, 0), unit: "笔", accent: "var(--amber)", glyph: "◆", sub: `买盘 ${bigOrderBuy} 笔 · 卖盘 ${bigOrderSell} 笔 · 可成交 ${nf(st.bigFillableOrders ?? st.bigOpenOrders, 0)} 笔 · 最大 <b>${fmtDai(Math.max(0, ...o.orders.map((x) => x.notionalDai)), true)}</b>` }),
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
      const created = beijing(x.createdAt);
      const solvent = x.solvent !== false;
      return `<tr class="${x.isBig ? "is-big-row" : ""}">
        <td><span class="badge ${x.side === "buy" ? "buy" : "sell"}">${x.side === "buy" ? "求购 · 买盘" : "出售 · 卖盘"}</span>${x.isBig ? ` <span class="badge big">大单</span>` : ""}</td>
        <td class="right value-cell"><b class="${x.side === "buy" ? "pos" : "neg"}">${fmtPrice(x.priceDai)}</b></td>
        <td class="right value-cell"><b>${fmtAi(x.amountAi, 4)}</b><small>AiLGNS 剩余</small>${x.fillableAi != null && x.fillableAi + 1e-9 < x.amountAi ? `<small class="neg">可成交 ${fmtAi(x.fillableAi, 4)}</small>` : ""}</td>
        <td class="right value-cell"><b>${fmtDai(x.notionalDai, true)}</b></td>
        <td><button class="actor-link" type="button" data-address="${safe(x.maker)}" title="${safe(x.maker)}">${safe(short(x.maker))}</button></td>
        <td><span class="escrow-tag ${x.escrowed ? "yes" : solvent ? "" : "risk"}" title="${x.escrowed ? "资产已由 OTC 合约托管" : solvent ? "仅授权模式：maker 当前余额与授权覆盖承诺量，可成交" : "仅授权模式：maker 余额或授权不足，订单当前不可全额成交"}">${x.escrowed ? "已托管" : solvent ? "授权 · 可成交" : "授权不足"}</span></td>
        <td><div class="expiry">${exp.date} ${exp.timeShort}<small>${timeUntil(x.expiry)}</small><small class="order-age">挂于 ${created.date} ${created.timeShort}</small></div></td>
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
        <div class="spread-band"><span>买卖价差</span><b>${m.spreadDai == null || m.spreadPct == null ? "—" : `${fmtPrice(m.spreadDai)} DAI · ${m.spreadPct.toFixed(2)}%`}</b></div>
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
      const sideSell = f.takerSide === "sell";
      return `<tr class="${f.daiAmount >= th ? "is-big-row" : ""}">
        <td><div class="time-cell"><b>${t.date} ${t.time}</b><small title="${safe(f.timestamp)}">${timeAgo(f.timestamp)}</small></div></td>
        <td><span class="badge ${sideBuy ? "buy" : sideSell ? "sell" : "market"}">${sideBuy ? "吃单买入" : sideSell ? "吃单卖出" : "方向未知"}</span></td>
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
      const why = s.meta.pLevelsError || "官方 P 等级接口暂不可用";
      setHtml("levelsOverview", `<div class="empty-state"><div class="empty-icon">!</div><b>官方 P 等级数据本次查询失败</b><span>${safe(why)}。这不是官方“未评估”，下一次采集会自动重试。</span></div>`);
      setHtml("levelsSync", `<div class="sync-warning"><b>P 等级接口失败</b><p>${safe(why)}</p><p>本次没有可展示的官方等级分布或大户等级；页面不会把请求失败当成 P0/未评估。</p></div>`);
      return;
    }
    const ov = data.overview || data;
    const dist = ov.distribution || [];
    const evaluated = Number(ov.evaluated || dist.reduce((a, x) => a + Number(x.members), 0));
    const max = Math.max(...dist.filter((x) => Number(x.level) > 0).map((x) => Number(x.members)), 1);
    const nonZero = dist.filter((x) => Number(x.level) > 0);
    const distWhales = {};
    for (const w of s.whales) {
      const info = pLevelInfoOf(w);
      // Three distinct states: official evaluated (P0..P7), official evaluated:false, and query unavailable.
      const k = !info ? "missing" : info.evaluated ? String(info.level) : "none";
      distWhales[k] = (distWhales[k] || 0) + 1;
    }
    const distRank = { none: 98, missing: 99 };
    const miniDist = [...Object.entries(distWhales)].sort((a, b) => (distRank[a[0]] ?? Number(a[0])) - (distRank[b[0]] ?? Number(b[0])));
    const meta = data.meta || {};
    const overviewAt = meta.overviewFetchedAt || data.fetchedAt || s.meta.generatedAt;
    const overviewStale = Boolean(meta.overviewStale || meta.overviewFallback);
    setHtml("levelsOverview", `
      <div class="level-topline">
        <div><span>已评估地址总数</span><b>${nf(evaluated, 0)}</b></div>
        <div><span>评估日 / 当前协议日</span><b>第 ${ov.evaluationDay ?? ov.day ?? "—"} 日 <small>/ ${ov.currentDay ?? "—"}</small></b></div>
        <div><span>P1 及以上人数</span><b>${nf(evaluated - Number(dist.find((x) => Number(x.level) === 0)?.members || 0), 0)}</b></div>
        <div class="level-update"><span>官方总览实际抓取</span><b class="${overviewStale ? "sync-stale-text" : ""}">${timeAgo(overviewAt)}${overviewStale ? " · 刷新失败，显示旧缓存" : ""}</b></div>
      </div>
      <div class="level-grid">
        ${dist.map((x) => {
          const lv = Number(x.level), members = Number(x.members);
          const isZero = lv === 0;
          return `<div class="level-card ${isZero ? "p-zero" : ""}">
            <div class="level-card-top"><span class="p-pill p-${lv}">P${lv}</span><small>${isZero ? "已评估 · 未达到 P1" : "官方等级"}</small></div>
            <b class="level-number">${nf(members, 0)} <small>人</small></b>
            <div class="level-bar"><i style="width:${isZero ? 100 : Math.max(2, (members / max) * 100)}%"></i></div>
            <small class="level-share">${(() => { const pct = evaluated ? (members / evaluated) * 100 : 0; return members > 0 && pct < 0.01 ? "<0.01%" : `${pct.toFixed(2)}%`; })()} · 占已评估</small>
          </div>`;
        }).join("")}
      </div>
      <div class="level-bottom">
        <div class="level-whale-card">
          <div class="eyebrow muted">WHALE P-LEVEL MIX</div>
          <h3>跟踪的 ${s.whales.length} 个外部大户，P 等级分布</h3>
          <div class="level-mini-chips">${miniDist.map(([k, n]) => `<span>${k === "none" ? "未评估" : k === "missing" ? "暂缺（接口失败）" : "P" + k} <b>${n}</b></span>`).join("") || "—"}</div>
          <p>P 等级是官方按 veAiLGNS 美元价值及伞下区业绩等条件做的资格评估，不是按 AiLGNS 持仓量排名。大户榜中显示的是官方对每个地址的最新评估；接口失败的地址显示「暂缺」，旧缓存值带 *，都不会被算成官方未评估。</p>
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
    const fresh = Number(meta.fetched?.addresses || 0), fromCache = Number(meta.cached?.addresses || 0), staleN = Array.isArray(meta.staleAddresses) ? meta.staleAddresses.length : 0, unavailable = Number(meta.unavailableAddresses ?? s.whales.filter((w) => !w.pLevelInfo).length);
    setHtml("levelsSync", `
      ${overviewStale ? `<div class="sync-warning"><b>官方总览本次刷新失败，正在显示旧缓存</b><p>缓存抓取于 ${timeAgo(overviewAt)}：${safe(meta.overviewError || "上游接口失败")}</p></div>` : ""}
      <div class="levels-sync-list">
        <div class="sync-row"><span>官方总览实际抓取</span><b>${timeAgo(overviewAt)}${overviewStale ? " · 旧缓存" : ""}</b></div>
        <div class="sync-row"><span>官方评估日</span><b>第 ${ov.evaluationDay ?? ov.day ?? "—"} 日</b></div>
        <div class="sync-row"><span>大户逐地址刷新状态</span><b>${fresh} 新抓取 · ${fromCache} 缓存 · ${staleN} 旧值* · ${unavailable} 暂缺</b></div>
        <div class="sync-row"><span>更新方式</span><b>${STATIC_MODE ? "GitHub Actions 定时采集并发布" : "随监测快照自动刷新"}</b></div>
        <div class="sync-row"><span>P等级缓存</span><b>${STATIC_MODE ? "随每次发布更新" : "TTL 5 分钟 · 刷新失败回退旧值并标记"}</b></div>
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

  // -------------------- P-LEVEL TEAM / ADDRESS SEARCH --------------------
  async function loadPLevelLeaders() {
    try {
      const res = await fetch(STATIC_MODE ? "./data/p-level-network.json" : "/api/level-leaders", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      state.pLeaders = await res.json();
      state.pLeadersError = null;
    } catch (e) {
      state.pLeadersError = e.message || String(e);
    }
    renderLeaders();
  }

  function computeLevelGap(lv, thresholds) {
    if (!lv) return { type: "missing" };
    if (!lv.evaluated) return { type: "unrated" };
    const cur = Number(lv.level);
    if (cur >= 7) return { type: "max", current: cur };
    const next = (thresholds || []).find((t) => Number(t.level) === cur + 1);
    if (!next) return { type: "unknown", current: cur };
    const currentVe = Number(lv.veUsd || 0), reqVe = Number(next.veUsd || 0);
    const veGap = Math.max(0, reqVe - currentVe);
    const nextLevel = Number(next.level);
    if (next.zoneUsd == null) {
      return { type: "contains", current: cur, nextLevel, currentVe, reqVe, veGap, contains: next.contains == null ? null : Number(next.contains) };
    }
    const reqZone = Number(next.zoneUsd);
    const zones = [...(lv.zones || []).map(Number), 0, 0, 0].slice(0, 3).sort((a, b) => b - a);
    const gaps = zones.map((z) => Math.max(0, reqZone - z));
    const met = veGap <= 0 && gaps.every((g) => g === 0);
    return { type: met ? "met" : "gap", current: cur, nextLevel, currentVe, reqVe, veGap, reqZone, zones, gaps, zoneGapTotal: gaps.reduce((a, b) => a + b, 0) };
  }

  function renderLeaders() {
    const body = $id("pLeadersBody"), meta = $id("leadersMeta"), note = $id("pLeadersNote");
    if (!body) return;
    if (!state.pLeaders) {
      meta.textContent = state.pLeadersError ? "加载失败" : "加载中…";
      body.innerHTML = state.pLeadersError
        ? `<div class="empty-state"><div class="empty-icon">∅</div><b>高等级地址列表暂不可用</b><span>${safe(state.pLeadersError)}</span></div>`
        : `<div class="empty-state"><div class="empty-icon">⌛</div><b>正在加载高等级伞下网络…</b></div>`;
      if (note) note.textContent = "";
      return;
    }
    const d = state.pLeaders;
    const ov = state.snapshot?.pLevels;
    const shownDist = ov?.distribution || d.officialDistribution || [];
    const highTotal = shownDist.filter((x) => Number(x.level) >= 4).reduce((s, x) => s + Number(x.members), 0);
    meta.textContent = `官方评估 D${ov?.evaluationDay ?? d.officialEvaluationDay} · P4+ ${d.rows.length} / ${highTotal}`;
    const rows = d.rows.map((r) => {
      const by = r.downlinePLevel.byLevel || {};
      const breakdown = Object.keys(by).sort((a, b) => Number(a) - Number(b)).map((k) => `P${k}×${nf(by[k], 0)}`).join(" · ");
      return `<tr>
        <td><div class="leader-id"><span class="p-pill p-${r.level}">P${r.level}</span><button class="leader-addr" type="button" data-level-query="${safe(r.address)}" title="${safe(r.address)}">${safe(short(r.address))}</button><button class="mini-copy" type="button" data-copy="${safe(r.address)}" title="复制完整地址">复制</button></div></td>
        <td class="right value-cell"><b>≈ ${fmtDai(r.teamPerformanceDai, true)}</b><small>官方团队生效算力 DAI</small></td>
        <td class="right value-cell"><b>${nf(r.teamCount, 0)}</b><small>人 · 伞下总人数</small></td>
        <td class="right value-cell"><b>${nf(r.directCount, 0)} <span class="faint">/</span> ${nf(r.indirectCount, 0)}</b><small>直推 / 间推</small></td>
        <td><div class="leader-down"><b>${nf(r.downlinePLevel.total, 0)} <small>个 P1+</small></b><small>${breakdown || "暂无可核验成员"}</small></div></td>
      </tr>`;
    }).join("");
    body.innerHTML = `<table class="data-table p-leaders-table"><thead><tr><th>高等级地址 / P等级</th><th class="right">伞下业绩（团队生效算力 DAI）</th><th class="right">伞下总人数</th><th class="right">直推 / 间推人数</th><th>伞下 P 级成员 <span class="soft-badge">可核验参考</span></th></tr></thead><tbody>${rows}</tbody></table>`;
    const cov = d.coverage || {};
    if (note) note.innerHTML = `<b>口径与覆盖：</b>高等级列表定义为官方 <b>P4+</b>，本次官方共 ${cov.officialHighLevelTotal ?? highTotal} 个，经逐地址官方接口核验命中 ${cov.verifiedOfficialHighLevelFound ?? d.rows.length} 个，名单完整。伞下人数来自官方 community 接口；<b>伞下业绩直接取官方 teamActivePower（团队生效算力，单位 DAI，不包含个人算力）</b>，与官方 App 展示口径一致，不再除以 2.5。该社区字段仅汇总伞下成员由 <b>DAI 申购并已生效</b>的 Power，不包含销毁 LGNS 换取的 Power（这是团队生效算力与成员个人 activePower 总和不同的地方）。伞下 P 级成员基于第三方候选地址的推荐链计算、并逐个用官方 level 接口校验：候选仅覆盖官方 P1+ 地址的 <b>${cov.verifiedOfficialP1PlusFound ?? "—"} / ${cov.officialP1Plus ?? "—"}</b>，缺少 ${cov.missingCandidates ?? "—"} 个，因此该列为<b>可核验的近似值 / 下限参考，不是官方全量统计</b>。点击地址可直接在下方向官方接口实时核验其等级、伞下人数与升级差额。`;
  }

  function renderLevelProfile() {
    const box = $id("levelSearchResult");
    if (!box) return;
    if (state.levelSearchLoading) {
      box.innerHTML = `<div class="level-search-empty is-loading"><span>⌕</span><p>正在向官方接口查询 <b class="mono">${safe(short(state.levelSearchAddress))}</b> 的等级与伞下网络…</p></div>`;
      return;
    }
    if (state.levelProfileError) {
      box.innerHTML = `<div class="level-profile-error"><span>!</span><div><b>查询没有完成</b><p>${safe(state.levelProfileError)}</p></div></div>`;
      return;
    }
    const p = state.levelProfile;
    if (!p) {
      box.innerHTML = `<div class="level-search-empty"><span>⌕</span><p>输入钱包地址，查看<strong>伞下总人数、直推 / 间推、伞下业绩、三区业绩和距下一等级还差多少</strong>。</p></div>`;
      return;
    }
    const lv = p.level, cm = p.community;
    const gap = computeLevelGap(lv, state.snapshot?.pLevels?.thresholds || state.pLeaders?.officialThresholds);
    const badge = lv?.evaluated ? `<span class="p-pill p-${lv.level}">P${lv.level}</span>` : `<span class="p-pill p-none">未评估</span>`;
    const partial = [p.errors?.level ? "等级接口失败" : "", p.errors?.community ? "社区接口失败" : ""].filter(Boolean).join(" · ");
    const team = cm?.teamCount ?? 0, direct = cm?.directCount ?? 0, indirect = cm?.indirectCount ?? Math.max(0, team - direct);
    const teamPerf = cm?.teamPerformanceDai ?? 0;
    const reasons = { ve_below_p1: "ve 锁仓价值未达 P1", zones_below_p1: "三区业绩未达 P1", few_directs: "直推人数不足" };
    let gapHtml = "";
    if (partial || gap.type === "missing") {
      gapHtml = `<div class="lp-gap is-neutral"><div class="lp-gap-head"><small>升级差额</small><b>缺少数据，暂不能计算</b></div><p>${safe(partial || "官方等级接口暂不可用")}</p></div>`;
    } else if (gap.type === "unrated") {
      gapHtml = `<div class="lp-gap is-neutral"><div class="lp-gap-head"><small>升级差额</small><b>官方尚未评估该地址</b></div><p>官方返回 <span class="mono">evaluated=false</span>，没有 P0/P1 等级与三区业绩，不能计算距下一等级的差额；这不等于 P0。${lv.reason ? ` 官方原因：<span class="mono">${safe(reasons[lv.reason] || lv.reason)}</span>` : ""}</p></div>`;
    } else if (gap.type === "max") {
      gapHtml = `<div class="lp-gap is-met"><div class="lp-gap-head"><small>升级差额</small><b>已达最高等级 P7</b></div></div>`;
    } else if (gap.type === "contains") {
      gapHtml = `<div class="lp-gap ${gap.veGap <= 0 ? "is-met" : ""}"><div class="lp-gap-head"><small>距离下一等级 P${gap.nextLevel}</small><b>${gap.veGap > 0 ? `veUSD 还差 ${fmtDai(gap.veGap)}` : "veUSD 已达标"}，还需三区各培养 P${gap.contains ?? "?"} 成员</b></div><p>P${gap.nextLevel} 的条件为：veUSD ≥ ${fmtDai(gap.reqVe)}，且三个区各包含至少 1 个 P${gap.contains ?? "?"} 地址。官方公开接口不提供按区分组的等级人数，因此第三项无法在本页精确计算还差几个；最终以官方评估为准。</p></div>`;
    } else if (gap.type === "unknown") {
      gapHtml = `<div class="lp-gap is-neutral"><div class="lp-gap-head"><small>升级差额</small><b>下一等级门槛参数暂缺</b></div></div>`;
    } else {
      const veMet = gap.veGap <= 0;
      const zoneRows = gap.zones.map((z, i) => {
        const d = gap.gaps[i];
        return `<div class="lp-gap-row ${d <= 0 ? "is-ok" : "is-short"}"><span><em>第 ${i + 1} 区</em><small>需每区 ≥ ${fmtDai(gap.reqZone)}</small></span><b>${fmtDai(z)}</b><strong>${d <= 0 ? "已达标" : `差 ${fmtDai(d)}`}</strong></div>`;
      }).join("");
      gapHtml = `<div class="lp-gap ${gap.type === "met" ? "is-met" : ""}">
        ${lv.reason === "few_directs" ? `<p class="lp-gap-hint"><b>先看官方原因：</b>level 接口返回 <span class="mono">few_directs</span>（直推人数不足），因此尚未形成有效三区评估，<span class="mono">zones</span> 为 0。这不代表你的团队生效算力不存在；下面的三区缺口只是按官方当前 0 值机械计算，先把直推线条件与锁仓条件补齐才有意义。</p>` : ""}
        <div class="lp-gap-head"><small>距离下一等级 P${gap.nextLevel}</small><b>${gap.type === "met" ? "公开门槛数值已达标，等待官方评估确认" : `还差：${gap.veGap > 0 ? `锁仓 ${fmtDai(gap.veGap)} · ` : ""}三区业绩合计缺口 ${fmtDai(gap.zoneGapTotal)}`}</b></div>
        <div class="lp-gap-row ${veMet ? "is-ok" : "is-short"}"><span><em>锁仓价值 veUSD</em><small>需 ≥ ${fmtDai(gap.reqVe)}</small></span><b>${fmtDai(gap.currentVe)}</b><strong>${veMet ? "已达标" : `差 ${fmtDai(gap.veGap)}`}</strong></div>
        ${zoneRows}
        <p>升级需要同时满足 veUSD 门槛与三个区各自的业绩门槛，不能把三区缺口相互抵消。这里只计算公开门槛的数值差额，不代表官方已承认升级。</p>
      </div>`;
    }
    const zones = (lv?.zones || []).map(Number);
    const zoneNotes = zones.length ? `<div class="lp-zone-strip"><small>官方三区业绩</small><div>${[...zones].sort((a,b) => b-a).map((z, i) => `<span><i>区${i + 1}</i><b>${fmtDai(z)}</b></span>`).join("")}</div></div>` : "";
    box.innerHTML = `<div class="lp-card">
      <div class="lp-head">
        <div><small>ADDRESS RESULT · 官方接口查询</small><div class="lp-address"><span class="mono">${safe(p.address)}</span><button type="button" class="mini-copy" data-copy="${safe(p.address)}">复制地址</button></div></div>
        <div class="lp-badges">${badge}${lv?.evaluated && Number(lv.level) === 0 ? `<span class="badge market">${safe(reasons[lv.reason] || "P1 条件未满足")}</span>` : ""}${cm?.bound === false ? `<span class="badge market">未绑定推荐</span>` : ""}${partial ? `<span class="badge big">${safe(partial)}</span>` : ""}</div>
      </div>
      <div class="lp-number-grid">
        <div class="lp-number total"><small>伞下总人数</small><b>${nf(team, 0)}<em>人</em></b><p>直推 + 间推</p></div>
        <div class="lp-number"><small>直推人数</small><b>${nf(direct, 0)}<em>人</em></b><p>一级下级</p></div>
        <div class="lp-number"><small>间推人数</small><b>${nf(indirect, 0)}<em>人</em></b><p>伞下总人数 − 直推</p></div>
        <div class="lp-number perf" title="官方社区团队生效算力只汇总伞下成员由 DAI 申购并已生效的 Power，不含个人算力、不含 LGNS 销毁换取的 Power，也不含仍在排队的 pendingPower"><small>伞下业绩 · 团队生效算力</small><b>${nf(teamPerf, 3)} <em>DAI</em></b><p>官方 teamActivePower · 不含个人 · DAI 申购来源</p></div>
      </div>
      <div class="lp-substats">
        <span>锁仓价值 <b>${lv?.veUsd == null ? "—" : fmtDai(lv.veUsd)}</b></span>
        <span>自身 Power <b>${lv?.selfPower == null ? "—" : nf(lv.selfPower, 2)}</b></span>
        <span>官方评估日 <b>${lv?.lastEvaluatedDay == null ? "—" : "D" + lv.lastEvaluatedDay} / 当前 D${lv?.currentDay ?? cm?.currentDay ?? "—"}</b></span>
      </div>
      ${zoneNotes}
      ${gapHtml}
      <div class="lp-foot">数据抓取：${timeAgo(p.fetchedAt)} · 直推 / 团队人数与团队生效算力来自官方 community 接口；等级、veUSD、三区业绩来自官方 level 接口。${cm?.referrer && cm.referrer !== "0x0000000000000000000000000000000000000000" ? `推荐人：<span class="mono">${safe(short(cm.referrer))}</span>` : ""}</div>
    </div>`;
  }

  async function searchLevelAddress(raw) {
    const input = $id("levelSearchInput");
    const address = String(raw ?? input?.value ?? "").trim().toLowerCase();
    if (input) input.value = address;
    state.levelSearchAddress = address;
    if (!/^0x[0-9a-f]{40}$/.test(address)) {
      state.levelSearchLoading = false;
      state.levelProfile = null;
      state.levelProfileError = "地址格式不正确，请输入 0x 开头的 42 位钱包地址。";
      return renderLevelProfile();
    }
    state.levelSearchLoading = true;
    state.levelProfileError = null;
    renderLevelProfile();
    try {
      let j;
      if (STATIC_MODE) {
        // GitHub Pages has no Node backend. The official API sends
        // access-control-allow-origin: *, so the static page can query it directly.
        const official = async (path) => {
          const r = await fetch(`https://awakehelix.io/api/v1/${path}/${address}`, { cache: "no-store", signal: AbortSignal.timeout(18000) });
          if (!r.ok) throw new Error(`官方 ${path} 接口 HTTP ${r.status}`);
          return r.json();
        };
        const [lr, cr] = await Promise.allSettled([official("level"), official("community")]);
        if (lr.status === "rejected" && cr.status === "rejected") throw new Error("官方 P 等级与社区接口暂不可用：" + (lr.reason?.message || cr.reason?.message || "网络失败"));
        const rawLv = lr.status === "fulfilled" ? lr.value : null;
        const rawCm = cr.status === "fulfilled" ? cr.value : null;
        const team = Number(rawCm?.team || 0), direct = Number(rawCm?.direct || 0), power = Number(rawCm?.teamActivePower || 0);
        j = {
          ok: true, fetchedAt: new Date().toISOString(), address: rawLv?.address || rawCm?.address || address,
          errors: { level: lr.status === "rejected" ? String(lr.reason?.message || lr.reason) : null, community: cr.status === "rejected" ? String(cr.reason?.message || cr.reason) : null },
          level: rawLv ? { evaluated: Boolean(rawLv.evaluated), level: rawLv.level ?? null, veUsd: rawLv.veUsd == null ? null : Number(rawLv.veUsd), selfPower: rawLv.selfPower == null ? null : Number(rawLv.selfPower), zones: rawLv.zones == null ? null : rawLv.zones.map(Number), directCount: rawLv.directCount ?? null, lastEvaluatedDay: rawLv.lastEvaluatedDay ?? null, currentDay: rawLv.currentDay ?? null, reason: rawLv.reason ?? null } : null,
          community: rawCm ? { bound: Boolean(rawCm.bound), boundAt: rawCm.boundAt ?? null, referrer: rawCm.referrer ?? null, currentDay: rawCm.currentDay ?? null, directCount: direct, teamCount: team, indirectCount: Math.max(0, team - direct), teamActivePower: rawCm.teamActivePower ?? "0", teamActivePowerDai: power, teamPerformanceDai: power } : null,
        };
      } else {
        const res = await fetch("/api/level-profile?address=" + encodeURIComponent(address), { cache: "no-store" });
        j = await res.json();
        if (!res.ok || !j.ok) throw new Error(j.error || `查询失败 HTTP ${res.status}`);
      }
      state.levelProfile = j;
    } catch (e) {
      state.levelProfile = null;
      state.levelProfileError = e.message || String(e);
    } finally {
      state.levelSearchLoading = false;
      renderLevelProfile();
    }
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
        <div class="drawer-stat"><small>DEX 直接买 / 卖</small><b><span class="pos">+${fmtAi(w.dexBuyAi || 0, 2)}</span> <span class="faint">/</span> <span class="neg">−${fmtAi(w.dexSellAi || 0, 2)}</span></b></div>
        <div class="drawer-stat"><small>OTC 买 / 卖</small><b><span class="pos">+${fmtAi(w.otcBuyAi || 0, 2)}</span> <span class="faint">/</span> <span class="neg">−${fmtAi(w.otcSellAi || 0, 2)}</span></b></div>
        <div class="drawer-stat"><small>动作 / 占总供应</small><b>${w.activityCount || 0} <span class="faint" style="font-size:10px">次</span> · ${fmtShare(w.sharePct)}</b></div>
      </div>${(w.turbineBuyAi || 0) > 0 ? `<div class="drawer-note" style="margin-top:8px">另有 <b>涡轮代买 +${fmtAi(w.turbineBuyAi, 3)} Ai</b>：钱包支付 DAI 调用 <span class="mono">Turbine.activate</span>，由协议合约代为从底池买入。该数量不计入上方的 DEX 直接买入。</div>` : ""}` : `<div class="drawer-note">该地址不在 Top ${s.thresholds.topExternal} 外部大户榜中；它的动作来自全市场活跃成交样本（单笔 ≥ ${s.thresholds.notableTradeAi} AiLGNS）。</div>`;
    const otcEscrowNotes = w && ((w.otcLockAi || 0) > 0 || (w.otcUnlockAi || 0) > 0)
      ? `<div class="drawer-note" style="margin-top:8px">ailgns.dev OTC 托管：${(w.otcLockAi || 0) > 0 ? `挂单托管 <b>−${fmtAi(w.otcLockAi, 3)} Ai</b>（未成交，不算卖出）` : ""}${(w.otcLockAi || 0) > 0 && (w.otcUnlockAi || 0) > 0 ? "；" : ""}${(w.otcUnlockAi || 0) > 0 ? `撤单/过期退回 <b>+${fmtAi(w.otcUnlockAi, 3)} Ai</b>` : ""}。</div>`
      : "";
    const pDetail = info ? `
      <div class="drawer-section">
        <h3>官方 P 等级 <span>${info.evaluated ? `P${info.level}` : "未评估"}${w?.pLevelMeta?.stale ? " · 刷新失败，显示旧缓存" : ""}</span></h3>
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
      ${otcEscrowNotes}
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
    <div class="drawer-note">“净流向”只是 AiLGNS 转入与转出的差，不等于盈亏。普通钱包间的转账可能只是内部换仓；Token Operator 的高频买卖也不代表单边看涨。涡轮 24h 解锁是原买入的到期释放，不是新增买盘或奖励。</div>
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
      const levelQuery = e.target.closest("[data-level-query]");
      if (levelQuery) {
        const address = levelQuery.dataset.levelQuery;
        const input = $("#levelSearchInput");
        if (input) input.value = address;
        searchLevelAddress(address);
        $("#levelSearchResult")?.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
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
    $("#levelSearchForm").addEventListener("submit", (e) => { e.preventDefault(); searchLevelAddress($("#levelSearchInput").value); });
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
    await Promise.all([refreshPower(), loadPLevelLeaders()]);
    updatePowerClock();
    setInterval(updatePowerClock, 1000);
    setInterval(refreshPower, STATIC_MODE ? 60000 : 30000);
    updateLive();
    setInterval(() => loadData(false), STATIC_MODE ? 60000 : 30000);
    setInterval(loadPLevelLeaders, 300000);
    setInterval(updateLive, STATIC_MODE ? 30000 : 10000);
  }

  boot();
})();
