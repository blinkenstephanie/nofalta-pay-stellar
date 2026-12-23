# NoFalta Pay on Stellar (Soroban)

- **Public repository:** https://github.com/blinkenstephanie/nofalta-pay-stellar
- **Live web demo (GitHub Pages):** https://blinkenstephanie.github.io/nofalta-pay-stellar/

> **Stellar Hacks: Full Orbit (Dec 2026) Submission**  
> An **additive POS crypto-payment & inventory-driven programmable incentive layer** built natively on Stellar Soroban.

NoFalta Pay sits *alongside* existing hospitality and retail POS systems (such as **Ágora POS XML** or **CSV** exports) with **zero POS migration**. Merchants upload their daily inventory export, flag overstocked or perishable SKUs, fund on-chain Soroban cashback pools, and generate QR checkout invoices. When a customer pays in XLM (via Stellar's Native Asset Contract), Soroban executes an **atomic single-transaction settlement** that:

1. **Routes payment** according to the merchant's live preference: **Keep Crypto Treasury** (direct to merchant's Stellar wallet) or **Auto-Settle to EUR Rail** (routed straight to an EUR anchor / off-ramp settlement vault).
2. **Streams instant SKU cashback** (e.g., 8%–12%) from the merchant's pre-funded Soroban rebate pool straight back to the customer's wallet in the same transaction.
3. **Records verifiable POS telemetry** (ticket ref, SKU code, volume split, customer loyalty rebates, and structured Soroban events).

---

## Live Stellar Testnet Deployment (Verifiable On-Chain)

