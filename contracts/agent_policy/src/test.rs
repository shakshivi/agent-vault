#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    Address, BytesN, Env,
};

fn setup() -> (Env, AgentPolicyContractClient<'static>, Address, Address, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();

    let owner = Address::generate(&env);
    let agent = Address::generate(&env);
    let recipient = Address::generate(&env);

    let asset_admin = Address::generate(&env);
    let stellar_asset = env.register_stellar_asset_contract_v2(asset_admin.clone());
    let asset_id = stellar_asset.address();

    let contract_id = env.register(AgentPolicyContract, ());
    let client = AgentPolicyContractClient::new(&env, &contract_id);

    client.init(&owner, &asset_id);

    // Fund escrow contract with 100 units (7 decimals)
    let sac = StellarAssetClient::new(&env, &asset_id);
    sac.mint(&contract_id, &1_000_000_000);

    (env, client, owner, agent, recipient, asset_id)
}

#[test]
fn test_set_policy_valid() {
    let (env, client, _owner, agent, _recipient, _asset) = setup();
    let expiry = env.ledger().timestamp() + 86_400 * 7;

    client.set_policy(&agent, &50_000_000, &expiry);
    let policy = client.get_policy(&agent).unwrap();
    assert_eq!(policy.daily_limit, 50_000_000);
    assert_eq!(policy.spent_today, 0);
    assert!(policy.active);
}

#[test]
fn test_pay_within_limit_succeeds() {
    let (env, client, _owner, agent, recipient, asset_id) = setup();
    let expiry = env.ledger().timestamp() + 86_400 * 7;
    client.set_policy(&agent, &50_000_000, &expiry);

    let nonce = BytesN::from_array(&env, &[1u8; 32]);
    client.pay(&agent, &recipient, &20_000_000, &nonce);

    let token_client = TokenClient::new(&env, &asset_id);
    assert_eq!(token_client.balance(&recipient), 20_000_000);
    assert_eq!(client.get_policy(&agent).unwrap().spent_today, 20_000_000);
}

#[test]
#[should_panic(expected = "Error(Contract, #7)")]
fn test_pay_exceeds_limit_reverts() {
    let (env, client, _owner, agent, recipient, _asset) = setup();
    let expiry = env.ledger().timestamp() + 86_400 * 7;
    client.set_policy(&agent, &50_000_000, &expiry);

    let nonce = BytesN::from_array(&env, &[2u8; 32]);
    client.pay(&agent, &recipient, &60_000_000, &nonce);
}

#[test]
#[should_panic(expected = "Error(Contract, #5)")]
fn test_revoke_blocks_pay() {
    let (env, client, _owner, agent, recipient, _asset) = setup();
    let expiry = env.ledger().timestamp() + 86_400 * 7;
    client.set_policy(&agent, &50_000_000, &expiry);
    client.revoke_policy(&agent);

    let nonce = BytesN::from_array(&env, &[3u8; 32]);
    client.pay(&agent, &recipient, &10_000_000, &nonce);
}

#[test]
#[should_panic(expected = "Error(Contract, #8)")]
fn test_replay_nonce_reverts() {
    let (env, client, _owner, agent, recipient, _asset) = setup();
    let expiry = env.ledger().timestamp() + 86_400 * 7;
    client.set_policy(&agent, &50_000_000, &expiry);

    let nonce = BytesN::from_array(&env, &[4u8; 32]);
    client.pay(&agent, &recipient, &10_000_000, &nonce);
    client.pay(&agent, &recipient, &10_000_000, &nonce);
}

#[test]
fn test_window_resets_after_24h() {
    let (env, client, _owner, agent, recipient, _asset) = setup();
    let start = env.ledger().timestamp();
    let expiry = start + 86_400 * 7;
    client.set_policy(&agent, &50_000_000, &expiry);

    client.pay(&agent, &recipient, &40_000_000, &BytesN::from_array(&env, &[5u8; 32]));
    assert_eq!(client.get_policy(&agent).unwrap().spent_today, 40_000_000);

    // Advance ledger by 24h
    env.ledger().set_timestamp(start + 86_400);
    client.pay(&agent, &recipient, &30_000_000, &BytesN::from_array(&env, &[6u8; 32]));
    assert_eq!(client.get_policy(&agent).unwrap().spent_today, 30_000_000);
}
