# Aegis Agent — privacy-preserving tenant screening on Terminal 3 (T3N)

An AI agent that screens rental tenants against a landlord's lease terms,
without ever seeing the tenant's personal data.

Tenant KYC records are sealed inside a **T3N enclave (TEE contract)**. The
agent can only ask the contract **yes/no questions** — it receives computed
booleans, never plaintext. Every call is signed by the agent's own
`did:t3n` identity, authorized by a scoped delegation, and written to an
immutable activity log.

## The demo in one line

```
{"answers":{"affordability":false,"employed":true,"id_valid_through_lease":true}}
```

A tenant who cannot afford the rent gets a **computed `false`**, not an
error. The agent learns "this tenant does not qualify" — it never learns
the income number behind that answer.

## What's in the repo

| Path | What it is |
|---|---|
| `aegis-contract/` | The TEE contract (Rust → `wasm32-wasip2`). `store` / `screen` / `forget`. Derived from the official `agent-vault-starter`. |
| `aegis-contract/tests/logic.rs` | 15 native unit tests: rule logic, date math, and **leakage guards** (answers must never contain plaintext values). |
| `my-t3n-app/` | TypeScript scripts driving the full lifecycle against T3N testnet via `@terminal3/t3n-sdk`. |

## Screening rules

The landlord side supplies lease terms with the question:

| Rule | Meaning |
|---|---|
| `affordability` | tenant net income ≥ `monthly_rent × income_ratio` (default 3) |
| `id_valid_through_lease` | national ID valid through the **whole lease term**, not just today |
| `kyc_recent` | KYC verified within a freshness window |
| `min_age` / `residency_in` / `nationality_in` | classic screening rules |
| `kyc_verified` / `employed` | status checks |
| `min_balance_cents` / `min_monthly_income_cents` / `account_open_min_months` | financial history checks |

Rules are tenant-side policy (in the stored `rules` blob); lease terms are
landlord-side input. The contract evaluates both and returns one boolean
per rule.

## Security properties demonstrated on testnet

1. **Data isolation** — plaintext PII only ever lives inside the enclave; the
   agent's call path never carries it.
2. **Least privilege** — the tenant delegates exactly one operation
   (`screen`) to the agent. A delegated `store` call is refused **HTTP 403
   at the platform layer**, before the contract runs.
3. **Computed refusals** — a failed screen returns `false` per rule, not an
   exception, so the agent cannot distinguish "rejected" from "error".
4. **Auditable** — the activity log records who acted, for whom, which
   operation, the result, and custom labels (e.g. `rules_asked=7`).

## Testnet facts

- Contract registered as `z:{tenantId}:aegis`, **contract_id 1268**
- Agent `Aegis Vault Checker` provisioned through an organisation, with its
  own key and credits (never the developer's)
- Full loop verified: `store → grant → screen (7/7 true) → screen-fail
  (computed false) → try-store (403) → activity log`

## Run it yourself

```bash
# 1. Claim a developer key at https://www.terminal3.io/claim-page (free credits)
# 2. Put it in .env as T3N_API_KEY=... (never commit this file)
cd my-t3n-app && npm install

# 3. Build + register the contract
source ../msvc_env.sh   # or any toolchain that can build wasm32-wasip2
cd ../aegis-contract && cargo test && cargo build --target wasm32-wasip2 --release

# 4. Lifecycle on testnet
cd ../my-t3n-app
npx tsx aegis.ts --register   # build wasm first
npx tsx aegis.ts --store      # tenant seals their record
npx tsx aegis.ts --grant      # tenant delegates `screen` to the agent
npx tsx aegis.ts --screen     # agent asks yes/no — booleans only
npx tsx aegis.ts --screen-fail# lease the tenant can't afford → computed false
npx tsx aegis.ts --try-store  # agent attempts a write → 403
npx tsx aegis.ts --log        # tamper-evident activity trail
```

## Credits

Contract skeleton derived from [Terminal-3/agent-vault-starter](https://github.com/Terminal-3/agent-vault-starter).
Built for the **Terminal 3 Agent Micro Grant** (DoraHacks).
