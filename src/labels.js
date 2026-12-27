const CFG = require("./config");

const PRETTY_NAMES = {
  AILGNS_ADDRESS: "AiLGNS 代币合约",
  DAI_ADDRESS: "DAI 代币合约",
  USDT_ADDRESS: "USDT 代币合约",
  LGNS_ADDRESS: "LGNS 代币合约",
  GLGNS_ADDRESS: "gLGNS 代币合约",
  A_ADDRESS: "A 代币合约",
  EPOCH_CLOCK_ADDRESS: "协议时钟",
  EMISSION_SCHEDULE_ADDRESS: "排放计划合约",
  PROTOCOL_RESERVE_ADDRESS: "协议储备",
  INSURANCE_TREASURY_ADDRESS: "保险国库",
  POWER_LEDGER_ADDRESS: "Power 账本",
  COMMUNITY_VAULT_ADDRESS: "社区 / 排放金库",
  ORACLE_ADDRESS: "价格预言机",
  DAI_USD_ORACLE_ADDRESS: "DAI/USD 预言机",
  USDT_USD_ORACLE_ADDRESS: "USDT/USD 预言机",
  VE_ADDRESS: "veAiLGNS 锁仓合约",
  GAUGE_REGISTRY_ADDRESS: "Gauge 注册表",
  GAUGE_VOTING_ADDRESS: "Gauge 投票",
  FEE_COLLECTOR_ADDRESS: "Fee Collector 费用收集",
  ECOSYSTEM_RESERVE_ADDRESS: "生态储备",
  COMMUNITY_FUND_ADDRESS: "社区基金",
  HELIX_ROUTER_ADDRESS: "Helix Router",
  TURBINE_ADDRESS: "Turbine 涡轮",
  PRODUCTION_NFT_ADDRESS: "生产权 NFT",
  BURN_NFT_FACTORY_ADDRESS: "销毁 NFT 工厂",
  RISK_CONTROLLER_ADDRESS: "风险控制器",
  GAUGE_HEALTH_ADDRESS: "Gauge 健康度",
  POL_VAULT_ADDRESS: "POL Vault 协议流动性",
  LFEO_ADDRESS: "LFEO 合约",
  GAUGE_LP_MANAGER_ADDRESS: "Gauge LP Manager",
  GAUGE_VAULT_ADDRESS: "Gauge 激励金库",
  DAILY_SETTLEMENT_ADDRESS: "每日结算合约",
  POWER_LEDGER_LENS_ADDRESS: "Power Ledger Lens",
  PRICE_BALANCER_EXECUTOR_ADDRESS: "价格平衡执行器",
  ROBOT_PARAMS_TIMELOCK_ADDRESS: "机器人参数 Timelock",
  ROBOT_UPGRADE_TIMELOCK_ADDRESS: "机器人升级 Timelock",
  LGNS_BURN_GATE_ADDRESS: "LGNS 销毁门",
  PRICE_PROTECTION_VAULT_ADDRESS: "价格保护金库",
  SELL_FEE_CONVERTER_ADDRESS: "卖出手续费转换器",
  GOVERNANCE_INCENTIVE_VAULT_ADDRESS: "治理激励金库",
  LP_AIRDROP_VAULT_ADDRESS: "LP 空投金库",
  ROUTER_ADDRESS: "RocketSwap Router",
  FACTORY_ADDRESS: "RocketSwap Factory",
  COMMUNITY_ADDRESS: "Community 合约",
};

function buildLabelBook(protocolContracts) {
  const labels = new Map();
  const add = (address, name, kind = "protocol", extra = {}) => {
    if (!address) return;
    labels.set(String(address).toLowerCase(), { address, name, kind, ...extra });
  };
  for (const [key, address] of Object.entries(protocolContracts || {})) {
    if (key.endsWith("_PAIR") && CFG.POOLS[String(address).toLowerCase()]) {
      const pool = CFG.POOLS[String(address).toLowerCase()];
      add(address, pool.label, "pool", { poolKey: pool.key });
    } else if (!key.includes("_COMMENT_") && !["meta", "roles"].includes(key)) {
      add(address, PRETTY_NAMES[key] || key.replace(/_ADDRESS$/, "").replaceAll("_", " "), "protocol");
    }
  }
  // Official pool addresses always win as pool labels.
  for (const [address, p] of Object.entries(CFG.POOLS)) {
    add(address, p.label, "pool", { poolKey: p.key });
  }
  add(CFG.OTC, "AiLGNS/DAI OTC 场外合约", "protocol", { code: true });
  add(CFG.OTC_DEV_ESCROW, "ailgns.dev OTC Escrow 场外托管", "protocol", { code: true });
  add(CFG.ROUTER_ROCKET, "RocketSwap Router", "protocol");
  add(CFG.ROUTER_HELIX, "Helix Router", "protocol");
  // 先前通过链上 owner() 确认的协议管理关联 EOA。
  for (const [addr, name] of Object.entries(CFG.PROTOCOL_ADDRESSES)) {
    add(addr, name, "protocol");
  }
  // 非协议但链上已知的角色标签，仍计入外部大户。
  labels.set("0xe98f3366ac45a799531e5e779079b364fabccc00", {
    address: "0xE98f3366aC45a799531e5E779079b364fABCcC00",
    name: "Token Operator · 免手续费",
    kind: "external",
    badge: "官方 Token Operator / 活跃买入",
  });
  return labels;
}

function classifyHolder(address, isContract, labels) {
  const k = String(address).toLowerCase();
  const lab = labels.get(k);
  if (lab?.kind === "pool") return { group: "protocol", label: lab.name, labelKind: "pool" };
  if (lab?.kind === "external") return { group: "external", label: lab.name, labelKind: "external" };
  if (lab) return { group: "protocol", label: lab.name, labelKind: "protocol" };
  if (isContract) return { group: "protocol", label: "未标注协议 / 合约", labelKind: "contract" };
  return { group: "external", label: "外部钱包", labelKind: "external" };
}

module.exports = { buildLabelBook, classifyHolder, PRETTY_NAMES };
