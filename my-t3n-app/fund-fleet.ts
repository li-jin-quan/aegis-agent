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
} from "@terminal3/t3n-sdk";

setEnvironment("testnet");

const ROOT = new URL("../", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1");
const env: Record<string, string> = {};
for (const line of fs.readFileSync(ROOT + ".env", "utf-8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2];
}

const T3N_API_KEY = process.env.T3N_API_KEY!;
const wasmComponent = await loadWasmComponent();
const address = eth_get_address(T3N_API_KEY);

const t3n = new T3nClient({
  trustAnchor: await resolveTrustAnchor("testnet"),
  wasmComponent,
  handlers: { EthSign: metamask_sign(address, undefined, T3N_API_KEY) },
});
await t3n.handshake();
await t3n.authenticate(createEthAuthInput(address));

const amount = toBaseUnits(Number(process.argv[2] ?? 100));
const dids = [env.AGENT_DID!, ...(env.FLEET_DIDS || "").split(",").filter(Boolean)];
const unique = [...new Set(dids)];
for (const did of unique) {
  await t3n.fundAgent(did, amount);
  console.log(`funded ${did}`);
}
console.log("FUND-FLEET DONE");
