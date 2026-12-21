"use client";

import { useEffect, useMemo, useState } from "react";

interface AuditEntry {
  id: string;
  timestamp: string;
  status: number;
  event: "challenge_402" | "verified_200" | "replay_409" | "invalid_400" | "rpc_error_502";
  nonceHex: string;
  txHash?: string;
  amountStroops?: string;
  recipient?: string;
  detail?: string;
}

interface AuditSnapshot {
  network: string;
  contractId: string;
  assetContractId: string;
  recipient: string;
  agentAccount: string;
  priceStroops: string;
  totalVerifiedPayments: number;
  totalPaidStroops: string;
  entries: AuditEntry[];
}

const SERVER_URL =
  process.env.NEXT_PUBLIC_SERVER_URL ?? "http://localhost:4020";

export default function AuditDashboardPage() {
  const [data, setData] = useState<AuditSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const [agentAddress, setAgentAddress] = useState<string>("<AGENT_PUBLIC_KEY>");

  async function loadAudit() {
    try {
      const res = await fetch(`${SERVER_URL}/api/v1/audit`, { cache: "no-store" });
      if (!res.ok) {
        throw new Error(`Audit endpoint returned ${res.status}`);
      }
      const json = (await res.json()) as AuditSnapshot;
      setData(json);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  useEffect(() => {
    loadAudit();
    const timer = setInterval(loadAudit, 3000);
    return () => clearInterval(timer);
  }, []);

  const commands = useMemo(() => {
    const contractId = data?.contractId ?? "<AGENT_POLICY_CONTRACT_ID>";
    const revoke = `stellar contract invoke --id ${contractId} --source-account owner --rpc-url https://soroban-testnet.stellar.org --network-passphrase "Test SDF Network ; September 2015" -- revoke_policy --agent ${agentAddress}`;
    const restore = `stellar contract invoke --id ${contractId} --source-account owner --rpc-url https://soroban-testnet.stellar.org --network-passphrase "Test SDF Network ; September 2015" -- set_policy --agent ${agentAddress} --daily_limit 10000000 --expiry_ts 1800000000`;
    return { revoke, restore };
  }, [data?.contractId, agentAddress]);

  async function copyText(label: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedCmd(label);
    setTimeout(() => setCopiedCmd(null), 1500);
  }

  return (
    <main style={{ maxWidth: 980, margin: "0 auto", padding: "32px 20px" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 16, flexWrap: "wrap" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 28 }}>AgentVault Audit Dashboard</h1>
          <p style={{ margin: "6px 0 0", color: "#9ca3af" }}>
            Live x402 payment settlements &amp; Soroban policy controls
          </p>
        </div>
        <button
          onClick={loadAudit}
          style={{
            padding: "8px 14px",
            borderRadius: 8,
            border: "1px solid #374151",
            background: "#111827",
            color: "#f9fafb",
            cursor: "pointer",
          }}
        >
          Refresh now
        </button>
      </header>

      {error && (
        <div style={{ marginTop: 16, padding: 12, borderRadius: 8, background: "#450a0a", border: "1px solid #991b1b" }}>
          Could not reach audit feed ({SERVER_URL}): {error}
        </div>
      )}

      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 12, marginTop: 20 }}>
        <div style={{ padding: 16, borderRadius: 12, background: "#111827", border: "1px solid #1f2937" }}>
          <div style={{ color: "#9ca3af", fontSize: 12 }}>Verified Settlements</div>
          <div style={{ fontSize: 26, fontWeight: 700, marginTop: 4 }}>
            {data?.totalVerifiedPayments ?? 0}
          </div>
        </div>
        <div style={{ padding: 16, borderRadius: 12, background: "#111827", border: "1px solid #1f2937" }}>
          <div style={{ color: "#9ca3af", fontSize: 12 }}>Total Paid (Stroops)</div>
          <div style={{ fontSize: 26, fontWeight: 700, marginTop: 4 }}>
            {data?.totalPaidStroops ?? "0"}
          </div>
        </div>
        <div style={{ padding: 16, borderRadius: 12, background: "#111827", border: "1px solid #1f2937" }}>
          <div style={{ color: "#9ca3af", fontSize: 12 }}>API Price / Call</div>
          <div style={{ fontSize: 26, fontWeight: 700, marginTop: 4 }}>
            {data?.priceStroops ?? "1000000"}
          </div>
        </div>
        <div style={{ padding: 16, borderRadius: 12, background: "#111827", border: "1px solid #1f2937" }}>
          <div style={{ color: "#9ca3af", fontSize: 12 }}>Network</div>
          <div style={{ fontSize: 26, fontWeight: 700, marginTop: 4 }}>
            {data?.network ?? "testnet"}
          </div>
        </div>
      </section>

      <section style={{ marginTop: 20, padding: 18, borderRadius: 12, background: "#111827", border: "1px solid #1f2937" }}>
        <h2 style={{ margin: "0 0 12px", fontSize: 18 }}>Policy &amp; Contract Metadata</h2>
        <div style={{ display: "grid", gap: 6, fontSize: 14 }}>
          <div><strong>Contract:</strong> <code>{data?.contractId ?? "loading..."}</code></div>
          <div><strong>Asset:</strong> <code>{data?.assetContractId ?? "loading..."}</code></div>
          <div><strong>Recipient:</strong> <code>{data?.recipient ?? "loading..."}</code></div>
          <div><strong>Agent Label:</strong> <code>{data?.agentAccount ?? "agent"}</code></div>
        </div>

        <div style={{ marginTop: 16, display: "grid", gap: 10 }}>
          <label style={{ fontSize: 13, color: "#9ca3af" }}>
            Agent G-address for CLI commands:
            <input
              value={agentAddress}
              onChange={(e) => setAgentAddress(e.target.value.trim())}
              placeholder="G..."
              style={{
                marginLeft: 8,
                padding: "6px 10px",
                borderRadius: 6,
                border: "1px solid #374151",
                background: "#0b0f19",
                color: "#f9fafb",
                width: 440,
                maxWidth: "100%",
              }}
            />
          </label>

          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button
              onClick={() => copyText("revoke", commands.revoke)}
              style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid #7f1d1d", background: "#450a0a", color: "#fecaca", cursor: "pointer" }}
            >
              {copiedCmd === "revoke" ? "Copied revoke_policy" : "Copy revoke_policy CLI"}
            </button>
            <button
              onClick={() => copyText("restore", commands.restore)}
              style={{ padding: "8px 12px", borderRadius: 8, border: "1px solid #14532d", background: "#052e16", color: "#bbf7d0", cursor: "pointer" }}
            >
              {copiedCmd === "restore" ? "Copied set_policy" : "Copy set_policy CLI"}
            </button>
          </div>
        </div>
      </section>

      <section style={{ marginTop: 20, padding: 18, borderRadius: 12, background: "#111827", border: "1px solid #1f2937" }}>
        <h2 style={{ margin: "0 0 12px", fontSize: 18 }}>Live Request &amp; Settlement Feed</h2>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: "left", borderBottom: "1px solid #1f2937", color: "#9ca3af" }}>
                <th style={{ padding: "8px 6px" }}>Time</th>
                <th style={{ padding: "8px 6px" }}>Event</th>
                <th style={{ padding: "8px 6px" }}>Status</th>
                <th style={{ padding: "8px 6px" }}>Nonce</th>
                <th style={{ padding: "8px 6px" }}>Tx Link</th>
              </tr>
            </thead>
            <tbody>
              {(data?.entries ?? []).length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ padding: 14, color: "#9ca3af" }}>
                    No audit entries yet. Run the agent to populate 402 challenges and 200 settlements.
                  </td>
                </tr>
              ) : (
                data!.entries.map((entry) => (
                  <tr key={entry.id} style={{ borderBottom: "1px solid #1f2937" }}>
                    <td style={{ padding: "8px 6px", whiteSpace: "nowrap" }}>
                      {new Date(entry.timestamp).toLocaleTimeString()}
                    </td>
                    <td style={{ padding: "8px 6px" }}><code>{entry.event}</code></td>
                    <td style={{ padding: "8px 6px" }}>{entry.status}</td>
                    <td style={{ padding: "8px 6px" }}><code>{entry.nonceHex.slice(0, 12)}…</code></td>
                    <td style={{ padding: "8px 6px" }}>
                      {entry.txHash ? (
                        <a
                          href={`https://stellar.expert/testnet/tx/${entry.txHash}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {entry.txHash.slice(0, 12)}…
                        </a>
                      ) : (
                        <span style={{ color: "#6b7280" }}>—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
