#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, String,
};

fn setup_env() -> (
    Env,
    NoFaltaPayContractClient<'static>,
    Address,
    Address,
    Address,
    Address,
    Address,
) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_766_500_000;
    });

    let admin = Address::generate(&env);
    let merchant = Address::generate(&env);
    let eur_vault = Address::generate(&env);
    let customer = Address::generate(&env);

    let token_admin = Address::generate(&env);
    let token_contract = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = token_contract.address();

    let sac_admin = StellarAssetClient::new(&env, &token_id);
    // Mint 10,000 XLM (in stroops, 10^7 per unit) to merchant and customer
    sac_admin.mint(&merchant, &100_000_000_000);
    sac_admin.mint(&customer, &100_000_000_000);

    let contract_id = env.register(NoFaltaPayContract, ());
    let client = NoFaltaPayContractClient::new(&env, &contract_id);
    client.initialize(&admin, &token_id);

    (env, client, token_id, admin, merchant, eur_vault, customer)
}

#[test]
fn test_initialize_twice_fails() {
    let (_env, client, token_id, admin, _, _, _) = setup_env();
    let res = client.try_initialize(&admin, &token_id);
    assert_eq!(res, Err(Ok(NoFaltaError::AlreadyInitialized)));
}

#[test]
fn test_full_pos_checkout_with_keep_crypto_and_cashback() {
    let (env, client, token_id, _, merchant, eur_vault, customer) = setup_env();
    let token = TokenClient::new(&env, &token_id);

    // 1. Merchant registers with KeepCrypto mode
    let profile = client.register_merchant(
        &merchant,
        &String::from_str(&env, "Tapas Sol Madrid"),
        &String::from_str(&env, "Agora POS XML"),
        &SettlementMode::KeepCrypto,
        &eur_vault,
    );
    assert_eq!(profile.settlement_mode, SettlementMode::KeepCrypto);

    // 2. Merchant creates 12% cashback campaign for overstocked IPA kegs, funded with 500 XLM
    let campaign_id = client.create_campaign(
        &merchant,
        &String::from_str(&env, "SKU-IPA-042"),
        &String::from_str(&env, "Craft IPA 500ml (Overstock)"),
        &1_200, // 12%
        &5_000_000_000,
    );
    assert_eq!(campaign_id, 1);

    // 3. POS creates invoice for 100 XLM (1_000_000_000 stroops)
    let invoice_id = client.create_invoice(
        &merchant,
        &String::from_str(&env, "AGORA-2026-0091"),
        &String::from_str(&env, "SKU-IPA-042"),
        &1_000_000_000,
        &campaign_id,
        &900,
    );
    assert_eq!(invoice_id, 1);

    let merchant_before = token.balance(&merchant);
    let customer_before = token.balance(&customer);

    // 4. Customer pays invoice atomically
    let paid = client.pay_invoice(&customer, &invoice_id);
    assert_eq!(paid.status, InvoiceStatus::Paid);
    assert_eq!(paid.cashback_paid, 120_000_000); // 12 XLM cashback
    assert_eq!(paid.settlement_used, SettlementMode::KeepCrypto);

    // Merchant received 100 XLM; Customer paid 100 XLM and instantly got 12 XLM back (-88 XLM net)
    assert_eq!(token.balance(&merchant), merchant_before + 1_000_000_000);
    assert_eq!(
        token.balance(&customer),
        customer_before - 1_000_000_000 + 120_000_000
    );
    assert_eq!(token.balance(&eur_vault), 0);

    // Verify campaign & merchant telemetry
    let campaign = client.get_campaign(&campaign_id);
    assert_eq!(campaign.pool_balance, 5_000_000_000 - 120_000_000);
    assert_eq!(campaign.redemptions, 1);
    assert_eq!(client.get_customer_loyalty(&customer), 120_000_000);

    let stats = client.get_stats();
    assert_eq!(stats.merchant_count, 1);
    assert_eq!(stats.campaign_count, 1);
    assert_eq!(stats.invoice_count, 1);
    assert_eq!(stats.total_volume, 1_000_000_000);
    assert_eq!(stats.total_cashback_paid, 120_000_000);
}

#[test]
fn test_auto_settle_eur_routes_to_anchor_vault() {
    let (env, client, token_id, _, merchant, eur_vault, customer) = setup_env();
    let token = TokenClient::new(&env, &token_id);

    client.register_merchant(
        &merchant,
        &String::from_str(&env, "Cafe Mercado Barcelona"),
        &String::from_str(&env, "Square CSV"),
        &SettlementMode::AutoSettleEur,
        &eur_vault,
    );

    let invoice_id = client.create_invoice(
        &merchant,
        &String::from_str(&env, "SQ-8812"),
        &String::from_str(&env, "MENU-DIA"),
        &250_000_000, // 25 XLM
        &0,
        &600,
    );

    let paid = client.pay_invoice(&customer, &invoice_id);
    assert_eq!(paid.settlement_used, SettlementMode::AutoSettleEur);
    assert_eq!(paid.cashback_paid, 0);
    assert_eq!(token.balance(&eur_vault), 250_000_000);

    let profile = client.get_merchant(&merchant);
    assert_eq!(profile.total_eur_routed, 250_000_000);
    assert_eq!(profile.total_crypto_kept, 0);
}

