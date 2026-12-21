import { spawnSync } from "node:child_process";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

const API_URL = process.env.API_URL ?? "http://localhost:4020/api/v1/market-data";
const CONTRACT_ID = requireEnv("AGENT_POLICY_CONTRACT_ID");
const AGENT_ACCOUNT = process.env.AGENT_ACCOUNT ?? "agent";
const RPC_URL = process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org";
const PASSPHRASE = requireEnv("STELLAR_NETWORK_PASSPHRASE");
const BURST_MODE = process.argv.includes("--burst");

interface Challenge {
  recipient: string;
  amountStroops: string;
  nonceHex: string;
}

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

  const res = spawnSync("stellar", args, { encoding: "utf8" });
  const combined = `${res.stdout ?? ""}\n${res.stderr ?? ""}`;

  if (res.status !== 0) {
    throw new Error(`stellar exited with ${res.status}:\n${combined}`);
  }

  const match =
    combined.match(/\/tx\/([0-9a-f]{64})/i) ?? combined.match(/\b([0-9a-f]{64})\b/i);
  if (!match) {
    throw new Error(`Could not parse tx hash from stellar output:\n${combined}`);
  }
  return match[1];
}

async function callProtectedApi(txHash?: string, nonceHex?: string) {
  const headers: Record<string, string> = {};
  if (txHash && nonceHex) {
    headers["x-payment-tx"] = txHash;
    headers["x-payment-nonce"] = nonceHex;
  }
  return fetch(API_URL, { headers });
}

async function main() {
  const iterations = BURST_MODE ? 5 : 1;

  for (let i = 1; i <= iterations; i++) {
    console.log(`\n--- Request #${i} ---`);
    const initial = await callProtectedApi();

    if (initial.status !== 402) {
      console.log("Unexpected status:", initial.status, await initial.text());
      return;
    }

    const challenge = (await initial.json()) as Challenge;
    console.log(`Received 402: pay ${challenge.amountStroops} stroops to ${challenge.recipient}`);

    try {
      const txHash = invokePay(challenge.recipient, challenge.amountStroops, challenge.nonceHex);
      console.log(`Paid on-chain: https://stellar.expert/testnet/tx/${txHash}`);

      const paidRes = await callProtectedApi(txHash, challenge.nonceHex);
      console.log(`API response (${paidRes.status}):`, await paidRes.json());
    } catch (err) {
      console.error("Contract rejected payment (expected during overspend/revocation demo):");
      console.error(err instanceof Error ? err.message : String(err));
      break;
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
