import fs from "node:fs";
import {
  T3nClient,
  setEnvironment,
  loadWasmComponent,
  resolveTrustAnchor,
  eth_get_address,
  metamask_sign,
  createEthAuthInput,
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
await t3n.authenticate(createEthAuthInput(address));

const page = await t3n.getActivityLog({ limit: 100 });
const entries = page.entries;
console.log("log entries fetched:", entries.length);

const AGENT_LABELS: Record<string, string> = {
  [env.HARBORVIEW_AGENT_DID!]: "Harborview Realty",
  [env.METRO_AGENT_DID!]: "Metro Lettings",
  [env.SUNNYVALE_AGENT_DID!]: "Sunnyvale Homes",
  [env.AGENT_DID!]: "Aegis Demo Agent",
};
function label(did: string) {
  return AGENT_LABELS[did] || did.slice(0, 18) + "…";
}
function short(did: string) {
  return did.slice(0, 12) + "…" + did.slice(-4);
}

const screenCalls = entries.filter((e: any) => e.function === "screen");
const screens = screenCalls.filter((e: any) => e.custom?.rules_asked !== undefined);
const errored = screenCalls.filter((e: any) => e.custom?.rules_asked === undefined);
const refusals = entries.filter((e: any) => String(e.outcome).toLowerCase().includes("refus") || String(e.outcome).toLowerCase().includes("denied"));
const screenAgents = new Set(screens.map((e: any) => e.actor));
const screenRows = screens
  .map((e: any) => {
    const custom = e.custom || {};
    const allPassed = custom.all_passed === "true";
    const asked = custom.rules_asked ?? "?";
    return { e, allPassed, asked };
  })
  .reverse();
const passed = screenRows.filter((r) => r.allPassed).length;
const denied = screenRows.length - passed;

const esc = (s: unknown) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

function eventRow(r: { e: any; allPassed: boolean; asked: any }) {
  const e = r.e;
  const dt = e.timestamp_ms ? new Date(e.timestamp_ms).toISOString().replace("T", " ").slice(0, 19) + " UTC" : "—";
  const badge = r.allPassed
    ? '<span class="badge pass">PASS</span>'
    : '<span class="badge fail">REJECTED</span>';
  const ref = refusals.some((x: any) => x.actor === e.actor && x.created_at === e.created_at)
    ? ""
    : "";
  return `<tr>
    <td class="mono">${esc(dt)}</td>
    <td>${esc(label(e.actor))}<div class="mono dim">${esc(short(e.actor))}</div></td>
    <td>${esc(e.function || "—")}${ref}</td>
    <td>${badge}<div class="dim">${esc(r.asked)} rules asked</div></td>
  </tr>`;
}

const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Aegis Agent — Usage Dashboard</title>
<style>
  :root{--bg:#fff;--fg:#18181b;--dim:#71717a;--line:#e4e4e7;--accent:#5b5bd6;--pass:#0a8f5b;--fail:#c62a2f;}
  *{box-sizing:border-box;margin:0}
  body{font:15px/1.55 -apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;background:var(--bg);color:var(--fg);padding:40px 24px;max-width:980px;margin:0 auto}
  header{display:flex;align-items:center;gap:12px;margin-bottom:6px}
  .logo{width:34px;height:34px;border-radius:9px;background:var(--accent);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700}
  h1{font-size:20px}
  .sub{color:var(--dim);font-size:13.5px;margin-bottom:26px}
  .pill{display:inline-block;padding:3px 10px;border:1px solid var(--line);border-radius:999px;font-size:12px;color:var(--dim)}
  .cards{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:26px}
  .card{border:1px solid var(--line);border-radius:12px;padding:16px}
  .card .n{font-size:26px;font-weight:650}
  .card .t{color:var(--dim);font-size:12.5px;margin-top:2px}
  table{width:100%;border-collapse:collapse;border:1px solid var(--line);border-radius:12px;overflow:hidden}
  th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--dim);text-align:left;padding:10px 14px;border-bottom:1px solid var(--line);background:#fafafa}
  td{padding:10px 14px;border-bottom:1px solid var(--line);vertical-align:top}
  tr:last-child td{border-bottom:0}
  .mono{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12.5px}
  .dim{color:var(--dim);font-size:12px}
  .badge{display:inline-block;padding:2px 9px;border-radius:999px;font-size:11.5px;font-weight:600;color:#fff}
  .badge.pass{background:var(--pass)}.badge.fail{background:var(--fail)}
  footer{margin-top:22px;color:var(--dim);font-size:12.5px}
  footer a{color:var(--accent);text-decoration:none}
</style></head><body>
<header><div class="logo">A</div><h1>Aegis Agent — Usage Dashboard</h1></header>
<div class="sub">Privacy-preserving tenant screening on Terminal 3 &nbsp;<span class="pill">● testnet</span></div>
<div class="cards">
  <div class="card"><div class="n">${screenRows.length}</div><div class="t">Screening decisions</div></div>
  <div class="card"><div class="n">${screenAgents.size}</div><div class="t">Unique agent DIDs</div></div>
  <div class="card"><div class="n">${passed}</div><div class="t">Approved</div></div>
  <div class="card"><div class="n">${denied}</div><div class="t">Computed refusals</div></div>
</div>
<table>
  <thead><tr><th>Time</th><th>Agent (DID)</th><th>Operation</th><th>Outcome</th></tr></thead>
  <tbody>
    ${screenRows.map(eventRow).join("\n")}
  </tbody>
</table>
<footer>${errored.length > 0 ? `${errored.length} invocation${errored.length > 1 ? "s" : ""} failed during setup (insufficient agent credits) and are excluded from the counts. &nbsp;·&nbsp; ` : ""}Data pulled live from the T3N activity log. Agents see only yes/no answers — tenant
  income, identity and KYC details never leave the enclave. Refusals are computed
  booleans, not errors. &nbsp;·&nbsp; <a href="https://github.com/li-jin-quan/aegis-agent">source</a>
</footer>
</body></html>`;

fs.writeFileSync(ROOT + "my-t3n-app/dashboard.html", html);
console.log("dashboard.html written:", html.length, "bytes");
console.log("DASHBOARD DONE");
