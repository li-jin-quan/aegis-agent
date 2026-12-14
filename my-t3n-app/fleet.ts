import fs from "node:fs";
import {
  T3nClient,
  setEnvironment,
  loadWasmComponent,
  resolveTrustAnchor,
  eth_get_address,
  metamask_sign,
  createEthAuthInput,
  getNodeUrl,
  getContractVersion,
  toBaseUnits,
  fanOutGrant,
  invoke,
  type BoundGrant,
} from "@terminal3/t3n-sdk";

setEnvironment("testnet");

const ROOT = new URL("../", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1");
const ENV_PATH = ROOT + ".env";

function loadEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of fs.readFileSync(ENV_PATH, "utf-8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}
function saveEnv(key: string, value: string) {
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
const AGENT_DID = env.AGENT_DID!;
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
const tenantId = tenantDid.slice("did:t3n:".length);
const contractName = `z:${tenantId}:aegis`;
const contractVersion = env.AEGIS_CONTRACT_VERSION || "0.1.0";
console.log("tenant:", tenantDid, "| contract:", contractName);

// The fleet: distinct landlord-side screening agents, one per pilot partner.
const FLEET = [
  { name: "Harborview Realty Screening Agent", envKey: "HARBORVIEW" },
  { name: "Metro Lettings Screening Agent", envKey: "METRO" },
  { name: "Sunnyvale Homes Screening Agent", envKey: "SUNNYVALE" },
];
const originalAgent = { name: "Aegis Vault Checker", envKey: "MAIN" };

type AgentEntry = { name: string; did: string; apiKey: string };

async function ensureAgent(entry: { name: string; envKey: string }): Promise<AgentEntry> {
  const didKey = `${entry.envKey}_AGENT_DID`;
  const keyKey = `${entry.envKey}_AGENT_API_KEY`;
  if (env[didKey] && env[keyKey]) {
    console.log(`reusing ${entry.name}: ${env[didKey]}`);
    return { name: entry.name, did: env[didKey], apiKey: env[keyKey] };
  }
  const agent = await t3n.createAgent(env.ORG_DID!, entry.name);
  saveEnv(didKey, agent.agentDid.value);
  saveEnv(keyKey, agent.apiKey);
  console.log(`created ${entry.name}: ${agent.agentDid.value} (key -> .env)`);
  return { name: entry.name, did: agent.agentDid.value, apiKey: agent.apiKey };
}

if (process.argv.includes("--provision")) {
  const entries: AgentEntry[] = [];
  for (const entry of FLEET) {
    const a = await ensureAgent(entry);
    entries.push(a);
    // fund 100 tokens each — enough for a real traffic run (T3 covers spend)
    await t3n.fundAgent(a.did, toBaseUnits(100));
    console.log(`funded ${a.name} with 100 tokens`);
  }
  const main = { name: originalAgent.name, did: AGENT_DID, apiKey: env.AGENT_API_KEY! };
  entries.push(main);
  saveEnv("FLEET_DIDS", entries.map((e) => e.did).join(","));
  console.log("fleet ready:", entries.length, "agents");
}

if (process.argv.includes("--grant")) {
  const dids = (env.FLEET_DIDS || "").split(",").filter(Boolean);
  for (const grantee of dids) {
    await t3n.updateMemberDelegation(
      fanOutGrant<BoundGrant>(
        { grantee, contract_id: contractName, scopes: [], allowed_hosts: [] },
        ["screen"],
      ),
    );
    console.log(`granted ${grantee} -> ${contractName}:screen`);
  }
}

// Landlord-side scenarios. Same sealed tenant record, different policies —
// some pass, some fail on a computed rule (never an error).
const SCENARIOS = [
  {
    agent: "HARBORVIEW",
    rules: { min_age: 21, residency_in: ["GB", "IE"], kyc_verified: true, employed: true },
    lease: { monthly_rent_cents: 95000, lease_end_on: "2027-09-30", kyc_max_age_days: 800 },
  },
  {
    agent: "METRO",
    rules: { employed: true, id_not_expired: true },
    lease: { monthly_rent_cents: 155000, lease_end_on: "2027-11-30" },
  },
  {
    agent: "SUNNYVALE",
    rules: { min_age: 18, employed: true, account_open_min_months: 6 },
    lease: { monthly_rent_cents: 75000, lease_end_on: "2027-06-30" },
  },
  // December campaign: wider policy mix so the dashboard shows
  // approvals AND computed refusals across every agent.
  {
    agent: "HARBORVIEW",
    rules: { min_age: 21, residency_in: ["GB", "IE"], kyc_verified: true, employed: true },
    lease: { monthly_rent_cents: 128000, lease_end_on: "2028-01-31", kyc_max_age_days: 800 },
  },
  {
    agent: "METRO",
    rules: { employed: true },
    lease: { monthly_rent_cents: 132000, lease_end_on: "2028-02-29" },
  },
  {
    agent: "SUNNYVALE",
    rules: { min_age: 18, employed: true, account_open_min_months: 3 },
    lease: { monthly_rent_cents: 68000, lease_end_on: "2027-12-31" },
  },
  {
    agent: "METRO",
    rules: { employed: true, id_not_expired: true, kyc_verified: true },
    lease: { monthly_rent_cents: 72000, lease_end_on: "2027-08-31" },
  },
];

async function runOne(agentEnvKey: string, scenario: (typeof SCENARIOS)[number]) {
  const apiKey = env[`${agentEnvKey}_AGENT_API_KEY`]!;
  const result = await invoke({
    baseUrl: getNodeUrl(),
    apiKey,
    request: {
      contract_id: contractName,
      contract_version: contractVersion,
      function_name: "screen",
      pii_did: tenantDid,
      input: { rules: scenario.rules, lease: scenario.lease },
    },
  });
  const answers = (result as { answers: Record<string, boolean> }).answers;
  const pass = Object.values(answers).every(Boolean);
  console.log(`${agentEnvKey.padEnd(10)} pass=${pass}  ${JSON.stringify(answers)}`);
  return pass;
}

if (process.argv.includes("--run")) {
  const rounds = Number(process.argv[process.argv.indexOf("--run") + 1] || 1);
  for (let r = 1; r <= rounds; r++) {
    console.log(`--- round ${r} ---`);
    for (const sc of SCENARIOS) {
      await runOne(sc.agent, sc);
    }
    // main agent re-runs the canonical demo question
    const apiKey = env.AGENT_API_KEY!;
    const result = await invoke({
      baseUrl: getNodeUrl(),
      apiKey,
      request: {
        contract_id: contractName,
        contract_version: contractVersion,
        function_name: "screen",
        pii_did: tenantDid,
        input: {
          rules: { min_age: 18, residency_in: ["GB", "IE"], kyc_verified: true, employed: true },
          lease: { monthly_rent_cents: 120000, lease_end_on: "2027-11-30", kyc_max_age_days: 800 },
        },
      },
    });
    const answers = (result as { answers: Record<string, boolean> }).answers;
    console.log(`MAIN       pass=${Object.values(answers).every(Boolean)}  ${JSON.stringify(answers)}`);
  }
}

console.log("FLEET STEP DONE");
