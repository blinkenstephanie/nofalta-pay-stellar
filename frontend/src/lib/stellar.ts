import {
  Address,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  isConnected,
  requestAccess,
  signTransaction,
} from "@stellar/freighter-api";

export const TESTNET_RPC_URL =
  import.meta.env.VITE_STELLAR_RPC_URL || "https://soroban-testnet.stellar.org";

export const CONTRACT_ID =
  import.meta.env.VITE_CONTRACT_ID ||
  "CDAKJ2HFHUMFGGWCYNEOSG7P36IVH2X7YLLHAMCUP4XCAEXIVT7PRYXM";

export const XLM_SAC_ID =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

export const DEMO_MERCHANT_ADDRESS =
  import.meta.env.VITE_DEMO_MERCHANT ||
  "GABPVJVVJIU767WCU273DPZG3NGIRO2M6XX4EKU27MPZU2NCTOLJL4YV";

export const DEMO_EUR_VAULT_ADDRESS =
  "GCYGIAKCJBEKBSYSNZR7NVPAA7SLJ3H7BS4BGD7EGG6KQDRBB5ZF4NFG";

export const DEMO_CUSTOMER_ADDRESS =
  "GCN75PL4DO42IYDP4S3RALLUGOTMEQXNVACEFNXDARM3BO5X6BECSRC4";

export const VERIFIED_TESTNET_TXS = [
  {
    step: "Upload WASM",
    hash: "2fc0c0e4d20dee20d4e9ef4c006b01c48abab50a7b6c1bd8edb47a2753723a56",
    detail: "Uploaded 22 KB nofalta_pay.wasm to Stellar Testnet",
  },
  {
    step: "Deploy Contract",
    hash: "9b4bc3c2a84e96af7aca15fbca6a6787ddaf9c61a0367075c50c913953cd9006",
    detail: "Instantiated Contract CDAKJ2HF...T7PRYXM",
  },
  {
    step: "initialize()",
    hash: "7d56d2b7ceb24be9d1c532a7866bd4c060e378d0f401b39edbd6eef394ab591e",
    detail: "Bound admin & Native XLM SAC payment token",
  },
  {
    step: "register_merchant()",
    hash: "36b854a102351398be8db8fcb5464fccece9f4d6429bd6363f4672d7f7117e53",
    detail: "Registered Tapas Sol Madrid (Agora POS XML, KeepCrypto)",
  },
  {
    step: "create_campaign() #1",
    hash: "de353d5d5862ec426da704d796f675afb57b1c1d04c774e00da4b92f7094b419",
    detail: "Funded SKU-IPA-042 cashback pool: 50 XLM @ 12% cashback",
  },
  {
    step: "create_campaign() #2",
    hash: "b5a03187c8be075b3f199c1fade606ed690490b0f94c3c7759c956fb8e1fd138",
    detail: "Funded SKU-JAMON-09 cashback pool: 30 XLM @ 8% cashback",
  },
  {
    step: "create_invoice() #1",
    hash: "2d40901f883d34490767f6e754622c9603a82d15e48abeb6752d1f6c27e260ee",
    detail: "Created POS ticket AGORA-2026-0091 for 25 XLM",
  },
  {
    step: "pay_invoice() #1",
    hash: "bbfa2fe136920d5d6bf49efba2cee548e1779b8b177af0f3ff3a5961be3b5fc0",
    detail: "Atomic 25 XLM payment -> merchant + 3 XLM instant cashback -> customer",
  },
  {
    step: "create_invoice() #2",
    hash: "ecb1df6014a66110a3df30d1e571b9ac6186d87a847ffe7130ec08ceb83a35fa",
    detail: "Created OPEN POS ticket AGORA-2026-0092 (40 XLM, 8% cashback)",
  },
];

export interface ProtocolStats {
  token: string;
  merchant_count: bigint;
  campaign_count: bigint;
  invoice_count: bigint;
  total_volume: bigint;
  total_cashback_paid: bigint;
}

export interface MerchantProfile {
  merchant: string;
  name: string;
  pos_system: string;
  settlement_mode: number;
  eur_settlement_vault: string;
  total_volume: bigint;
  total_crypto_kept: bigint;
  total_eur_routed: bigint;
  total_cashback_paid: bigint;
  invoices_paid: bigint;
  registered_at: bigint;
}

export interface IncentiveCampaign {
  id: bigint;
  merchant: string;
  sku_code: string;
  sku_name: string;
  cashback_bps: number;
  pool_balance: bigint;
  total_distributed: bigint;
  redemptions: bigint;
  active: boolean;
  created_at: bigint;
}

export interface PosInvoice {
  id: bigint;
  merchant: string;
  pos_ticket_ref: string;
  sku_code: string;
  amount: bigint;
  campaign_id: bigint;
  status: number; // 0 = Open, 1 = Paid, 2 = Cancelled
  payer: string | null;
  settlement_used: number;
  cashback_paid: bigint;
  created_at: bigint;
  expires_at: bigint;
  paid_at: bigint;
}