| Artifact | Value / Explorer Link |
| --- | --- |
| **Network** | Stellar Testnet (`https://soroban-testnet.stellar.org`) |
| **NoFalta Pay Contract ID** | [`CDAKJ2HFHUMFGGWCYNEOSG7P36IVH2X7YLLHAMCUP4XCAEXIVT7PRYXM`](https://stellar.expert/explorer/testnet/contract/CDAKJ2HFHUMFGGWCYNEOSG7P36IVH2X7YLLHAMCUP4XCAEXIVT7PRYXM) ([Stellar Lab](https://lab.stellar.org/r/testnet/contract/CDAKJ2HFHUMFGGWCYNEOSG7P36IVH2X7YLLHAMCUP4XCAEXIVT7PRYXM)) |
| **Payment Token (Native XLM SAC)** | [`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`](https://stellar.expert/explorer/testnet/contract/CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC) |
| **Demo Merchant (`Tapas Sol Madrid`)** | [`GABPVJVVJIU767WCU273DPZG3NGIRO2M6XX4EKU27MPZU2NCTOLJL4YV`](https://stellar.expert/explorer/testnet/account/GABPVJVVJIU767WCU273DPZG3NGIRO2M6XX4EKU27MPZU2NCTOLJL4YV) |
| **EUR Anchor Vault Address** | [`GCYGIAKCJBEKBSYSNZR7NVPAA7SLJ3H7BS4BGD7EGG6KQDRBB5ZF4NFG`](https://stellar.expert/explorer/testnet/account/GCYGIAKCJBEKBSYSNZR7NVPAA7SLJ3H7BS4BGD7EGG6KQDRBB5ZF4NFG) |
| **Demo Customer Address** | [`GCN75PL4DO42IYDP4S3RALLUGOTMEQXNVACEFNXDARM3BO5X6BECSRC4`](https://stellar.expert/explorer/testnet/account/GCN75PL4DO42IYDP4S3RALLUGOTMEQXNVACEFNXDARM3BO5X6BECSRC4) |

### Verified Testnet Transaction Hashes

| Step | Operation | Transaction Hash (Stellar Expert) |
| --- | --- | --- |
| 1 | Upload 22 KB WASM | [`2fc0c0e4d20d…753723a56`](https://stellar.expert/explorer/testnet/tx/2fc0c0e4d20dee20d4e9ef4c006b01c48abab50a7b6c1bd8edb47a2753723a56) |
| 2 | Deploy Contract | [`9b4bc3c2a84e…13953cd90`](https://stellar.expert/explorer/testnet/tx/9b4bc3c2a84e96af7aca15fbca6a6787ddaf9c61a0367075c50c913953cd9006) |
| 3 | `initialize()` | [`7d56d2b7ceb2…ef394ab59`](https://stellar.expert/explorer/testnet/tx/7d56d2b7ceb24be9d1c532a7866bd4c060e378d0f401b39edbd6eef394ab591e) |
| 4 | `register_merchant()` — Tapas Sol Madrid | [`36b854a10235…2d7f7117e`](https://stellar.expert/explorer/testnet/tx/36b854a102351398be8db8fcb5464fccece9f4d6429bd6363f4672d7f7117e53) |
| 5 | `create_campaign()` #1 — `SKU-IPA-042` (12%, 50 XLM) | [`de353d5d5862…92f7094b4`](https://stellar.expert/explorer/testnet/tx/de353d5d5862ec426da704d796f675afb57b1c1d04c774e00da4b92f7094b419) |
| 6 | `create_campaign()` #2 — `SKU-JAMON-09` (8%, 30 XLM) | [`b5a03187c8be…fb8e1fd13`](https://stellar.expert/explorer/testnet/tx/b5a03187c8be075b3f199c1fade606ed690490b0f94c3c7759c956fb8e1fd138) |
| 7 | `create_invoice()` #1 — `AGORA-2026-0091` (25 XLM) | [`2d40901f883d…1f6c27e26`](https://stellar.expert/explorer/testnet/tx/2d40901f883d34490767f6e754622c9603a82d15e48abeb6752d1f6c27e260ee) |
| 8 | **`pay_invoice()` #1 — Atomic 25 XLM Pay + 3 XLM Cashback** | [`bbfa2fe13692…61be3b5fc`](https://stellar.expert/explorer/testnet/tx/bbfa2fe136920d5d6bf49efba2cee548e1779b8b177af0f3ff3a5961be3b5fc0) |
| 9 | `create_invoice()` #2 — `AGORA-2026-0092` (40 XLM, **OPEN**) | [`ecb1df6014a6…8ceb83a35`](https://stellar.expert/explorer/testnet/tx/ecb1df6014a66110a3df30d1e571b9ac6186d87a847ffe7130ec08ceb83a35fa) |

---

## Architecture

```
Legacy POS (Ágora XML / CSV)
        │  upload / sync (zero POS migration)
        ▼
NoFalta Pay Web App (React + Vite + @stellar/stellar-sdk + Freighter)
        │  flags perishable/overstock SKUs -> generates QR checkout
        ▼
Soroban Smart Contract (contracts/nofalta_pay/src/lib.rs)
 ├── register_merchant / set_settlement_mode (KeepCrypto vs AutoSettleEur)
 ├── create_campaign / fund_campaign / withdraw_campaign_pool
 ├── create_invoice / cancel_invoice
 └── pay_invoice (Atomic SAC transfer -> Merchant OR EUR Vault + Instant Cashback -> Customer)
```

---

## How to Run (One-Command Demo)

### 1. Run the Frontend (connects live to our deployed Testnet contract)

```bash
cd frontend && npm install && npm run dev
```

Open `http://localhost:5173`:
- **No wallet required to test**: the app immediately queries live Testnet state from `CDAKJ2HF…T7PRYXM` via Soroban RPC, parses sample Ágora XML & CSV exports, generates QR checkout payloads, and offers interactive demo simulation.
- **With Freighter / Varial wallet (Testnet)**: click **Connect Freighter** to sign real on-chain `pay_invoice`, `create_campaign`, `create_invoice`, and `set_settlement_mode` transactions directly on Stellar Testnet.

### 2. Run Soroban Smart Contract Unit Tests & Build WASM

```bash
cargo test
stellar contract build
```

All 8 Rust unit tests cover initialization guards, atomic KeepCrypto + cashback settlement, AutoSettleEur routing to anchor vaults, cashback pool depletion caps, double-pay & expiry rejection, invoice cancellation, pool top-ups/withdrawals, and live settlement rail switching.

### 3. Re-deploy Your Own Contract Instance (Optional)

```bash
./scripts/deploy-testnet.sh
```

---

## Honest Scope & What Is Simulated

Per the Stellar Hacks: Full Orbit rules, we want to be completely transparent about what is live on-chain vs. simulated in this hackathon MVP:
- **100% Live on Stellar Testnet**: The Soroban smart contract (`nofalta_pay`), Native XLM SAC transfers, merchant registration, SKU cashback pools, atomic `pay_invoice` settlement + instant cashback payout, live Soroban RPC reads, and Freighter wallet transaction signing.
- **Simulated / Post-Hackathon**: The `AutoSettleEur` rail routes funds on-chain to a real designated Stellar vault address, while the off-chain SEPA bank payout via a regulated SEP-24/SEP-31 EUR anchor (e.g., Mykobo/EURC off-ramp) is represented by the vault address rather than a live bank wire. When no Freighter wallet is connected, write buttons offer a clearly labeled local Demo Simulation so judges can test the UX without funding a wallet.

---

## Repository Layout

- `contracts/nofalta_pay/src/lib.rs` — Soroban smart contract (Rust, `soroban-sdk = "30"`)
- `contracts/nofalta_pay/src/test.rs` — 8 unit tests covering all contract flows and edge cases
- `frontend/` — React 19 + TypeScript + Vite web app with live Soroban RPC, Ágora XML/CSV parser, SVG QR checkout, and Freighter wallet integration
- `sample-data/` — Sample Ágora POS XML (`agora-inventory-sample.xml`) and CSV (`pos-inventory-sample.csv`) files
- `scripts/deploy-testnet.sh` — Reproducible build, deploy & initialize script

## License

MIT — see [LICENSE](./LICENSE).