#[test]
fn test_cashback_caps_at_remaining_pool_balance() {
    let (env, client, _token_id, _, merchant, eur_vault, customer) = setup_env();

    client.register_merchant(
        &merchant,
        &String::from_str(&env, "Bodega Norte"),
        &String::from_str(&env, "Agora POS XML"),
        &SettlementMode::KeepCrypto,
        &eur_vault,
    );

    // 20% cashback on 100 XLM would be 20 XLM, but pool only has 5 XLM
    let campaign_id = client.create_campaign(
        &merchant,
        &String::from_str(&env, "WINE-RIOJA-19"),
        &String::from_str(&env, "Rioja Reserva 2019"),
        &2_000,
        &50_000_000, // 5 XLM
    );

    let invoice_id = client.create_invoice(
        &merchant,
        &String::from_str(&env, "AG-501"),
        &String::from_str(&env, "WINE-RIOJA-19"),
        &1_000_000_000, // 100 XLM
        &campaign_id,
        &900,
    );

    let paid = client.pay_invoice(&customer, &invoice_id);
    assert_eq!(paid.cashback_paid, 50_000_000); // Capped cleanly at 5 XLM
    assert_eq!(client.get_campaign(&campaign_id).pool_balance, 0);
}

#[test]
fn test_double_pay_and_expired_invoice_rejected() {
    let (env, client, _, _, merchant, eur_vault, customer) = setup_env();

    client.register_merchant(
        &merchant,
        &String::from_str(&env, "Panaderia Central"),
        &String::from_str(&env, "CSV"),
        &SettlementMode::KeepCrypto,
        &eur_vault,
    );

    let inv1 = client.create_invoice(
        &merchant,
        &String::from_str(&env, "T-1"),
        &String::from_str(&env, "CROISSANT"),
        &50_000_000,
        &0,
        &300,
    );
    client.pay_invoice(&customer, &inv1);

    // Paying again must fail
    let double_pay = client.try_pay_invoice(&customer, &inv1);
    assert_eq!(double_pay, Err(Ok(NoFaltaError::InvoiceNotOpen)));

    // Expired invoice must fail
    let inv2 = client.create_invoice(
        &merchant,
        &String::from_str(&env, "T-2"),
        &String::from_str(&env, "BAGUETTE"),
        &30_000_000,
        &0,
        &60,
    );
    env.ledger().with_mut(|li| {
        li.timestamp += 61;
    });
    let expired = client.try_pay_invoice(&customer, &inv2);
    assert_eq!(expired, Err(Ok(NoFaltaError::InvoiceExpired)));
}

#[test]
fn test_cancel_invoice_and_withdraw_pool() {
    let (env, client, token_id, _, merchant, eur_vault, customer) = setup_env();
    let token = TokenClient::new(&env, &token_id);

    client.register_merchant(
        &merchant,
        &String::from_str(&env, "Bar Mar"),
        &String::from_str(&env, "Agora POS XML"),
        &SettlementMode::KeepCrypto,
        &eur_vault,
    );

    let cid = client.create_campaign(
        &merchant,
        &String::from_str(&env, "TAPAS-01"),
        &String::from_str(&env, "Patatas Bravas"),
        &1_000,
        &200_000_000,
    );

    let inv = client.create_invoice(
        &merchant,
        &String::from_str(&env, "BM-12"),
        &String::from_str(&env, "TAPAS-01"),
        &100_000_000,
        &cid,
        &900,
    );

    client.cancel_invoice(&merchant, &inv);
    assert_eq!(client.get_invoice(&inv).status, InvoiceStatus::Cancelled);
    assert_eq!(
        client.try_pay_invoice(&customer, &inv),
        Err(Ok(NoFaltaError::InvoiceNotOpen))
    );

    // Top up and withdraw from campaign pool
    let new_bal = client.fund_campaign(&merchant, &cid, &100_000_000);
    assert_eq!(new_bal, 300_000_000);

    let bal_before = token.balance(&merchant);
    let rem = client.withdraw_campaign_pool(&merchant, &cid, &150_000_000);
    assert_eq!(rem, 150_000_000);
    assert_eq!(token.balance(&merchant), bal_before + 150_000_000);

    // Over-withdrawal fails
    assert_eq!(
        client.try_withdraw_campaign_pool(&merchant, &cid, &200_000_000),
        Err(Ok(NoFaltaError::InsufficientPoolBalance))
    );
}

#[test]
fn test_invalid_cashback_bps_rejected() {
    let (env, client, _, _, merchant, eur_vault, _) = setup_env();
    client.register_merchant(
        &merchant,
        &String::from_str(&env, "Shop"),
        &String::from_str(&env, "CSV"),
        &SettlementMode::KeepCrypto,
        &eur_vault,
    );

    assert_eq!(
        client.try_create_campaign(
            &merchant,
            &String::from_str(&env, "BAD-0"),
            &String::from_str(&env, "Zero"),
            &0,
            &0
        ),
        Err(Ok(NoFaltaError::InvalidCashbackBps))
    );
    assert_eq!(
        client.try_create_campaign(
            &merchant,
            &String::from_str(&env, "BAD-HI"),
            &String::from_str(&env, "Too High"),
            &5_001,
            &0
        ),
        Err(Ok(NoFaltaError::InvalidCashbackBps))
    );
}

#[test]
fn test_switch_settlement_mode_live() {
    let (env, client, _, _, merchant, eur_vault, _) = setup_env();
    let alt_vault = Address::generate(&env);

    client.register_merchant(
        &merchant,
        &String::from_str(&env, "Hotel Sol"),
        &String::from_str(&env, "Agora POS XML"),
        &SettlementMode::KeepCrypto,
        &eur_vault,
    );

    let updated = client.set_settlement_mode(&merchant, &SettlementMode::AutoSettleEur, &alt_vault);
    assert_eq!(updated.settlement_mode, SettlementMode::AutoSettleEur);
    assert_eq!(updated.eur_settlement_vault, alt_vault);
}