export function formatXlm(stroops: bigint | number | string): string {
  const val = typeof stroops === "bigint" ? stroops : BigInt(stroops || 0);
  const whole = val / 10_000_000n;
  const frac = (val < 0n ? -val : val) % 10_000_000n;
  const fracStr = frac.toString().padStart(7, "0").slice(0, 2);
  return `${whole.toString()}.${fracStr}`;
}

export function toStroops(xlm: number): bigint {
  return BigInt(Math.round(xlm * 10_000_000));
}

export function shortAddr(addr: string): string {
  if (!addr || addr.length < 12) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-6)}`;
}

const server = new rpc.Server(TESTNET_RPC_URL);
const contract = new Contract(CONTRACT_ID);

// Read-only simulation using a funded demo account as source
async function simulateRead<T>(method: string, ...args: xdr.ScVal[]): Promise<T> {
  const account = await server.getAccount(DEMO_MERCHANT_ADDRESS);
  const tx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`Soroban simulation error on ${method}: ${sim.error}`);
  }
  if (!sim.result) {
    throw new Error(`No result returned from ${method}`);
  }
  return scValToNative(sim.result.retval) as T;
}

export async function fetchOnChainSnapshot(merchantAddr = DEMO_MERCHANT_ADDRESS) {
  const [stats, merchant, campaigns, invoices] = await Promise.all([
    simulateRead<ProtocolStats>("get_stats"),
    simulateRead<MerchantProfile>(
      "get_merchant",
      new Address(merchantAddr).toScVal()
    ),
    simulateRead<IncentiveCampaign[]>(
      "get_merchant_campaigns",
      new Address(merchantAddr).toScVal()
    ),
    simulateRead<PosInvoice[]>(
      "get_merchant_invoices",
      new Address(merchantAddr).toScVal()
    ),
  ]);
  return { stats, merchant, campaigns, invoices };
}

export async function connectFreighter(): Promise<string> {
  const conn = await isConnected();
  if (!conn.isConnected) {
    throw new Error(
      "Freighter / Varial wallet extension not detected. Install Freighter on Chrome/Brave or use Testnet Demo Mode."
    );
  }
  const access = await requestAccess();
  if (access.error) {
    throw new Error(access.error);
  }
  if (!access.address) {
    throw new Error("Wallet did not return a Stellar public key.");
  }
  return access.address;
}

async function submitWithFreighter(
  sourcePublicKey: string,
  method: string,
  args: xdr.ScVal[]
): Promise<string> {
  const account = await server.getAccount(sourcePublicKey);
  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(tx);
  const signed = await signTransaction(prepared.toXDR(), {
    networkPassphrase: Networks.TESTNET,
  });
  if (signed.error) {
    throw new Error(signed.error);
  }

  const txObj = TransactionBuilder.fromXDR(
    signed.signedTxXdr,
    Networks.TESTNET
  );
  const sendRes = await server.sendTransaction(txObj);
  if (sendRes.status === "ERROR") {
    throw new Error("Soroban RPC rejected transaction.");
  }

  // Poll until confirmed (up to ~20s)
  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const status = await server.getTransaction(sendRes.hash);
    if (status.status === "SUCCESS") {
      return sendRes.hash;
    }
    if (status.status === "FAILED") {
      throw new Error(`Transaction failed on-chain: ${sendRes.hash}`);
    }
  }
  return sendRes.hash;
}

export async function payInvoiceOnChain(
  payerPublicKey: string,
  invoiceId: bigint
): Promise<string> {
  return submitWithFreighter(payerPublicKey, "pay_invoice", [
    new Address(payerPublicKey).toScVal(),
    nativeToScVal(invoiceId, { type: "u64" }),
  ]);
}

export async function createCampaignOnChain(
  merchantPublicKey: string,
  skuCode: string,
  skuName: string,
  cashbackBps: number,
  initialFundXlm: number
): Promise<string> {
  return submitWithFreighter(merchantPublicKey, "create_campaign", [
    new Address(merchantPublicKey).toScVal(),
    nativeToScVal(skuCode, { type: "string" }),
    nativeToScVal(skuName, { type: "string" }),
    nativeToScVal(cashbackBps, { type: "u32" }),
    nativeToScVal(toStroops(initialFundXlm), { type: "i128" }),
  ]);
}

export async function createInvoiceOnChain(
  merchantPublicKey: string,
  posTicketRef: string,
  skuCode: string,
  amountXlm: number,
  campaignId: bigint
): Promise<string> {
  return submitWithFreighter(merchantPublicKey, "create_invoice", [
    new Address(merchantPublicKey).toScVal(),
    nativeToScVal(posTicketRef, { type: "string" }),
    nativeToScVal(skuCode, { type: "string" }),
    nativeToScVal(toStroops(amountXlm), { type: "i128" }),
    nativeToScVal(campaignId, { type: "u64" }),
    nativeToScVal(86400n, { type: "u64" }),
  ]);
}

export async function setSettlementModeOnChain(
  merchantPublicKey: string,
  mode: 0 | 1,
  eurVault: string
): Promise<string> {
  // Validate address
  Keypair.fromPublicKey(eurVault);
  return submitWithFreighter(merchantPublicKey, "set_settlement_mode", [
    new Address(merchantPublicKey).toScVal(),
    nativeToScVal(mode, { type: "u32" }),
    new Address(eurVault).toScVal(),
  ]);
}
