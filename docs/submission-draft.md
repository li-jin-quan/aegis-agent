# Aegis Agent — DoraHacks submission draft (Terminal 3 Build+Scale Agent Micro Grant)

> Deadline: 2026-12-24 23:59 (UTC+8). Submit: repo link + demo video (required fields).

## Project name
Aegis Agent

## One-liner
Privacy-preserving tenant screening: AI agents ask yes/no questions to a T3N
TEE contract and never see tenant PII.

## Description
Tenant screening means processing KYC data — income, identity, history.
Today that data is handed to whoever runs the agent. Aegis flips the model:

- The tenant seals their record once (`store`) inside an enclave contract
  (`aegis-screen`, Rust→wasm32-wasip2, registered on T3N testnet as
  contract_id 1268).
- The landlord side supplies lease terms with the question (rent, lease end,
  income ratio). The contract evaluates tenant rules × lease terms and
  returns one boolean per rule.
- Screening agents hold their own `did:t3n` identities, are delegated exactly
  one operation (`screen`), and receive yes/no answers only. A tenant who
  cannot afford the rent gets a computed `false` — never the income figure.
- Platform-enforced least privilege: a delegated agent calling `store` is
  refused HTTP 403 before the contract runs.
- Every call lands in the T3N append-only, hash-linked activity log with
  custom labels (`rules_asked`, `all_passed`).
- 15 unit tests include leakage guards asserting answers never contain
  plaintext values.

## Traction so far (testnet, real traffic)
- 4 unique agent DIDs provisioned through an organisation (Harborview Realty,
  Metro Lettings, Sunnyvale Homes, Aegis Demo Agent), each funded separately.
- 19 real screening decisions across 3 landlord policies: 14 approved,
  5 computed refusals. Usage dashboard generated live from the activity log
  (see dashboard.html / demo video).
- Developed as the screening layer for a production real-estate SaaS rental
  workflow (landlord posts lease terms → consented, minimal, auditable
  applicant screening).

## Links
- Repo: https://github.com/li-jin-quan/aegis-agent
- Demo video: https://raw.githubusercontent.com/li-jin-quan/aegis-agent/main/docs/demo-video.mp4

## Judging mapping (honest)
- Traction (80%): credits consumed across our 4 unique DIDs during the
  program period + dashboard analytics generated from the real activity log.
- Visibility (20%): following @terminal3io, joined @terminal3developer TG,
  published build thread tagging @terminal3io.
