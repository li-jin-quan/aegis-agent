import fs from "node:fs";
import {
  T3nClient,
  setEnvironment,
  loadWasmComponent,
  resolveTrustAnchor,
  eth_get_address,
  metamask_sign,
  createEthAuthInput,
  toBaseUnits,
  getNodeUrl,
  createOrgDataClientFromSession,
} from "@terminal3/t3n-sdk";

setEnvironment("testnet");

const ROOT = new URL("../", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1");
const ENV_PATH = ROOT + ".env";

function loadEnv() {
  const out = {};
  for (const line of fs.readFileSync(ENV_PATH, "utf-8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}
function saveEnv(key, value) {
  let txt = fs.readFileSync(ENV_PATH, "utf-8");
  if (new RegExp(`^${key}=`).test(txt)) {
    txt = txt.replace(new RegExp(`^${key}=.*$`, "m"), `${key}=${value}`);
  } else {
    txt += `${key}=${value}\n`;
  }
  fs.writeFileSync(ENV_PATH, txt);
}

const env = loadEnv();
const T3N_API_KEY = process.env.T3N_API_KEY!;
const wasmComponent = await loadWasmComponent();
const address = eth_get_address(T3N_API_KEY);

const t3n = new T3nClient({
  trustAnchor: await resolveTrustAnchor("testnet"),
  wasmComponent,
  handlers: { EthSign: metamask_sign(address, undefined, T3N_API_KEY) },
});
await t3n.handshake();
const did = await t3n.authenticate(createEthAuthInput(address));
const tenantDid = did.value;
console.log("tenant DID:", tenantDid);
saveEnv("TENANT_DID", tenantDid);

// --- 1. organisation (guarded, not idempotent) ---
let orgDid = env.ORG_DID;
if (!orgDid) {
  const orgs = (await t3n.myOrgs()).map((d) => d.value);
  if (orgs.length > 0) {
    orgDid = orgs[0];
    console.log("reusing existing organisation:", orgDid);
  } else {
    orgDid = (await t3n.createOrganisation("Aegis Agent")).value;
    console.log("created organisation:", orgDid);
  }
  saveEnv("ORG_DID", orgDid);
} else {
  console.log("org DID from .env:", orgDid);
}

// --- 2. agent (guarded) ---
let agentDid = env.AGENT_DID;
if (!agentDid) {
  const agent = await t3n.createAgent(orgDid, "Aegis Vault Checker");
  agentDid = agent.agentDid.value;
  saveEnv("AGENT_DID", agentDid);
  saveEnv("AGENT_API_KEY", agent.apiKey);
  console.log("created agent:", agentDid, "(apiKey stored to .env, shown once)");
} else {
  console.log("agent DID from .env:", agentDid);
}

// --- 3. fund agent 5 credits from own balance (guarded) ---
if (!env.AGENT_FUNDED) {
  await t3n.fundAgent(agentDid, toBaseUnits(5));
  saveEnv("AGENT_FUNDED", "1");
  console.log("funded agent with 5 credits");
} else {
  console.log("agent already funded, skip");
}

const bal = await t3n.getBalance();
console.log("developer balance:", JSON.stringify(bal));

// --- 4. verify listing ---
const orgData = createOrgDataClientFromSession(t3n, getNodeUrl());
const { agents } = await orgData.listAgents({ orgDid });
console.log("agents:", agents.map((a) => `${a.name} (${a.did})`).join(", "));
console.log("SETUP DONE");
