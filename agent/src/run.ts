import { spawnSync } from "node:child_process";

// Reads a required environment variable and fails fast if it is missing.
function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

// Target x402 endpoint; note that template interpolation turns an unset API_URL into "undefined/api/v1/market-data" (truthy),
// so the `||` fallback only triggers if API_URL is explicitly empty "".
const API_URL = `${process.env.API_URL}/api/v1/market-data` || "http://localhost:4020/api/v1/market-data";
const CONTRACT_ID = requireEnv("AGENT_POLICY_CONTRACT_ID");
const AGENT_ACCOUNT = process.env.AGENT_ACCOUNT ?? "agent";
const RPC_URL = process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org";
const PASSPHRASE = requireEnv("STELLAR_NETWORK_PASSPHRASE");
const BURST_MODE = process.argv.includes("--burst"); // Runs 5 requests instead of 1 when passed.

// Payment challenge payload returned by the server on HTTP 402.
interface Challenge {
  recipient: string;
  amountStroops: string;
  nonceHex: string;
}

// Calls the Stellar CLI to invoke `pay()` on the Soroban policy contract and returns the tx hash.
function invokePay(recipient: string, amountStroops: string, nonceHex: string): string {
  const args = [
    "contract",
    "invoke",
    "--id",
    CONTRACT_ID,
    "--source-account",
    AGENT_ACCOUNT,
    "--rpc-url",
    RPC_URL,
    "--network-passphrase",
    PASSPHRASE,
    "--",
    "pay",
    "--agent",
    AGENT_ACCOUNT,
    "--to",
    recipient,
    "--amount",
    amountStroops,
    "--nonce",
    nonceHex,
  ];

  // Run `stellar` synchronously and merge stdout/stderr for error reporting and hash parsing.
  const res = spawnSync("stellar", args, { encoding: "utf8" });
  const combined = `${res.stdout ?? ""}\n${res.stderr ?? ""}`;

  if (res.status !== 0) {
    throw new Error(`stellar exited with ${res.status}:\n${combined}`);
  }

  // Extract the 64-hex transaction hash from either a Stellar Expert URL or raw CLI output.
  const match =
    combined.match(/\/tx\/([0-9a-f]{64})/i) ?? combined.match(/\b([0-9a-f]{64})\b/i);
  if (!match) {
    throw new Error(`Could not parse tx hash from stellar output:\n${combined}`);
  }
  return match[1];
}

// Sends a request to the x402 endpoint, optionally attaching payment proof headers.
async function callProtectedApi(txHash?: string, nonceHex?: string) {
  const headers: Record<string, string> = {};
  if (txHash && nonceHex) {
    headers["x-payment-tx"] = txHash;
    headers["x-payment-nonce"] = nonceHex;
  }
  return fetch(API_URL, { headers });
}

// Runs the autonomous agent loop: request -> 402 challenge -> on-chain pay() -> retry with proof.
async function main() {
  const iterations = BURST_MODE ? 5 : 1;

  for (let i = 1; i <= iterations; i++) {
    console.log(`\n--- Request #${i} ---`);

    // Step 1: Ask for market data without payment to receive a 402 challenge.
    const initial = await callProtectedApi();

    if (initial.status !== 402) {
      console.log("Unexpected status:", initial.status, await initial.text());
      return;
    }

    const challenge = (await initial.json()) as Challenge;
    console.log(`Received 402: pay ${challenge.amountStroops} stroops to ${challenge.recipient}`);

    try {
      // Step 2: Settle payment on-chain via the policy contract.
      const txHash = invokePay(challenge.recipient, challenge.amountStroops, challenge.nonceHex);
      console.log(`Paid on-chain: https://stellar.expert/testnet/tx/${txHash}`);

      // Step 3: Retry the API call with the tx hash and nonce to unlock the 200 payload.
      const paidRes = await callProtectedApi(txHash, challenge.nonceHex);
      console.log(`API response (${paidRes.status}):`, await paidRes.json());
    } catch (err) {
      // Policy violations (e.g., overspend #7 or revoked #5) abort the burst loop.
      console.error("Contract rejected payment (expected during overspend/revocation demo):");
      console.error(err instanceof Error ? err.message : String(err));
      break;
    }
  }
}

// Entrypoint guard for unhandled async failures.
main().catch((err) => {
  console.error(err);
  process.exit(1);
});