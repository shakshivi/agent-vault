import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import { rpc } from "@stellar/stellar-sdk";

type AuditEvent =
  | "challenge_402"
  | "verified_200"
  | "replay_409"
  | "invalid_400"
  | "rpc_error_502";

interface AuditEntry {
  id: string;
  timestamp: string;
  status: number;
  event: AuditEvent;
  nonceHex: string;
  txHash?: string;
  amountStroops?: string;
  recipient?: string;
  detail?: string;
}

interface PersistedAuditState {
  usedTxHashes: string[];
  auditLog: AuditEntry[];
}

const PORT = Number(process.env.PORT ?? 4020);
const RPC_URL =
  process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org";
const CONTRACT_ID = process.env.AGENT_POLICY_CONTRACT_ID ?? "";
const ASSET_CONTRACT_ID = process.env.ASSET_CONTRACT_ID ?? "";
const RECIPIENT = process.env.RECIPIENT_PUBLIC_KEY ?? "";
const AGENT_ACCOUNT = process.env.AGENT_ACCOUNT ?? "agent";
const PRICE_STROOPS = process.env.API_PRICE_STROOPS ?? "1000000";
const ALLOWED_ORIGIN = process.env.WEB_ORIGIN ?? "http://localhost:3000";

const DATA_DIR = path.resolve(process.cwd(), "data");
const AUDIT_FILE = path.join(DATA_DIR, "audit.json");

const server = new rpc.Server(RPC_URL);
const usedTxHashes = new Set<string>();
const pendingChallenges = new Map<
  string,
  { amount: string; recipient: string; expiresAt: number }
>();
const auditLog: AuditEntry[] = [];

function loadPersistedState(): void {
  try {
    if (!fs.existsSync(AUDIT_FILE)) return;
    const raw = fs.readFileSync(AUDIT_FILE, "utf8");
    const parsed = JSON.parse(raw) as Partial<PersistedAuditState>;
    if (Array.isArray(parsed.usedTxHashes)) {
      for (const h of parsed.usedTxHashes) {
        if (typeof h === "string") usedTxHashes.add(h);
      }
    }
    if (Array.isArray(parsed.auditLog)) {
      auditLog.push(...parsed.auditLog.slice(0, 200));
    }
  } catch (err) {
    console.warn("Could not load persisted audit state:", err);
  }
}

function persistState(): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmpFile = `${AUDIT_FILE}.tmp`;
    const payload: PersistedAuditState = {
      usedTxHashes: Array.from(usedTxHashes),
      auditLog: auditLog.slice(0, 200),
    };
    fs.writeFileSync(tmpFile, JSON.stringify(payload, null, 2), "utf8");
    fs.renameSync(tmpFile, AUDIT_FILE);
  } catch (err) {
    console.warn("Could not persist audit state:", err);
  }
}

loadPersistedState();

function recordAudit(entry: Omit<AuditEntry, "id" | "timestamp">): void {
  auditLog.unshift({
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    ...entry,
  });
  if (auditLog.length > 200) {
    auditLog.length = 200;
  }
  persistState();
}

const app = express();

app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Access-Control-Allow-Origin", ALLOWED_ORIGIN);
  res.setHeader("Access-Control-Allow-Methods", "GET,OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type,x-payment-tx,x-payment-nonce"
  );
  if (req.method === "OPTIONS") {
    res.sendStatus(204);
    return;
  }
  next();
});

app.get("/api/v1/audit", (_req: Request, res: Response) => {
  res.json({
    network: "testnet",
    contractId: CONTRACT_ID,
    assetContractId: ASSET_CONTRACT_ID,
    recipient: RECIPIENT,
    agentAccount: AGENT_ACCOUNT,
    priceStroops: PRICE_STROOPS,
    totalVerifiedPayments: usedTxHashes.size,
    totalPaidStroops: String(BigInt(usedTxHashes.size) * BigInt(PRICE_STROOPS)),
    entries: auditLog.slice(0, 50),
  });
});

app.get("/api/v1/market-data", async (req: Request, res: Response) => {
  const txHash = req.header("x-payment-tx")?.trim();
  const nonce = req.header("x-payment-nonce")?.trim();

  if (!txHash || !nonce) {
    const challengeNonce = crypto.randomBytes(32).toString("hex");
    pendingChallenges.set(challengeNonce, {
      amount: PRICE_STROOPS,
      recipient: RECIPIENT,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });

    recordAudit({
      status: 402,
      event: "challenge_402",
      nonceHex: challengeNonce,
      amountStroops: PRICE_STROOPS,
      recipient: RECIPIENT,
    });

    res.status(402).json({
      protocol: "x402",
      version: "1",
      network: "testnet",
      contractId: CONTRACT_ID,
      assetContractId: ASSET_CONTRACT_ID,
      recipient: RECIPIENT,
      amountStroops: PRICE_STROOPS,
      nonceHex: challengeNonce,
    });
    return;
  }

  if (usedTxHashes.has(txHash)) {
    recordAudit({
      status: 409,
      event: "replay_409",
      nonceHex: nonce,
      txHash,
      detail: "Payment transaction hash already used",
    });
    res.status(409).json({ error: "Payment transaction hash already used" });
    return;
  }

  const challenge = pendingChallenges.get(nonce);
  if (!challenge || challenge.expiresAt < Date.now()) {
    recordAudit({
      status: 400,
      event: "invalid_400",
      nonceHex: nonce,
      txHash,
      detail: "Missing or expired payment nonce",
    });
    res.status(400).json({ error: "Missing or expired payment nonce" });
    return;
  }

  try {
    const tx = await server.getTransaction(txHash);
    if (tx.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
      recordAudit({
        status: 402,
        event: "challenge_402",
        nonceHex: nonce,
        txHash,
        detail: `Status: ${tx.status}`,
      });
      res.status(402).json({
        error: "Payment transaction not confirmed as SUCCESS",
        status: tx.status,
      });
      return;
    }

    usedTxHashes.add(txHash);
    pendingChallenges.delete(nonce);

    recordAudit({
      status: 200,
      event: "verified_200",
      nonceHex: nonce,
      txHash,
      amountStroops: challenge.amount,
      recipient: challenge.recipient,
    });

    res.status(200).json({
      symbol: "XLM/USD",
      price: "0.42",
      verifiedTxHash: txHash,
      settledVia: CONTRACT_ID,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    recordAudit({
      status: 502,
      event: "rpc_error_502",
      nonceHex: nonce,
      txHash,
      detail,
    });
    res.status(502).json({
      error: "Failed to verify transaction via Stellar RPC",
      detail,
    });
  }
});

app.listen(PORT, () => {
  console.log(`x402 API server listening on http://localhost:${PORT}`);
});