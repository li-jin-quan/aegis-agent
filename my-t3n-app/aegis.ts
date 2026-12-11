import fs from "node:fs";
import {
  T3nClient,
  TenantClient,
  setEnvironment,
  loadWasmComponent,
  resolveTrustAnchor,
  eth_get_address,
  metamask_sign,
  createEthAuthInput,
  getNodeUrl,
  getContractVersion,
  fanOutGrant,
  invoke,
  type BoundGrant,
} from "@terminal3/t3n-sdk";
import { readFile } from "fs/promises";

setEnvironment("testnet");

const ROOT = new URL("../", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1");
const ENV_PATH = ROOT + ".env";

function loadEnv() {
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
const AGENT_API_KEY = env.AGENT_API_KEY!;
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
console.log("tenant DID:", tenantDid);

const tenant = new TenantClient({
  t3n,
  baseUrl: getNodeUrl(),
  tenantDid,
});
await tenant.tenant.me();
console.log("TenantClient ready.");

const tenantId = tenantDid.slice("did:t3n:".length);
const CONTRACT_TAIL = "aegis";
const MAP_TAIL = "tenants";
const CONTRACT_VERSION = "0.1.0";
const contractName = `z:${tenantId}:${CONTRACT_TAIL}`;
const WASM_PATH = ROOT + "aegis-contract/target/wasm32-wasip2/release/aegis_screen.wasm";
let contractVersion: string | undefined;
try {
  contractVersion = await getContractVersion(getNodeUrl(), contractName);
  console.log("contract version on node:", contractVersion);
} catch {
  console.log("contract not registered yet (first run)");
}

if (process.argv.includes("--register")) {
  let contractId: number | undefined;
  try {
    const result = await tenant.contracts.register({
      tail: CONTRACT_TAIL,
      version: CONTRACT_VERSION,
      wasm: await readFile(WASM_PATH),
    });
    contractId = result.contract_id;
    console.log(`registered ${contractName} as contract id ${contractId}`);
    saveEnv("AEGIS_CONTRACT_ID", String(contractId));
  } catch (err) {
    if (!/not higher than current version/i.test(String((err as Error).message))) throw err;
    contractId = Number(env.AEGIS_CONTRACT_ID);
    console.log(`${CONTRACT_VERSION} already registered; using saved contract id ${contractId}`);
  }
  if (contractId !== undefined) {
    const acl = { writers: { only: [contractId] }, readers: { only: [contractId] } };
    try {
      await tenant.maps.create({ tail: MAP_TAIL, visibility: "private", ...acl });
      console.log(`created map z:${tenantId}:${MAP_TAIL} for contract id ${contractId}`);
    } catch (err) {
      if (!/already.?exists/i.test(String((err as Error).message))) throw err;
      await tenant.maps.update(MAP_TAIL, acl);
      console.log(`map existed — ACL moved to contract id ${contractId}`);
    }
  }
}

if (process.argv.includes("--store")) {
  const tenant_record = JSON.parse(await readFile(ROOT + "my-t3n-app/customer.json", "utf8"));
  const stored = await t3n.executeAndDecode({
    contract_id: contractName,
    contract_version: contractVersion,
    function_name: "store",
    input: tenant_record,
  });
  console.log("store:", stored);
}

if (process.argv.includes("--grant")) {
  await t3n.updateMemberDelegation(
    fanOutGrant<BoundGrant>(
      {
        grantee: AGENT_DID,
        contract_id: contractName,
        scopes: [],
        allowed_hosts: [],
      },
      ["screen"],
    ),
  );
  console.log(`granted ${AGENT_DID} → ${contractName}:screen`);
}

if (process.argv.includes("--screen")) {
  const result = await invoke({
    baseUrl: getNodeUrl(),
    apiKey: AGENT_API_KEY,
    request: {
      contract_id: contractName,
      contract_version: contractVersion,
      function_name: "screen",
      pii_did: tenantDid,
      input: {
        rules: {
          min_age: 18,
          residency_in: ["GB", "IE"],
          kyc_verified: true,
          employed: true,
        },
        lease: {
          monthly_rent_cents: 120000,
          lease_end_on: "2027-11-30",
          kyc_max_age_days: 800,
        },
      },
    },
  });
  console.log("screen:", JSON.stringify(result));
}

if (process.argv.includes("--screen-fail")) {
  // Same tenant, rent beyond their means -> must come back false, not error.
  const result = await invoke({
    baseUrl: getNodeUrl(),
    apiKey: AGENT_API_KEY,
    request: {
      contract_id: contractName,
      contract_version: contractVersion,
      function_name: "screen",
      pii_did: tenantDid,
      input: {
        rules: { employed: true },
        lease: {
          monthly_rent_cents: 130000,
          lease_end_on: "2027-11-30",
        },
      },
    },
  });
  console.log("screen-fail:", JSON.stringify(result));
}

if (process.argv.includes("--try-store")) {
  try {
    await invoke({
      baseUrl: getNodeUrl(),
      apiKey: AGENT_API_KEY,
      request: {
        contract_id: contractName,
        contract_version: contractVersion,
        function_name: "store",
        pii_did: tenantDid,
        input: {},
      },
    });
    console.log("unexpected: store succeeded");
  } catch (err) {
    console.log("store refused, as expected:", (err as Error).message);
  }
}

if (process.argv.includes("--log")) {
  const page = await t3n.getActivityLog({ limit: 20, custom: { aegis_op: "screen" } });
  for (const e of page.entries) {
    console.log(e.caller_type, e.actor, "for", e.on_behalf_of, e.function, e.outcome, e.custom);
  }
}

console.log("AEGIS STEP DONE");
