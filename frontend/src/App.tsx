import React, { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  Activity,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Store,
  Wallet,
} from "lucide-react";
import {
  CONTRACT_ID,
  DEMO_EUR_VAULT_ADDRESS,
  DEMO_MERCHANT_ADDRESS,
  IncentiveCampaign,
  MerchantProfile,
  PosInvoice,
  ProtocolStats,
  VERIFIED_TESTNET_TXS,
  XLM_SAC_ID,
  connectFreighter,
  createCampaignOnChain,
  createInvoiceOnChain,
  fetchOnChainSnapshot,
  formatXlm,
  payInvoiceOnChain,
  setSettlementModeOnChain,
  shortAddr,
} from "./lib/stellar";
import {
  PosSkuItem,
  SAMPLE_AGORA_XML,
  SAMPLE_POS_CSV,
  parseAgoraXml,
  parsePosCsv,
} from "./lib/posParser";

type TabId = "overview" | "pos" | "checkout" | "verify";

export default function App() {
  const [tab, setTab] = useState<TabId>("overview");
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [stats, setStats] = useState<ProtocolStats | null>(null);
  const [merchant, setMerchant] = useState<MerchantProfile | null>(null);
  const [campaigns, setCampaigns] = useState<IncentiveCampaign[]>([]);
  const [invoices, setInvoices] = useState<PosInvoice[]>([]);

  // POS Importer state
  const [parsedSkus, setParsedSkus] = useState<PosSkuItem[]>(() => parseAgoraXml(SAMPLE_AGORA_XML));
  const [posSourceLabel, setPosSourceLabel] = useState("Sample Ágora POS XML (Tapas Sol Madrid)");

  // Checkout state
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string>("2");
  const [simPaidIds, setSimPaidIds] = useState<Record<string, boolean>>({});

  // Quick Create Invoice form
  const [newTicketRef, setNewTicketRef] = useState("AGORA-2026-0099");
  const [newSkuCode, setNewSkuCode] = useState("SKU-IPA-042");
  const [newAmountXlm, setNewAmountXlm] = useState("15");
  const [newCampaignId, setNewCampaignId] = useState("1");

  async function refreshChain() {
    setLoading(true);
    try {
      const snap = await fetchOnChainSnapshot(DEMO_MERCHANT_ADDRESS);
      setStats(snap.stats);
      setMerchant(snap.merchant);
      setCampaigns(snap.campaigns);
      setInvoices(snap.invoices);
      const openInv = snap.invoices.find((i) => Number(i.status) === 0);
      if (openInv) {
        setSelectedInvoiceId(openInv.id.toString());
      }
    } catch (err) {
      setBanner({
        type: "err",
        text: `Soroban Testnet RPC error: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refreshChain();
  }, []);

  async function handleConnectWallet() {
    setBanner(null);
    try {
      const addr = await connectFreighter();
      setWalletAddress(addr);
      setBanner({ type: "ok", text: `Connected Freighter / Varial wallet: ${shortAddr(addr)}` });
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    }
  }

  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = String(reader.result || "");
        const items = file.name.toLowerCase().endsWith(".xml")
          ? parseAgoraXml(text)
          : parsePosCsv(text);
        setParsedSkus(items);
        setPosSourceLabel(`Uploaded: ${file.name} (${items.length} SKUs)`);
        setBanner({ type: "ok", text: `Parsed ${items.length} SKUs from ${file.name}` });
      } catch (err) {
        setBanner({
          type: "err",
          text: err instanceof Error ? err.message : String(err),
        });
      }
    };
    reader.readAsText(file);
  }

  async function handleLaunchCampaignFromSku(sku: PosSkuItem) {
    setBanner(null);
    if (!walletAddress) {
      setBanner({
        type: "ok",
        text: `Demo Simulation: Staged Soroban create_campaign(${sku.skuCode}, ${sku.recommendedCashbackBps / 100}% cashback, 25 XLM pool). Connect Freighter on Testnet to sign live.`,
      });
      return;
    }
    setBusy(true);
    try {
      const hash = await createCampaignOnChain(
        walletAddress,
        sku.skuCode,
        sku.name,
        sku.recommendedCashbackBps,
        25
      );
      setBanner({ type: "ok", text: `Campaign created on Stellar Testnet! TX: ${hash}` });
      await refreshChain();
    } catch (err) {
      setBanner({ type: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateInvoice(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);
    if (!walletAddress) {
      setBanner({
        type: "ok",
        text: `Demo Simulation: Staged POS invoice ${newTicketRef} (${newAmountXlm} XLM, campaign #${newCampaignId}). Connect Freighter wallet to sign live on Testnet.`,
      });
      return;
    }
    setBusy(true);
    try {
      const hash = await createInvoiceOnChain(
        walletAddress,
        newTicketRef,
        newSkuCode,
        Number(newAmountXlm),
        BigInt(newCampaignId || "0")
      );
      setBanner({ type: "ok", text: `Invoice created on Stellar Testnet! TX: ${hash}` });
      await refreshChain();
    } catch (err) {
      setBanner({ type: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  async function handlePayInvoice(inv: PosInvoice) {
    setBanner(null);
    if (!walletAddress) {
      setSimPaidIds((prev) => ({ ...prev, [inv.id.toString()]: true }));
      const camp = campaigns.find((c) => c.id === inv.campaign_id);
      const cb = camp ? (Number(inv.amount) * camp.cashback_bps) / 10000 / 1e7 : 0;
      setBanner({
        type: "ok",
        text: `Demo Simulation: Paid invoice #${inv.id.toString()} (${formatXlm(inv.amount)} XLM) -> Instant ${cb.toFixed(2)} XLM cashback streamed back! Connect Freighter to execute live on Stellar Testnet.`,
      });
      return;
    }
    setBusy(true);
    try {
      const hash = await payInvoiceOnChain(walletAddress, inv.id);
      setBanner({ type: "ok", text: `Atomic POS payment & cashback settled on Stellar Testnet! TX: ${hash}` });
      await refreshChain();
    } catch (err) {
      setBanner({ type: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  async function handleSwitchRail(mode: 0 | 1) {
    setBanner(null);
    if (!walletAddress) {
      setBanner({
        type: "ok",
        text: `Demo Simulation: Settlement rail switched to ${
          mode === 0 ? "Keep Crypto (XLM Treasury)" : "Auto-Settle to EUR Anchor Vault"
        }. Connect merchant Freighter wallet to commit on-chain.`,
      });
      return;
    }
    setBusy(true);
    try {
      const hash = await setSettlementModeOnChain(walletAddress, mode, DEMO_EUR_VAULT_ADDRESS);
      setBanner({ type: "ok", text: `Merchant settlement rail updated on Testnet! TX: ${hash}` });
      await refreshChain();
    } catch (err) {
      setBanner({ type: "err", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  const activeInvoice =
    invoices.find((i) => i.id.toString() === selectedInvoiceId) || invoices[invoices.length - 1];
  const activeCampaign = activeInvoice
    ? campaigns.find((c) => c.id === activeInvoice.campaign_id)
    : undefined;

  const estimatedCashbackXlm =
    activeInvoice && activeCampaign
      ? ((Number(activeInvoice.amount) * activeCampaign.cashback_bps) / 10000 / 1e7).toFixed(2)
      : "0.00";

  const qrPayload = activeInvoice
    ? `web+stellar:pay?destination=${activeInvoice.merchant}&amount=${formatXlm(
        activeInvoice.amount
      )}&memo=NOFALTA-INV-${activeInvoice.id.toString()}&network=testnet&contract=${CONTRACT_ID}`
    : "";

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-badge">NF</div>
          <div>
            <h1>NoFalta Pay · Stellar Soroban</h1>
            <p>Additive POS Crypto Checkout &amp; Inventory-Driven Programmable Incentives</p>
          </div>
        </div>
        <div className="topbar-actions">
          <span className="pill live">
            <Activity size={13} /> Stellar Testnet Live
          </span>
          <button className="btn" onClick={refreshChain} disabled={loading}>
            <RefreshCw size={14} /> {loading ? "Syncing RPC…" : "Refresh RPC"}
          </button>
          <button className="btn primary" onClick={handleConnectWallet}>
            <Wallet size={14} />
            {walletAddress ? shortAddr(walletAddress) : "Connect Freighter"}
          </button>
        </div>
      </header>

      {banner && (
        <div className={`alert ${banner.type}`} style={{ marginTop: 16 }}>
          {banner.text}
        </div>
      )}

      <nav className="tabs">
        <button
          className={`tab ${tab === "overview" ? "active" : ""}`}
          onClick={() => setTab("overview")}
        >
          <Store size={15} /> Merchant &amp; Live Testnet
        </button>
        <button
          className={`tab ${tab === "pos" ? "active" : ""}`}
          onClick={() => setTab("pos")}
        >
          <FileSpreadsheet size={15} /> POS Importer (Ágora XML / CSV)
        </button>
        <button
          className={`tab ${tab === "checkout" ? "active" : ""}`}
          onClick={() => setTab("checkout")}
        >
          <QrCode size={15} /> QR Checkout &amp; Instant Cashback
        </button>
        <button
          className={`tab ${tab === "verify" ? "active" : ""}`}
          onClick={() => setTab("verify")}
        >
          <ShieldCheck size={15} /> On-Chain Verification
        </button>
      </nav>

      {tab === "overview" && (
        <>
          <div className="kpi-grid">
            <div className="card">
              <div className="kpi-label">Live On-Chain Volume</div>
              <div className="kpi-value">{stats ? `${formatXlm(stats.total_volume)} XLM` : "—"}</div>
              <div className="kpi-sub">Settled via Native XLM SAC on Soroban</div>
            </div>
            <div className="card">
              <div className="kpi-label">Instant Cashback Distributed</div>
              <div className="kpi-value" style={{ color: "var(--green)" }}>
                {stats ? `${formatXlm(stats.total_cashback_paid)} XLM` : "—"}
              </div>
              <div className="kpi-sub">Atomic rebates streamed to customers</div>
            </div>
            <div className="card">
              <div className="kpi-label">Active SKU Incentive Pools</div>
              <div className="kpi-value">{stats ? stats.campaign_count.toString() : "—"}</div>
              <div className="kpi-sub">Funded directly by merchant POS exports</div>
            </div>
            <div className="card">
              <div className="kpi-label">POS Invoices Tracked</div>
              <div className="kpi-value">{stats ? stats.invoice_count.toString() : "—"}</div>
              <div className="kpi-sub">
                {merchant ? `${merchant.invoices_paid.toString()} paid · ${merchant.pos_system}` : "Loading…"}
              </div>
            </div>
          </div>

          <div className="two-col">
            <div className="card">
              <h2>Merchant Settlement Rail</h2>
              <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0 }}>
                <strong>{merchant?.name || "Tapas Sol Madrid"}</strong> ({shortAddr(DEMO_MERCHANT_ADDRESS)})
                — choose whether incoming customer payments stay in XLM/USDC treasury or route
                automatically to a EUR anchor off-ramp vault.
              </p>
              <div className="rail-toggle">
                <button
                  className={`rail-option ${merchant?.settlement_mode === 0 ? "selected" : ""}`}
                  onClick={() => handleSwitchRail(0)}
                  disabled={busy}
                >
                  <strong>Keep Crypto Treasury</strong>
                  <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
                    100% of invoice settles directly to merchant Stellar address
                  </div>
                </button>
                <button
                  className={`rail-option ${merchant?.settlement_mode === 1 ? "selected" : ""}`}
                  onClick={() => handleSwitchRail(1)}
                  disabled={busy}
                >
                  <strong>Auto-Settle to EUR Rail</strong>
                  <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
                    Routes atomically to EUR anchor vault ({shortAddr(DEMO_EUR_VAULT_ADDRESS)})
                  </div>
                </button>
              </div>
            </div>

            <div className="card">
              <h2>Create POS Checkout Invoice</h2>
              <form onSubmit={handleCreateInvoice}>
                <div className="two-col" style={{ gap: 10 }}>
                  <div className="field">
                    <label>POS Ticket Ref</label>
                    <input value={newTicketRef} onChange={(e) => setNewTicketRef(e.target.value)} required />
                  </div>
                  <div className="field">
                    <label>SKU Code</label>
                    <input value={newSkuCode} onChange={(e) => setNewSkuCode(e.target.value)} required />
                  </div>
                </div>
                <div className="two-col" style={{ gap: 10 }}>
                  <div className="field">
                    <label>Amount (XLM)</label>
                    <input
                      type="number"
                      min="1"
                      step="0.5"
                      value={newAmountXlm}
                      onChange={(e) => setNewAmountXlm(e.target.value)}
                      required
                    />
                  </div>
                  <div className="field">
                    <label>Linked Cashback Campaign</label>
                    <select value={newCampaignId} onChange={(e) => setNewCampaignId(e.target.value)}>
                      <option value="0">None (0% cashback)</option>
                      {campaigns.map((c) => (
                        <option key={c.id.toString()} value={c.id.toString()}>
                          #{c.id.toString()} · {c.sku_code} ({c.cashback_bps / 100}%)
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <button className="btn primary" type="submit" disabled={busy}>
                  <Sparkles size={14} /> Create On-Chain POS Invoice
                </button>
              </form>
            </div>
          </div>

          <div className="card" style={{ marginTop: 16 }}>
            <h2>Live On-Chain Incentive Campaigns (Soroban Testnet)</h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>SKU</th>
                    <th>Item Name</th>
                    <th>Cashback</th>
                    <th>Pool Remaining</th>
                    <th>Distributed</th>
                    <th>Redemptions</th>
                  </tr>
                </thead>
                <tbody>
                  {campaigns.map((c) => (
                    <tr key={c.id.toString()}>
                      <td className="mono">#{c.id.toString()}</td>
                      <td className="mono">{c.sku_code}</td>
                      <td>{c.sku_name}</td>
                      <td>
                        <span className="pill live">{(c.cashback_bps / 100).toFixed(1)}%</span>
                      </td>
                      <td className="mono">{formatXlm(c.pool_balance)} XLM</td>
                      <td className="mono">{formatXlm(c.total_distributed)} XLM</td>
                      <td>{c.redemptions.toString()}</td>
                    </tr>
                  ))}
                  {campaigns.length === 0 && (
                    <tr>
                      <td colSpan={7} style={{ color: "var(--muted)" }}>
                        Loading campaigns from Soroban Testnet…
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card" style={{ marginTop: 16 }}>
            <h2>Live On-Chain POS Invoices</h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>POS Ticket</th>
                    <th>SKU</th>
                    <th>Amount</th>
                    <th>Cashback Paid</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((inv) => {
                    const isPaid = Number(inv.status) === 1 || simPaidIds[inv.id.toString()];
                    return (
                      <tr key={inv.id.toString()}>
                        <td className="mono">#{inv.id.toString()}</td>
                        <td className="mono">{inv.pos_ticket_ref}</td>
                        <td className="mono">{inv.sku_code}</td>
                        <td className="mono">{formatXlm(inv.amount)} XLM</td>
                        <td className="mono" style={{ color: "var(--green)" }}>
                          {formatXlm(inv.cashback_paid)} XLM
                        </td>
                        <td>
                          <span className={`pill ${isPaid ? "live" : "amber"}`}>
                            {isPaid ? "PAID" : "OPEN"}
                          </span>
                        </td>
                        <td>
                          <button
                            className="btn"
                            onClick={() => {
                              setSelectedInvoiceId(inv.id.toString());
                              setTab("checkout");
                            }}
                          >
                            <QrCode size={13} /> Open QR
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === "pos" && (
        <div className="card">
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 12,
              marginBottom: 14,
            }}
          >
            <div>
              <h2 style={{ marginBottom: 4 }}>Additive POS Inventory Importer (Zero Migration)</h2>
              <div style={{ fontSize: 13, color: "var(--muted)" }}>
                Source: <strong>{posSourceLabel}</strong> — detects overstocked &amp; perishable SKUs
                and recommends Soroban cashback pools.
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                className="btn"
                onClick={() => {
                  setParsedSkus(parseAgoraXml(SAMPLE_AGORA_XML));
                  setPosSourceLabel("Sample Ágora POS XML (Tapas Sol Madrid)");
                }}
              >
                Load Ágora XML
              </button>
              <button
                className="btn"
                onClick={() => {
                  setParsedSkus(parsePosCsv(SAMPLE_POS_CSV));
                  setPosSourceLabel("Sample Generic POS CSV");
                }}
              >
                Load POS CSV
              </button>
              <label className="btn primary" style={{ cursor: "pointer" }}>
                Upload .xml / .csv
                <input
                  type="file"
                  accept=".xml,.csv"
                  onChange={handleFileUpload}
                  style={{ display: "none" }}
                />
              </label>
            </div>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>Item</th>
                  <th>Price</th>
                  <th>Stock / Cover</th>
                  <th>Expiry</th>
                  <th>Risk</th>
                  <th>Recommended Soroban Rebate</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {parsedSkus.map((sku) => (
                  <tr key={sku.skuCode}>
                    <td className="mono">{sku.skuCode}</td>
                    <td>
                      <strong>{sku.name}</strong>
                      <div style={{ fontSize: 11, color: "var(--muted)" }}>{sku.category}</div>
                    </td>
                    <td className="mono">€{sku.unitPriceEur.toFixed(2)}</td>
                    <td className="mono">
                      {sku.stockUnits} units ({sku.daysOfCover}d)
                    </td>
                    <td className="mono">{sku.daysToExpiry}d</td>
                    <td>
                      <span
                        className={`pill ${
                          sku.riskLevel === "high"
                            ? "red"
                            : sku.riskLevel === "medium"
                            ? "amber"
                            : "live"
                        }`}
                      >
                        {sku.riskLevel.toUpperCase()}
                      </span>
                    </td>
                    <td>
                      <strong>{(sku.recommendedCashbackBps / 100).toFixed(0)}% Cashback</strong>
                      <div style={{ fontSize: 11, color: "var(--muted)" }}>{sku.reason}</div>
                    </td>
                    <td>
                      <button
                        className="btn green"
                        onClick={() => handleLaunchCampaignFromSku(sku)}
                        disabled={busy}
                      >
                        Launch Pool
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "checkout" && activeInvoice && (
        <div className="two-col">
          <div className="card" style={{ textAlign: "center" }}>
            <h2>Customer POS QR Checkout</h2>
            <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0 }}>
              Scan with any Stellar wallet or click below to execute atomic payment + instant cashback.
            </p>
            <div style={{ margin: "16px 0" }}>
              <div className="qr-box">
                <QRCodeSVG value={qrPayload} size={210} level="M" />
                <span className="mono" style={{ color: "#0b0f17", fontWeight: 700 }}>
                  {activeInvoice.pos_ticket_ref} · {formatXlm(activeInvoice.amount)} XLM
                </span>
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "center", gap: 10, flexWrap: "wrap" }}>
              <button
                className="btn primary"
                disabled={
                  busy ||
                  Number(activeInvoice.status) === 1 ||
                  Boolean(simPaidIds[activeInvoice.id.toString()])
                }
                onClick={() => handlePayInvoice(activeInvoice)}
              >
                <CheckCircle2 size={15} />
                {Number(activeInvoice.status) === 1 || simPaidIds[activeInvoice.id.toString()]
                  ? "Invoice Settled"
                  : walletAddress
                  ? "Pay Live with Freighter (Testnet)"
                  : "Simulate Atomic Pay + Cashback"}
              </button>
            </div>
          </div>

          <div className="card">
            <h2>Select POS Invoice</h2>
            <div className="field">
              <label>Live Testnet Invoice</label>
              <select
                value={selectedInvoiceId}
                onChange={(e) => setSelectedInvoiceId(e.target.value)}
              >
                {invoices.map((inv) => (
                  <option key={inv.id.toString()} value={inv.id.toString()}>
                    #{inv.id.toString()} · {inv.pos_ticket_ref} · {formatXlm(inv.amount)} XLM (
                    {Number(inv.status) === 1 ? "PAID" : "OPEN"})
                  </option>
                ))}
              </select>
            </div>

            <div className="table-wrap" style={{ marginTop: 12 }}>
              <table>
                <tbody>
                  <tr>
                    <td style={{ color: "var(--muted)" }}>POS Ticket</td>
                    <td className="mono">{activeInvoice.pos_ticket_ref}</td>
                  </tr>
                  <tr>
                    <td style={{ color: "var(--muted)" }}>SKU</td>
                    <td className="mono">{activeInvoice.sku_code}</td>
                  </tr>
                  <tr>
                    <td style={{ color: "var(--muted)" }}>Gross Payment</td>
                    <td className="mono">{formatXlm(activeInvoice.amount)} XLM</td>
                  </tr>
                  <tr>
                    <td style={{ color: "var(--muted)" }}>Instant Soroban Cashback</td>
                    <td className="mono" style={{ color: "var(--green)" }}>
                      +{estimatedCashbackXlm} XLM (
                      {activeCampaign ? `${activeCampaign.cashback_bps / 100}%` : "0%"})
                    </td>
                  </tr>
                  <tr>
                    <td style={{ color: "var(--muted)" }}>Settlement Rail</td>
                    <td>
                      {merchant?.settlement_mode === 1
                        ? "Auto-Settle to EUR Anchor Vault"
                        : "Keep Crypto (Merchant XLM Treasury)"}
                    </td>
                  </tr>
                  <tr>
                    <td style={{ color: "var(--muted)" }}>Status</td>
                    <td>
                      <span
                        className={`pill ${
                          Number(activeInvoice.status) === 1 ||
                          simPaidIds[activeInvoice.id.toString()]
                            ? "live"
                            : "amber"
                        }`}
                      >
                        {Number(activeInvoice.status) === 1 ||
                        simPaidIds[activeInvoice.id.toString()]
                          ? "PAID"
                          : "OPEN"}
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === "verify" && (
        <div className="card">
          <h2>Live Stellar Testnet Verification</h2>
          <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0 }}>
            Every contract call below was executed live on Stellar Testnet and can be independently
            inspected on Stellar Expert and Stellar Lab.
          </p>

          <div className="table-wrap" style={{ marginBottom: 18 }}>
            <table>
              <tbody>
                <tr>
                  <td style={{ color: "var(--muted)" }}>NoFalta Pay Contract ID</td>
                  <td className="mono">
                    <a
                      href={`https://stellar.expert/explorer/testnet/contract/${CONTRACT_ID}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {CONTRACT_ID} <ExternalLink size={12} />
                    </a>
                  </td>
                </tr>
                <tr>
                  <td style={{ color: "var(--muted)" }}>Native XLM SAC Token</td>
                  <td className="mono">
                    <a
                      href={`https://stellar.expert/explorer/testnet/contract/${XLM_SAC_ID}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {XLM_SAC_ID} <ExternalLink size={12} />
                    </a>
                  </td>
                </tr>
                <tr>
                  <td style={{ color: "var(--muted)" }}>Demo Merchant (Tapas Sol Madrid)</td>
                  <td className="mono">
                    <a
                      href={`https://stellar.expert/explorer/testnet/account/${DEMO_MERCHANT_ADDRESS}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {DEMO_MERCHANT_ADDRESS} <ExternalLink size={12} />
                    </a>
                  </td>
                </tr>
                <tr>
                  <td style={{ color: "var(--muted)" }}>EUR Anchor Settlement Vault</td>
                  <td className="mono">
                    <a
                      href={`https://stellar.expert/explorer/testnet/account/${DEMO_EUR_VAULT_ADDRESS}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {DEMO_EUR_VAULT_ADDRESS} <ExternalLink size={12} />
                    </a>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <h3>Verified Testnet Transactions</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Operation</th>
                  <th>Details</th>
                  <th>Stellar Expert TX</th>
                </tr>
              </thead>
              <tbody>
                {VERIFIED_TESTNET_TXS.map((tx) => (
                  <tr key={tx.hash}>
                    <td className="mono">{tx.step}</td>
                    <td>{tx.detail}</td>
                    <td className="mono">
                      <a
                        href={`https://stellar.expert/explorer/testnet/tx/${tx.hash}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {tx.hash.slice(0, 12)}…{tx.hash.slice(-8)} <ExternalLink size={12} />
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
