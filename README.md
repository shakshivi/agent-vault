# AgentVault — Autonomous AI Agent Escrow & x402 Policy Gateway

AgentVault pairs an **x402 HTTP payment gateway** with **on-chain Soroban policy enforcement** on Stellar Testnet so autonomous agents can pay for APIs while owners retain hard spending caps, expiry windows, and an instant kill-switch.

## Architecture

- `contracts/` — Rust/Soroban policy vault enforcing `set_policy`, `revoke_policy`, and `pay` (`Error(Contract, #7)` on overspend, `Error(Contract, #5)` when revoked/disabled).
- `server/` — Node.js/Express x402 API gateway (`/api/v1/market-data`), Stellar RPC settlement verifier, replay protection, JSON-backed audit persistence, and `/api/v1/audit`.
- `agent/` — TypeScript autonomous runner that handles `402` challenges, invokes Soroban `pay()`, retries with payment headers, and supports `--burst` runs.
- `web/` — Next.js App Router audit dashboard polling `/api/v1/audit` with live settlement links and copyable CLI policy controls.

## Stellar Testnet Deployment

- **Network:** Testnet (`Test SDF Network ; September 2015`)
- **Policy Contract ID:** `CC4G4P4OZFMUZPW2T6LQGX47KZ5NFHV4NP6XGMUE4TFXD3V4XETL2CHR`
- **Asset Contract ID (XLM SAC):** `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`
- **Recipient Account:** `GB4BNLAQ36FGZPAUN324OZ23Q4XQXX572NCDRLG5XCHDRZD5FWCTYXHS`
- **Agent Account Label:** `agent` (`GA6QJSSPJLBNDSBUYCYZ6EP3NIK6INBFEE4FTFEJLZQO7CAV2...`)

## Verified Testnet Proof

- **Happy-path x402 → Soroban `pay()` → `200 OK`:** Verified across single and `--burst` runs (e.g., tx `85cbcd59f88a...` reflected on the audit dashboard).
- **Daily-cap / overspend enforcement:** Rejected during simulation with `HostError: Error(Contract, #7)`.
- **Kill-switch revocation:** `revoke_policy` tx `368ce2ed34b2d1f9758b8fde195a80af5c85bc98922daa679297cab48c86cb` (after re-enabling via `f697b7a7ef9d102c5d183e2000041bfb5f0edeefd0c2041cc0beefc3e6cc6e7d`), followed by `HostError: Error(Contract, #5)` on subsequent `pay()` attempts.

## Environment Setup

Create a root `.env` (do not commit secrets; keep `.env` in `.gitignore`):

```env
STELLAR_RPC_URL=[https://soroban-testnet.stellar.org](https://soroban-testnet.stellar.org)
STELLAR_NETWORK_PASSPHRASE=Test SDF Network ; September 2015
AGENT_POLICY_CONTRACT_ID=CC4G4P4OZFMUZPW2T6LQGX47KZ5NFHV4NP6XGMUE4TFXD3V4XETL2CHR
ASSET_CONTRACT_ID=CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC
RECIPIENT_PUBLIC_KEY=GB4BNLAQ36FGZPAUN324OZ23Q4XQXX572NCDRLG5XCHDRZD5FWCTYXHS
AGENT_ACCOUNT=agent
API_PRICE_STROOPS=1000000
WEB_ORIGIN=http://localhost:3000
PORT=4020