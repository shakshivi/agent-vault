#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, token, Address, BytesN, Env,
};

const DAY_SECONDS: u64 = 86_400;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    InvalidAmount = 3,
    PolicyNotFound = 4,
    PolicyInactive = 5,
    PolicyExpired = 6,
    LimitExceeded = 7,
    NonceAlreadyUsed = 8,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Policy {
    pub daily_limit: i128,
    pub spent_today: i128,
    pub window_start: u64,
    pub expiry_ts: u64,
    pub active: bool,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Owner,
    Asset,
    Policy(Address),
    UsedNonce(BytesN<32>),
}

#[contract]
pub struct AgentPolicyContract;

#[contractimpl]
impl AgentPolicyContract {
    /// Initialize the policy contract with the smart account owner and payment asset (e.g., USDC).
    pub fn init(env: Env, owner: Address, asset: Address) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Owner) {
            return Err(Error::AlreadyInitialized);
        }
        owner.require_auth();
        env.storage().instance().set(&DataKey::Owner, &owner);
        env.storage().instance().set(&DataKey::Asset, &asset);
        Ok(())
    }

    /// Create or update a spending policy for an autonomous AI agent.
    pub fn set_policy(
        env: Env,
        agent: Address,
        daily_limit: i128,
        expiry_ts: u64,
    ) -> Result<(), Error> {
        let owner: Address = env
            .storage()
            .instance()
            .get(&DataKey::Owner)
            .ok_or(Error::NotInitialized)?;
        owner.require_auth();

        if daily_limit < 0 {
            return Err(Error::InvalidAmount);
        }

        let now = env.ledger().timestamp();
        let policy = Policy {
            daily_limit,
            spent_today: 0,
            window_start: now,
            expiry_ts,
            active: true,
        };
        env.storage()
            .persistent()
            .set(&DataKey::Policy(agent), &policy);
        Ok(())
    }

    /// Immediately revoke an agent's spending policy.
    pub fn revoke_policy(env: Env, agent: Address) -> Result<(), Error> {
        let owner: Address = env
            .storage()
            .instance()
            .get(&DataKey::Owner)
            .ok_or(Error::NotInitialized)?;
        owner.require_auth();

        let key = DataKey::Policy(agent);
        let mut policy: Policy = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(Error::PolicyNotFound)?;
        policy.active = false;
        policy.daily_limit = 0;
        env.storage().persistent().set(&key, &policy);
        Ok(())
    }

    /// Execute a delegated x402 payment on behalf of the owner.
    pub fn pay(
        env: Env,
        agent: Address,
        to: Address,
        amount: i128,
        nonce: BytesN<32>,
    ) -> Result<(), Error> {
        agent.require_auth();

        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let nonce_key = DataKey::UsedNonce(nonce);
        if env.storage().temporary().has(&nonce_key) {
            return Err(Error::NonceAlreadyUsed);
        }

        let policy_key = DataKey::Policy(agent);
        let mut policy: Policy = env
            .storage()
            .persistent()
            .get(&policy_key)
            .ok_or(Error::PolicyNotFound)?;

        if !policy.active {
            return Err(Error::PolicyInactive);
        }

        let now = env.ledger().timestamp();
        if now > policy.expiry_ts {
            return Err(Error::PolicyExpired);
        }

        // Reset daily window after 24 hours
        if now >= policy.window_start.saturating_add(DAY_SECONDS) {
            policy.spent_today = 0;
            policy.window_start = now;
        }

        let new_spent = policy
            .spent_today
            .checked_add(amount)
            .ok_or(Error::LimitExceeded)?;
        if new_spent > policy.daily_limit {
            return Err(Error::LimitExceeded);
        }

        policy.spent_today = new_spent;
        env.storage().persistent().set(&policy_key, &policy);

        // Mark nonce used for replay protection
        env.storage().temporary().set(&nonce_key, &true);

        // Transfer funds from this escrow contract to the API recipient
        let asset: Address = env
            .storage()
            .instance()
            .get(&DataKey::Asset)
            .ok_or(Error::NotInitialized)?;
        let token_client = token::Client::new(&env, &asset);
        token_client.transfer(&env.current_contract_address(), &to, &amount);

        Ok(())
    }

    /// Query the current policy for an agent.
    pub fn get_policy(env: Env, agent: Address) -> Option<Policy> {
        env.storage().persistent().get(&DataKey::Policy(agent))
    }
}

#[cfg(test)]
mod test;
