#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
    String, Vec,
};

/// TTL constants for persistent and instance storage (in ledgers, ~5s per ledger).
const LEDGER_THRESHOLD: u32 = 17_280; // ~1 day
const LEDGER_BUMP: u32 = 518_400; // ~30 days

/// Maximum cashback rate allowed per campaign: 50% (5,000 bps).
const MAX_CASHBACK_BPS: u32 = 5_000;

/// Basis points denominator (100% = 10,000 bps).
const BPS_DENOMINATOR: i128 = 10_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum NoFaltaError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    MerchantNotFound = 3,
    CampaignNotFound = 4,
    InvoiceNotFound = 5,
    InvalidAmount = 6,
    InvalidCashbackBps = 7,
    CampaignInactive = 8,
    InvoiceNotOpen = 9,
    InvoiceExpired = 10,
    Unauthorized = 11,
    InsufficientPoolBalance = 12,
    Overflow = 13,
}

/// Merchant settlement preference for incoming POS crypto payments.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum SettlementMode {
    /// Keep crypto (XLM / USDC) directly in the merchant's Stellar treasury wallet.
    KeepCrypto = 0,
    /// Route payment directly to a configured EUR anchor / off-ramp vault address.
    AutoSettleEur = 1,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum InvoiceStatus {
    Open = 0,
    Paid = 1,
    Cancelled = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MerchantProfile {
    pub merchant: Address,
    pub name: String,
    pub pos_system: String,
    pub settlement_mode: SettlementMode,
    pub eur_settlement_vault: Address,
    pub total_volume: i128,
    pub total_crypto_kept: i128,
    pub total_eur_routed: i128,
    pub total_cashback_paid: i128,
    pub invoices_paid: u64,
    pub registered_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IncentiveCampaign {
    pub id: u64,
    pub merchant: Address,
    pub sku_code: String,
    pub sku_name: String,
    pub cashback_bps: u32,
    pub pool_balance: i128,
    pub total_distributed: i128,
    pub redemptions: u64,
    pub active: bool,
    pub created_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PosInvoice {
    pub id: u64,
    pub merchant: Address,
    pub pos_ticket_ref: String,
    pub sku_code: String,
    pub amount: i128,
    pub campaign_id: u64, // 0 means no cashback campaign attached
    pub status: InvoiceStatus,
    pub payer: Option<Address>,
    pub settlement_used: SettlementMode,
    pub cashback_paid: i128,
    pub created_at: u64,
    pub expires_at: u64,
    pub paid_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProtocolStats {
    pub token: Address,
    pub merchant_count: u64,
    pub campaign_count: u64,
    pub invoice_count: u64,
    pub total_volume: i128,
    pub total_cashback_paid: i128,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Admin,
    PaymentToken,
    MerchantCount,
    CampaignCount,
    InvoiceCount,
    TotalVolume,
    TotalCashback,
    Merchant(Address),
    Campaign(u64),
    Invoice(u64),
    MerchantCampaigns(Address),
    MerchantInvoices(Address),
    CustomerLoyalty(Address),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MerchantRegisteredEvent {
    pub merchant: Address,
    pub name: String,
    pub settlement_mode: SettlementMode,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CampaignCreatedEvent {
    pub campaign_id: u64,
    pub merchant: Address,
    pub sku_code: String,
    pub cashback_bps: u32,
    pub initial_fund: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoiceCreatedEvent {
    pub invoice_id: u64,
    pub merchant: Address,
    pub pos_ticket_ref: String,
    pub amount: i128,
    pub campaign_id: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoicePaidEvent {
    pub invoice_id: u64,
    pub merchant: Address,
    pub payer: Address,
    pub amount: i128,
    pub cashback_paid: i128,
    pub settlement_mode: SettlementMode,
}

#[contract]
pub struct NoFaltaPayContract;

#[contractimpl]
impl NoFaltaPayContract {
    /// Initialize the NoFalta Pay contract with an admin and the Stellar Asset Contract (SAC) token
    /// used for settlements and cashback rebates (e.g., Native XLM SAC or USDC SAC on Testnet).
    pub fn initialize(env: Env, admin: Address, payment_token: Address) -> Result<(), NoFaltaError> {
        if env.storage().instance().has(&DataKey::Admin) {
            return Err(NoFaltaError::AlreadyInitialized);
        }
        admin.require_auth();

        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage()
            .instance()
            .set(&DataKey::PaymentToken, &payment_token);
        env.storage().instance().set(&DataKey::MerchantCount, &0u64);
        env.storage().instance().set(&DataKey::CampaignCount, &0u64);
        env.storage().instance().set(&DataKey::InvoiceCount, &0u64);
        env.storage().instance().set(&DataKey::TotalVolume, &0i128);
        env.storage()
            .instance()
            .set(&DataKey::TotalCashback, &0i128);
        Self::bump_instance(&env);
        Ok(())
    }

    /// Register a merchant POS profile with its settlement rail preference (KeepCrypto or AutoSettleEur).
    pub fn register_merchant(
        env: Env,
        merchant: Address,
        name: String,
        pos_system: String,
        settlement_mode: SettlementMode,
        eur_settlement_vault: Address,
    ) -> Result<MerchantProfile, NoFaltaError> {
        Self::require_initialized(&env)?;
        merchant.require_auth();

        let key = DataKey::Merchant(merchant.clone());
        let is_new = !env.storage().persistent().has(&key);

        let profile = if is_new {
            let count: u64 = env
                .storage()
                .instance()
                .get(&DataKey::MerchantCount)
                .unwrap_or(0);
            env.storage()
                .instance()
                .set(&DataKey::MerchantCount, &(count + 1));

            MerchantProfile {
                merchant: merchant.clone(),
                name: name.clone(),
                pos_system,
                settlement_mode,
                eur_settlement_vault,
                total_volume: 0,
                total_crypto_kept: 0,
                total_eur_routed: 0,
                total_cashback_paid: 0,
                invoices_paid: 0,
                registered_at: env.ledger().timestamp(),
            }
        } else {
            let mut existing: MerchantProfile = env
                .storage()
                .persistent()
                .get(&key)
                .ok_or(NoFaltaError::MerchantNotFound)?;
            existing.name = name.clone();
            existing.pos_system = pos_system;
            existing.settlement_mode = settlement_mode;
            existing.eur_settlement_vault = eur_settlement_vault;
            existing
        };

        env.storage().persistent().set(&key, &profile);
        Self::bump_persistent(&env, &key);
        Self::bump_instance(&env);

        MerchantRegisteredEvent {
            merchant,
            name,
            settlement_mode,
        }
        .publish(&env);

        Ok(profile)
    }

    /// Update a merchant's settlement preference between keeping crypto or routing to the EUR anchor vault.
    pub fn set_settlement_mode(
        env: Env,
        merchant: Address,
        settlement_mode: SettlementMode,
        eur_settlement_vault: Address,
    ) -> Result<MerchantProfile, NoFaltaError> {
        Self::require_initialized(&env)?;
        merchant.require_auth();

        let key = DataKey::Merchant(merchant.clone());
        let mut profile: MerchantProfile = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(NoFaltaError::MerchantNotFound)?;

        profile.settlement_mode = settlement_mode;
        profile.eur_settlement_vault = eur_settlement_vault;

        env.storage().persistent().set(&key, &profile);
        Self::bump_persistent(&env, &key);
        Self::bump_instance(&env);

        Ok(profile)
    }

    /// Create an inventory-driven cashback campaign for an overstocked or perishable POS SKU
    /// and optionally fund its on-chain rebate pool in the same transaction.
    pub fn create_campaign(
        env: Env,
        merchant: Address,
        sku_code: String,
        sku_name: String,
        cashback_bps: u32,
        initial_fund: i128,
    ) -> Result<u64, NoFaltaError> {
        Self::require_initialized(&env)?;
        merchant.require_auth();

        let merchant_key = DataKey::Merchant(merchant.clone());
        if !env.storage().persistent().has(&merchant_key) {
            return Err(NoFaltaError::MerchantNotFound);
        }
        if cashback_bps == 0 || cashback_bps > MAX_CASHBACK_BPS {
            return Err(NoFaltaError::InvalidCashbackBps);
        }
        if initial_fund < 0 {
            return Err(NoFaltaError::InvalidAmount);
        }

        if initial_fund > 0 {
            let token_addr = Self::get_payment_token(&env)?;
            let token_client = token::Client::new(&env, &token_addr);
            token_client.transfer(&merchant, &env.current_contract_address(), &initial_fund);
        }

        let next_id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::CampaignCount)
            .unwrap_or(0)
            + 1;
        env.storage()
            .instance()
            .set(&DataKey::CampaignCount, &next_id);

        let campaign = IncentiveCampaign {
            id: next_id,
            merchant: merchant.clone(),
            sku_code: sku_code.clone(),
            sku_name,
            cashback_bps,
            pool_balance: initial_fund,
            total_distributed: 0,
            redemptions: 0,
            active: true,
            created_at: env.ledger().timestamp(),
        };

        let c_key = DataKey::Campaign(next_id);
        env.storage().persistent().set(&c_key, &campaign);
        Self::bump_persistent(&env, &c_key);

        let mc_key = DataKey::MerchantCampaigns(merchant.clone());
        let mut ids: Vec<u64> = env
            .storage()
            .persistent()
            .get(&mc_key)
            .unwrap_or_else(|| Vec::new(&env));
        ids.push_back(next_id);
        env.storage().persistent().set(&mc_key, &ids);
        Self::bump_persistent(&env, &mc_key);
        Self::bump_instance(&env);

        CampaignCreatedEvent {
            campaign_id: next_id,
            merchant,
            sku_code,
            cashback_bps,
            initial_fund,
        }
        .publish(&env);

        Ok(next_id)
    }

    /// Top up an existing cashback campaign's on-chain pool.
    pub fn fund_campaign(
        env: Env,
        merchant: Address,
        campaign_id: u64,
        amount: i128,
    ) -> Result<i128, NoFaltaError> {
        Self::require_initialized(&env)?;
        merchant.require_auth();
        if amount <= 0 {
            return Err(NoFaltaError::InvalidAmount);
        }

        let c_key = DataKey::Campaign(campaign_id);
        let mut campaign: IncentiveCampaign = env
            .storage()
            .persistent()
            .get(&c_key)
            .ok_or(NoFaltaError::CampaignNotFound)?;
        if campaign.merchant != merchant {
            return Err(NoFaltaError::Unauthorized);
        }

        let token_addr = Self::get_payment_token(&env)?;
        let token_client = token::Client::new(&env, &token_addr);
        token_client.transfer(&merchant, &env.current_contract_address(), &amount);

        campaign.pool_balance = campaign
            .pool_balance
            .checked_add(amount)
            .ok_or(NoFaltaError::Overflow)?;

        env.storage().persistent().set(&c_key, &campaign);
        Self::bump_persistent(&env, &c_key);
        Self::bump_instance(&env);

        Ok(campaign.pool_balance)
    }

    /// Pause or resume a campaign, or withdraw remaining unused pool funds back to the merchant.
    pub fn withdraw_campaign_pool(
        env: Env,
        merchant: Address,
        campaign_id: u64,
        amount: i128,
    ) -> Result<i128, NoFaltaError> {
        Self::require_initialized(&env)?;
        merchant.require_auth();
        if amount <= 0 {
            return Err(NoFaltaError::InvalidAmount);
        }

        let c_key = DataKey::Campaign(campaign_id);
        let mut campaign: IncentiveCampaign = env
            .storage()
            .persistent()
            .get(&c_key)
            .ok_or(NoFaltaError::CampaignNotFound)?;
        if campaign.merchant != merchant {
            return Err(NoFaltaError::Unauthorized);
        }
        if campaign.pool_balance < amount {
            return Err(NoFaltaError::InsufficientPoolBalance);
        }

        campaign.pool_balance -= amount;

        let token_addr = Self::get_payment_token(&env)?;
        let token_client = token::Client::new(&env, &token_addr);
        token_client.transfer(&env.current_contract_address(), &merchant, &amount);

        env.storage().persistent().set(&c_key, &campaign);
        Self::bump_persistent(&env, &c_key);
        Self::bump_instance(&env);

        Ok(campaign.pool_balance)
    }

    /// Create a POS checkout invoice linked to a POS ticket reference (e.g., Ágora XML ticket ID)
    /// and an optional SKU cashback campaign ID (0 for no campaign).
    pub fn create_invoice(
        env: Env,
        merchant: Address,
        pos_ticket_ref: String,
        sku_code: String,
        amount: i128,
        campaign_id: u64,
        ttl_seconds: u64,
    ) -> Result<u64, NoFaltaError> {
        Self::require_initialized(&env)?;
        merchant.require_auth();

        if amount <= 0 {
            return Err(NoFaltaError::InvalidAmount);
        }

        let m_key = DataKey::Merchant(merchant.clone());
        let profile: MerchantProfile = env
            .storage()
            .persistent()
            .get(&m_key)
            .ok_or(NoFaltaError::MerchantNotFound)?;

        if campaign_id != 0 {
            let c_key = DataKey::Campaign(campaign_id);
            let campaign: IncentiveCampaign = env
                .storage()
                .persistent()
                .get(&c_key)
                .ok_or(NoFaltaError::CampaignNotFound)?;
            if campaign.merchant != merchant {
                return Err(NoFaltaError::Unauthorized);
            }
            if !campaign.active {
                return Err(NoFaltaError::CampaignInactive);
            }
        }

        let next_id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::InvoiceCount)
            .unwrap_or(0)
            + 1;
        env.storage()
            .instance()
            .set(&DataKey::InvoiceCount, &next_id);

        let now = env.ledger().timestamp();
        let effective_ttl = if ttl_seconds == 0 { 900 } else { ttl_seconds };
        let expires_at = now.saturating_add(effective_ttl);

        let invoice = PosInvoice {
            id: next_id,
            merchant: merchant.clone(),
            pos_ticket_ref: pos_ticket_ref.clone(),
            sku_code,
            amount,
            campaign_id,
            status: InvoiceStatus::Open,
            payer: None,
            settlement_used: profile.settlement_mode,
            cashback_paid: 0,
            created_at: now,
            expires_at,
            paid_at: 0,
        };

        let i_key = DataKey::Invoice(next_id);
        env.storage().persistent().set(&i_key, &invoice);
        Self::bump_persistent(&env, &i_key);

        let mi_key = DataKey::MerchantInvoices(merchant.clone());
        let mut ids: Vec<u64> = env
            .storage()
            .persistent()
            .get(&mi_key)
            .unwrap_or_else(|| Vec::new(&env));
        ids.push_back(next_id);
        env.storage().persistent().set(&mi_key, &ids);
        Self::bump_persistent(&env, &mi_key);
        Self::bump_instance(&env);

        InvoiceCreatedEvent {
            invoice_id: next_id,
            merchant,
            pos_ticket_ref,
            amount,
            campaign_id,
        }
        .publish(&env);

        Ok(next_id)
    }

    /// Cancel an unpaid POS invoice.
    pub fn cancel_invoice(
        env: Env,
        merchant: Address,
        invoice_id: u64,
    ) -> Result<(), NoFaltaError> {
        Self::require_initialized(&env)?;
        merchant.require_auth();

        let i_key = DataKey::Invoice(invoice_id);
        let mut invoice: PosInvoice = env
            .storage()
            .persistent()
            .get(&i_key)
            .ok_or(NoFaltaError::InvoiceNotFound)?;

        if invoice.merchant != merchant {
            return Err(NoFaltaError::Unauthorized);
        }
        if invoice.status != InvoiceStatus::Open {
            return Err(NoFaltaError::InvoiceNotOpen);
        }

        invoice.status = InvoiceStatus::Cancelled;
        env.storage().persistent().set(&i_key, &invoice);
        Self::bump_persistent(&env, &i_key);
        Ok(())
    }

    /// Atomically pay an open POS invoice:
    /// 1. Transfers payment from customer to merchant's chosen rail (Crypto Treasury or EUR Anchor Vault).
    /// 2. If linked to an active SKU campaign with available pool balance, streams instant cashback
    ///    from the contract rebate pool straight to the customer.
    /// 3. Updates merchant, customer loyalty, and global protocol telemetry.
    pub fn pay_invoice(
        env: Env,
        payer: Address,
        invoice_id: u64,
    ) -> Result<PosInvoice, NoFaltaError> {
        Self::require_initialized(&env)?;
        payer.require_auth();

        let i_key = DataKey::Invoice(invoice_id);
        let mut invoice: PosInvoice = env
            .storage()
            .persistent()
            .get(&i_key)
            .ok_or(NoFaltaError::InvoiceNotFound)?;

        if invoice.status != InvoiceStatus::Open {
            return Err(NoFaltaError::InvoiceNotOpen);
        }
        let now = env.ledger().timestamp();
        if now > invoice.expires_at {
            return Err(NoFaltaError::InvoiceExpired);
        }

        let m_key = DataKey::Merchant(invoice.merchant.clone());
        let mut profile: MerchantProfile = env
            .storage()
            .persistent()
            .get(&m_key)
            .ok_or(NoFaltaError::MerchantNotFound)?;

        let token_addr = Self::get_payment_token(&env)?;
        let token_client = token::Client::new(&env, &token_addr);

        // Route payment to either Merchant's Stellar treasury or Merchant's EUR anchor settlement vault
        let destination = match profile.settlement_mode {
            SettlementMode::KeepCrypto => profile.merchant.clone(),
            SettlementMode::AutoSettleEur => profile.eur_settlement_vault.clone(),
        };
        token_client.transfer(&payer, &destination, &invoice.amount);

        // Compute & pay programmable SKU cashback if campaign is active and funded
        let mut cashback_paid: i128 = 0;
        if invoice.campaign_id != 0 {
            let c_key = DataKey::Campaign(invoice.campaign_id);
            if let Some(mut campaign) = env
                .storage()
                .persistent()
                .get::<DataKey, IncentiveCampaign>(&c_key)
            {
                if campaign.active && campaign.pool_balance > 0 {
                    let target_cashback = invoice
                        .amount
                        .checked_mul(campaign.cashback_bps as i128)
                        .ok_or(NoFaltaError::Overflow)?
                        / BPS_DENOMINATOR;

                    let actual = if target_cashback > campaign.pool_balance {
                        campaign.pool_balance
                    } else {
                        target_cashback
                    };

                    if actual > 0 {
                        token_client.transfer(&env.current_contract_address(), &payer, &actual);
                        campaign.pool_balance -= actual;
                        campaign.total_distributed = campaign
                            .total_distributed
                            .checked_add(actual)
                            .ok_or(NoFaltaError::Overflow)?;
                        campaign.redemptions += 1;
                        cashback_paid = actual;

                        env.storage().persistent().set(&c_key, &campaign);
                        Self::bump_persistent(&env, &c_key);
                    }
                }
            }
        }

        // Update invoice state
        invoice.status = InvoiceStatus::Paid;
        invoice.payer = Some(payer.clone());
        invoice.settlement_used = profile.settlement_mode;
        invoice.cashback_paid = cashback_paid;
        invoice.paid_at = now;
        env.storage().persistent().set(&i_key, &invoice);
        Self::bump_persistent(&env, &i_key);

        // Update merchant analytics
        profile.total_volume = profile
            .total_volume
            .checked_add(invoice.amount)
            .ok_or(NoFaltaError::Overflow)?;
        match profile.settlement_mode {
            SettlementMode::KeepCrypto => {
                profile.total_crypto_kept = profile
                    .total_crypto_kept
                    .checked_add(invoice.amount)
                    .ok_or(NoFaltaError::Overflow)?;
            }
            SettlementMode::AutoSettleEur => {
                profile.total_eur_routed = profile
                    .total_eur_routed
                    .checked_add(invoice.amount)
                    .ok_or(NoFaltaError::Overflow)?;
            }
        }
        profile.total_cashback_paid = profile
            .total_cashback_paid
            .checked_add(cashback_paid)
            .ok_or(NoFaltaError::Overflow)?;
        profile.invoices_paid += 1;
        env.storage().persistent().set(&m_key, &profile);
        Self::bump_persistent(&env, &m_key);

        // Update customer cumulative loyalty rebate received
        let l_key = DataKey::CustomerLoyalty(payer.clone());
        let prev_loyalty: i128 = env.storage().persistent().get(&l_key).unwrap_or(0);
        let new_loyalty = prev_loyalty
            .checked_add(cashback_paid)
            .ok_or(NoFaltaError::Overflow)?;
        env.storage().persistent().set(&l_key, &new_loyalty);
        Self::bump_persistent(&env, &l_key);

        // Update global protocol stats
        let g_vol: i128 = env
            .storage()
            .instance()
            .get(&DataKey::TotalVolume)
            .unwrap_or(0);
        let g_cb: i128 = env
            .storage()
            .instance()
            .get(&DataKey::TotalCashback)
            .unwrap_or(0);
        env.storage().instance().set(
            &DataKey::TotalVolume,
            &(g_vol
                .checked_add(invoice.amount)
                .ok_or(NoFaltaError::Overflow)?),
        );
        env.storage().instance().set(
            &DataKey::TotalCashback,
            &(g_cb
                .checked_add(cashback_paid)
                .ok_or(NoFaltaError::Overflow)?),
        );
        Self::bump_instance(&env);

        InvoicePaidEvent {
            invoice_id,
            merchant: invoice.merchant.clone(),
            payer,
            amount: invoice.amount,
            cashback_paid,
            settlement_mode: profile.settlement_mode,
        }
        .publish(&env);

        Ok(invoice)
    }

    // ---------- Read-only queries ----------

    pub fn get_stats(env: Env) -> Result<ProtocolStats, NoFaltaError> {
        Self::require_initialized(&env)?;
        Ok(ProtocolStats {
            token: Self::get_payment_token(&env)?,
            merchant_count: env
                .storage()
                .instance()
                .get(&DataKey::MerchantCount)
                .unwrap_or(0),
            campaign_count: env
                .storage()
                .instance()
                .get(&DataKey::CampaignCount)
                .unwrap_or(0),
            invoice_count: env
                .storage()
                .instance()
                .get(&DataKey::InvoiceCount)
                .unwrap_or(0),
            total_volume: env
                .storage()
                .instance()
                .get(&DataKey::TotalVolume)
                .unwrap_or(0),
            total_cashback_paid: env
                .storage()
                .instance()
                .get(&DataKey::TotalCashback)
                .unwrap_or(0),
        })
    }

    pub fn get_merchant(env: Env, merchant: Address) -> Result<MerchantProfile, NoFaltaError> {
        Self::require_initialized(&env)?;
        env.storage()
            .persistent()
            .get(&DataKey::Merchant(merchant))
            .ok_or(NoFaltaError::MerchantNotFound)
    }

    pub fn get_campaign(env: Env, campaign_id: u64) -> Result<IncentiveCampaign, NoFaltaError> {
        Self::require_initialized(&env)?;
        env.storage()
            .persistent()
            .get(&DataKey::Campaign(campaign_id))
            .ok_or(NoFaltaError::CampaignNotFound)
    }

    pub fn get_invoice(env: Env, invoice_id: u64) -> Result<PosInvoice, NoFaltaError> {
        Self::require_initialized(&env)?;
        env.storage()
            .persistent()
            .get(&DataKey::Invoice(invoice_id))
            .ok_or(NoFaltaError::InvoiceNotFound)
    }

    pub fn get_merchant_campaigns(env: Env, merchant: Address) -> Vec<IncentiveCampaign> {
        let ids: Vec<u64> = env
            .storage()
            .persistent()
            .get(&DataKey::MerchantCampaigns(merchant))
            .unwrap_or_else(|| Vec::new(&env));
        let mut out = Vec::new(&env);
        for id in ids.iter() {
            if let Some(c) = env.storage().persistent().get(&DataKey::Campaign(id)) {
                out.push_back(c);
            }
        }
        out
    }

    pub fn get_merchant_invoices(env: Env, merchant: Address) -> Vec<PosInvoice> {
        let ids: Vec<u64> = env
            .storage()
            .persistent()
            .get(&DataKey::MerchantInvoices(merchant))
            .unwrap_or_else(|| Vec::new(&env));
        let mut out = Vec::new(&env);
        for id in ids.iter() {
            if let Some(inv) = env.storage().persistent().get(&DataKey::Invoice(id)) {
                out.push_back(inv);
            }
        }
        out
    }

    pub fn get_customer_loyalty(env: Env, customer: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::CustomerLoyalty(customer))
            .unwrap_or(0)
    }

    // ---------- Internal helpers ----------

    fn require_initialized(env: &Env) -> Result<(), NoFaltaError> {
        if !env.storage().instance().has(&DataKey::Admin) {
            return Err(NoFaltaError::NotInitialized);
        }
        Ok(())
    }

    fn get_payment_token(env: &Env) -> Result<Address, NoFaltaError> {
        env.storage()
            .instance()
            .get(&DataKey::PaymentToken)
            .ok_or(NoFaltaError::NotInitialized)
    }

    fn bump_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(LEDGER_THRESHOLD, LEDGER_BUMP);
    }

    fn bump_persistent(env: &Env, key: &DataKey) {
        env.storage()
            .persistent()
            .extend_ttl(key, LEDGER_THRESHOLD, LEDGER_BUMP);
    }
}

#[cfg(test)]
mod test;
