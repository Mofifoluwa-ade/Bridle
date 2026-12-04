//! Bridle: policy contract. An agent proposes payments; the contract checks them against an
//! owner-signed mandate, holds large ones in a challenge window, and lets watchers flag them.
//!
//! What this file does: every rule in the spec, then, for Base, the signing step. A cleared
//! proposal is `Signing`. The registered executor calls `request_signature` with only the nonce
//! and fee settings; the contract builds the ERC-20 `transfer` itself (see `evm.rs`) and asks the
//! NEAR Chain Signatures MPC contract to sign it with a key derived for the mandate. The executor
//! broadcasts the signed transaction and reports the hash with `report_execution`.
//! Solana signing (Ed25519) is not built yet.

pub mod evm;

use near_sdk::json_types::{U128, U64};
use near_sdk::store::{IterableMap, LookupMap, LookupSet};
use near_sdk::{
    env, near, require, AccountId, BorshStorageKey, Gas, NearToken, PanicOnDefault, Promise,
    PromiseError,
};

const DAY_NS: u64 = 86_400 * 1_000_000_000;
const SEC_NS: u64 = 1_000_000_000;
const MIN_WINDOW_S: u64 = 60;
const MAX_WINDOW_S: u64 = 86_400;
const MAX_EXPIRY_DAYS: u64 = 30;
const MAX_ALLOWLIST: usize = 50;
/// Smallest watcher bond, whatever the mandate's bond is, so flagging is never free.
const MIN_WATCHER_BOND: u128 = 10_000_000_000_000_000_000_000; // 0.01 NEAR
/// A mandate's storage reserve must start at least this high (on top of its own record).
const MIN_STORAGE_RESERVE: u128 = 50_000_000_000_000_000_000_000; // 0.05 NEAR
/// Bytes charged to the reserve for each stored proposal (its record plus map overhead).
/// Fixed on purpose: `near_sdk::store` collections write lazily, so `env::storage_usage()` does
/// not move inside the call and cannot be measured.
const PROPOSAL_BYTES: u64 = 500;
/// Bytes set aside at proposal time for the signing record a Base payment may later create.
const SIGNING_RECORD_BYTES: u64 = 700;
/// Longest recipient and asset string an agent may submit.
const MAX_RECIPIENT_LEN: usize = 128;
const MAX_ASSET_LEN: usize = 16;

// ── Chain Signatures (testnet) ──
/// NEAR MPC signer. Mainnet is `v1.signer`.
const SIGNER_ID: &str = "v1.signer-prod.testnet";
/// Base Sepolia.
const BASE_CHAIN_ID: u64 = 84_532;
/// Circle USDC on Base Sepolia.
const BASE_USDC: &str = "0x036cbd53842c5426634e7929541ec2318f3dcf7e";
/// The executor picks nonce and fees; these caps bound what a bad executor can burn in gas.
const MAX_GAS_LIMIT: u64 = 250_000;
const MAX_FEE_PER_GAS: u128 = 200_000_000_000; // 200 gwei
const SIGN_GAS: Gas = Gas::from_tgas(230);
const CALLBACK_GAS: Gas = Gas::from_tgas(15);
const LINKDROP_GAS: Gas = Gas::from_tgas(30);
const LINKDROP_ACCOUNT: &str = "testnet";
const LINKDROP_FEE: u128 = 1_000_000_000_000_000_000_000_000; // 1 NEAR
const MAX_FEE_BPS: u16 = 500; // 5% hard ceiling

#[near(serializers = [json, borsh])]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Chain {
    Base,
    Solana,
    /// Native NEAR, paid out by this contract from the mandate's NEAR balance. No signer needed.
    Near,
}

#[near(serializers = [json, borsh])]
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Recipient {
    pub chain: Chain,
    pub address: String,
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum MandateState {
    Active,
    Revoked,
}

/// A loosening (higher cap, lower threshold, shorter window) waits one challenge window.
#[near(serializers = [json, borsh])]
#[derive(Clone)]
pub struct PendingLimits {
    pub per_tx_cap: U128,
    pub daily_cap: U128,
    pub cooling_threshold: U128,
    pub challenge_window_s: u64,
    pub effective_at: U64,
}

#[near(serializers = [json, borsh])]
#[derive(Clone)]
pub struct Mandate {
    pub id: u64,
    pub owner: AccountId,
    pub agent: AccountId,
    pub chains: Vec<Chain>,
    pub assets: Vec<String>,
    pub allowlist: Vec<Recipient>,
    /// Amounts are integers in the asset's smallest unit (USDC: 6 decimals).
    pub per_tx_cap: U128,
    pub daily_cap: U128,
    pub cooling_threshold: U128,
    pub challenge_window_s: u64,
    /// Agent bond required, in yoctoNEAR.
    pub bond: U128,
    pub bond_posted: U128,
    pub expires_at: U64,
    pub state: MandateState,
    pub day_index: u64,
    pub spent_today: U128,
    pub created_at: U64,
    pub pending_limits: Option<PendingLimits>,
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum ProposalStatus {
    /// Blocked by the mandate. `reason` names the rule.
    Rejected,
    /// Above the threshold; waiting out the challenge window.
    Waiting,
    /// At or below the threshold; may be executed now.
    Ready,
    /// A watcher flagged it. Never executes without the owner dismissing the flag.
    Flagged,
    /// Owner confirmed a flag. Agent bond slashed.
    Cancelled,
    /// Owner vetoed it.
    Vetoed,
    /// Flag left unanswered; nothing moved.
    Expired,
    /// Cleared. Waiting for the executor to sign and broadcast.
    Signing,
    Executed,
}

#[near(serializers = [json, borsh])]
#[derive(Clone)]
pub struct Proposal {
    pub id: u64,
    pub mandate_id: u64,
    pub chain: Chain,
    pub asset: String,
    pub amount: U128,
    pub recipient: String,
    pub status: ProposalStatus,
    pub reason: Option<String>,
    pub created_at: U64,
    pub executable_at: U64,
    pub flagger: Option<AccountId>,
    pub flag_reason: Option<String>,
    pub flag_bond: U128,
    pub tx_hash: Option<String>,
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum SigningState {
    /// Sent to the MPC signer, no answer yet.
    Requested,
    /// Signature stored. The executor can assemble and broadcast.
    Signed,
}

/// One per proposal, ever. Its existence is what stops a second signature for the same payment.
#[near(serializers = [json, borsh])]
#[derive(Clone)]
pub struct SigningRecord {
    pub state: SigningState,
    pub nonce: u64,
    /// Hex of the unsigned EIP-1559 transaction the contract built (no 0x prefix).
    pub unsigned_tx: String,
    /// Hex r and s (no 0x prefix) and the recovery id (0 or 1) once signed.
    pub r: Option<String>,
    pub s: Option<String>,
    pub recovery_id: Option<u8>,
}

#[near(serializers = [json])]
pub struct AffinePoint {
    pub affine_point: String,
}

#[near(serializers = [json])]
pub struct ScalarValue {
    pub scalar: String,
}

/// The MPC contract's secp256k1 answer. Other fields (such as `scheme`) are ignored.
#[near(serializers = [json])]
pub struct SignResponse {
    pub big_r: AffinePoint,
    pub s: ScalarValue,
    pub recovery_id: u8,
}

#[near(serializers = [json])]
pub struct Config {
    pub executor: AccountId,
    pub flag_bond_divisor: u64,
}

#[derive(BorshStorageKey)]
#[near]
enum Key {
    Mandates,
    Proposals,
    Signing,
    NearBalances,
    Holds,
    Reserve,
    Sweeps,
    EvmOwners,
    EvmNonces,
}

#[near(contract_state)]
#[derive(PanicOnDefault)]
pub struct Bridle {
    executor: AccountId,
    next_mandate: u64,
    next_proposal: u64,
    mandates: IterableMap<u64, Mandate>,
    proposals: IterableMap<u64, Proposal>,
    signing: IterableMap<u64, SigningRecord>,
    /// NEAR (yoctoNEAR) the owner has funded per mandate, for native NEAR payments.
    near_balances: IterableMap<u64, u128>,
    /// Per mandate: proposals that are Flagged or Signing. Replaces scanning every proposal.
    holds: LookupMap<u64, u64>,
    /// Per mandate: prepaid yoctoNEAR that pays for the storage its proposals use. A mandate with
    /// no entry predates this field and is not charged.
    reserve: LookupMap<u64, u128>,
    /// Proposal ids that are owner withdrawals from the mandate's Base address, not agent payments.
    sweeps: LookupSet<u64>,
    /// Slashed funds that are kept in the contract for good (the burn share).
    burned: u128,
    /// Optional EVM owner address (lowercase 0x...) per mandate for relayed MetaMask/EVM owners.
    evm_owners: LookupMap<u64, String>,
    /// Replay-protection nonce per lowercase 0x... EVM owner address.
    evm_nonces: LookupMap<String, u64>,
    /// Account receiving protocol fees (defaults to executor, configurable by contract owner).
    treasury: AccountId,
    /// Flat fee (yoctoNEAR) charged when creating a mandate. Defaults to 0.
    mandate_fee_yocto: u128,
    /// Flat fee (yoctoNEAR) charged by `create_linkdrop`. Defaults to 0.
    claim_fee_yocto: u128,
    /// Fee in basis points (max 500 = 5%) taken from native NEAR mandate payments. Defaults to 0.
    native_fee_bps: u16,
    /// Cumulative protocol fees collected in yoctoNEAR.
    fees_collected: u128,
}

#[near(serializers = [json])]
pub struct FeeConfig {
    pub treasury: AccountId,
    pub mandate_fee: U128,
    pub claim_fee: U128,
    pub native_fee_bps: u16,
    pub fees_collected: U128,
}

/// State layout before the audit fixes. Used only by `migrate`.
#[near(serializers = [borsh])]
struct BridleV3 {
    executor: AccountId,
    next_mandate: u64,
    next_proposal: u64,
    mandates: IterableMap<u64, Mandate>,
    proposals: IterableMap<u64, Proposal>,
    signing: IterableMap<u64, SigningRecord>,
    near_balances: IterableMap<u64, u128>,
}

/// Each mandate gets its own Base address: the signer derives it from this contract's account
/// id and this path.
fn derivation_path(mandate_id: u64) -> String {
    format!("bridle-{}", mandate_id)
}

fn event(name: &str, data: String) {
    env::log_str(&format!(
        "EVENT_JSON:{{\"standard\":\"bridle\",\"version\":\"1.0.0\",\"event\":\"{}\",\"data\":{}}}",
        name, data
    ));
}

#[near]
impl Bridle {
    #[init]
    pub fn new(executor: AccountId) -> Self {
        Self {
            executor: executor.clone(),
            next_mandate: 1,
            next_proposal: 1,
            mandates: IterableMap::new(Key::Mandates),
            proposals: IterableMap::new(Key::Proposals),
            signing: IterableMap::new(Key::Signing),
            near_balances: IterableMap::new(Key::NearBalances),
            holds: LookupMap::new(Key::Holds),
            reserve: LookupMap::new(Key::Reserve),
            sweeps: LookupSet::new(Key::Sweeps),
            burned: 0,
            evm_owners: LookupMap::new(Key::EvmOwners),
            evm_nonces: LookupMap::new(Key::EvmNonces),
            treasury: executor,
            mandate_fee_yocto: 0,
            claim_fee_yocto: 0,
            native_fee_bps: 0,
            fees_collected: 0,
        }
    }

    /// Upgrade a contract deployed with the native NEAR payments layout. Keeps every mandate,
    /// proposal, signing record and NEAR balance, and counts the proposals that are Flagged or
    /// Signing (one pass over the proposals, so run it while there are few). Call once, by the
    /// contract account, right after deploying the new code.
    #[private]
    #[init(ignore_state)]
    pub fn migrate() -> Self {
        let old: BridleV3 = env::state_read().unwrap_or_else(|| env::panic_str("no old state"));
        let mut holds: LookupMap<u64, u64> = LookupMap::new(Key::Holds);
        for p in old.proposals.values() {
            if matches!(p.status, ProposalStatus::Flagged | ProposalStatus::Signing) {
                let n = holds.get(&p.mandate_id).copied().unwrap_or(0);
                holds.insert(p.mandate_id, n + 1);
            }
        }
        Self {
            executor: old.executor.clone(),
            next_mandate: old.next_mandate,
            next_proposal: old.next_proposal,
            mandates: old.mandates,
            proposals: old.proposals,
            signing: old.signing,
            near_balances: old.near_balances,
            holds,
            reserve: LookupMap::new(Key::Reserve),
            sweeps: LookupSet::new(Key::Sweeps),
            burned: 0,
            evm_owners: LookupMap::new(Key::EvmOwners),
            evm_nonces: LookupMap::new(Key::EvmNonces),
            treasury: old.executor,
            mandate_fee_yocto: 0,
            claim_fee_yocto: 0,
            native_fee_bps: 0,
            fees_collected: 0,
        }
    }

    /// Configure protocol fees and treasury recipient. Contract account only.
    #[private]
    pub fn set_fees(
        &mut self,
        treasury: AccountId,
        mandate_fee: U128,
        claim_fee: U128,
        native_fee_bps: u16,
    ) {
        require!(native_fee_bps <= MAX_FEE_BPS, "native fee bps exceeds 5% cap");
        self.treasury = treasury;
        self.mandate_fee_yocto = mandate_fee.0;
        self.claim_fee_yocto = claim_fee.0;
        self.native_fee_bps = native_fee_bps;
        event(
            "fees_updated",
            format!(
                "{{\"treasury\":\"{}\",\"mandate_fee\":\"{}\",\"claim_fee\":\"{}\",\"native_fee_bps\":{}}}",
                self.treasury, self.mandate_fee_yocto, self.claim_fee_yocto, self.native_fee_bps
            ),
        );
    }

    /// Claim-link wrapper that takes `claim_fee_yocto` for the treasury and forwards the rest
    /// (at least 1 NEAR + claim amount) to NEAR's linkdrop contract (`send`).
    #[payable]
    pub fn create_linkdrop(&mut self, public_key: near_sdk::PublicKey) -> Promise {
        let attached = env::attached_deposit().as_yoctonear();
        require!(
            attached > LINKDROP_FEE + self.claim_fee_yocto,
            "attach more than 1 NEAR plus the Bridle claim fee"
        );
        let forward = attached - self.claim_fee_yocto;
        if self.claim_fee_yocto > 0 {
            self.fees_collected += self.claim_fee_yocto;
            Promise::new(self.treasury.clone())
                .transfer(NearToken::from_yoctonear(self.claim_fee_yocto))
                .detach();
        }
        let linkdrop: AccountId = LINKDROP_ACCOUNT.parse().unwrap();
        let args = near_sdk::serde_json::json!({ "public_key": public_key }).to_string().into_bytes();
        Promise::new(linkdrop).function_call(
            "send".to_string(),
            args,
            NearToken::from_yoctonear(forward),
            LINKDROP_GAS,
        )
    }

    // ───────────── owner: mandates ─────────────

    /// Sign a mandate. Empty allowlist denies everything. Attach NEAR: it pays for the mandate's
    /// own storage and the rest becomes its storage reserve, which pays for the storage of every
    /// proposal the agent makes (blocked ones too). The owner can top it up and, once the mandate
    /// is over, take back what is left.
    #[payable]
    #[allow(clippy::too_many_arguments)]
    pub fn create_mandate(
        &mut self,
        agent: AccountId,
        chains: Vec<Chain>,
        assets: Vec<String>,
        allowlist: Vec<Recipient>,
        per_tx_cap: U128,
        daily_cap: U128,
        cooling_threshold: U128,
        challenge_window_s: u64,
        bond: U128,
        expiry_days: u64,
    ) -> Mandate {
        self.create_mandate_inner(
            env::predecessor_account_id(),
            agent,
            chains,
            assets,
            allowlist,
            per_tx_cap,
            daily_cap,
            cooling_threshold,
            challenge_window_s,
            bond,
            expiry_days,
        )
    }

    /// Relayed EVM-owner version of `create_mandate`. The relayer attaches the NEAR storage
    /// deposit and pays NEAR gas, while the EVM owner authorizes the rule with an EIP-191
    /// signature verified on-chain via `env::ecrecover`.
    #[payable]
    #[allow(clippy::too_many_arguments)]
    pub fn create_mandate_evm(
        &mut self,
        agent: AccountId,
        chains: Vec<Chain>,
        assets: Vec<String>,
        allowlist: Vec<Recipient>,
        per_tx_cap: U128,
        daily_cap: U128,
        cooling_threshold: U128,
        challenge_window_s: u64,
        bond: U128,
        expiry_days: u64,
        evm_owner: String,
        nonce: u64,
        deadline_ms: u64,
        signature: String,
    ) -> Mandate {
        let action = Self::format_create_action(
            &agent,
            &chains,
            &assets,
            &allowlist,
            per_tx_cap,
            daily_cap,
            cooling_threshold,
            challenge_window_s,
            bond,
            expiry_days,
        );
        let norm = self.verify_evm_action(&evm_owner, nonce, deadline_ms, &action, &signature);
        let m = self.create_mandate_inner(
            env::predecessor_account_id(),
            agent,
            chains,
            assets,
            allowlist,
            per_tx_cap,
            daily_cap,
            cooling_threshold,
            challenge_window_s,
            bond,
            expiry_days,
        );
        self.evm_owners.insert(m.id, norm.clone());
        event("evm_owner_set", format!("{{\"id\":{},\"evm_owner\":\"{}\"}}", m.id, norm));
        m
    }

    /// Instant revoke. Nothing that is not yet signed can move again. This is a single write on
    /// purpose: it never loops over proposals, so nobody can make it too expensive to call.
    /// Proposals still waiting are closed afterwards with `close_dead_proposal`.
    pub fn revoke(&mut self, mandate_id: u64) {
        let m = self.mandate(mandate_id);
        require!(env::predecessor_account_id() == m.owner, "only the owner can revoke");
        self.revoke_inner(mandate_id, m);
    }

    /// Relayed EVM-owner revoke.
    pub fn evm_revoke(
        &mut self,
        mandate_id: u64,
        evm_owner: String,
        nonce: u64,
        deadline_ms: u64,
        signature: String,
    ) {
        let norm = self.verify_evm_action(&evm_owner, nonce, deadline_ms, &format!("revoke:{}", mandate_id), &signature);
        self.require_evm_owner(mandate_id, &norm);
        let m = self.mandate(mandate_id);
        self.revoke_inner(mandate_id, m);
    }

    /// Anyone can close a Waiting or Ready proposal whose mandate is revoked or expired: it can
    /// never execute, so it is cancelled and its budget handed back. Flagged proposals are closed
    /// by `resolve_flag` or `expire_flag`.
    pub fn close_dead_proposal(&mut self, proposal_id: u64) {
        let mut p = self.proposal(proposal_id);
        let mut m = self.mandate(p.mandate_id);
        let revoked = m.state == MandateState::Revoked;
        require!(revoked || env::block_timestamp() >= m.expires_at.0, "mandate is still active");
        require!(matches!(p.status, ProposalStatus::Waiting | ProposalStatus::Ready), "nothing to close");
        self.refund_budget(&mut m, &p);
        p.status = if revoked { ProposalStatus::Cancelled } else { ProposalStatus::Expired };
        p.reason = Some(if revoked { "Mandate revoked by owner".into() } else { "Mandate expired".into() });
        self.mandates.insert(p.mandate_id, m);
        self.proposals.insert(proposal_id, p);
    }

    /// Tightening applies now. Any loosening waits one challenge window.
    pub fn update_limits(
        &mut self,
        mandate_id: u64,
        per_tx_cap: U128,
        daily_cap: U128,
        cooling_threshold: U128,
        challenge_window_s: u64,
    ) {
        let m = self.mandate(mandate_id);
        require!(env::predecessor_account_id() == m.owner, "only the owner can change limits");
        self.update_limits_inner(mandate_id, m, per_tx_cap, daily_cap, cooling_threshold, challenge_window_s);
    }

    /// Relayed EVM-owner limit update.
    #[allow(clippy::too_many_arguments)]
    pub fn evm_update_limits(
        &mut self,
        mandate_id: u64,
        per_tx_cap: U128,
        daily_cap: U128,
        cooling_threshold: U128,
        challenge_window_s: u64,
        evm_owner: String,
        nonce: u64,
        deadline_ms: u64,
        signature: String,
    ) {
        let action = format!(
            "update_limits:{}:{}:{}:{}:{}",
            mandate_id, per_tx_cap.0, daily_cap.0, cooling_threshold.0, challenge_window_s
        );
        let norm = self.verify_evm_action(&evm_owner, nonce, deadline_ms, &action, &signature);
        self.require_evm_owner(mandate_id, &norm);
        let m = self.mandate(mandate_id);
        self.update_limits_inner(mandate_id, m, per_tx_cap, daily_cap, cooling_threshold, challenge_window_s);
    }

    /// Anyone can apply a queued loosening once its delay has passed.
    pub fn apply_pending_limits(&mut self, mandate_id: u64) {
        let mut m = self.mandate(mandate_id);
        let p = m.pending_limits.clone().unwrap_or_else(|| env::panic_str("nothing pending"));
        require!(env::block_timestamp() >= p.effective_at.0, "delay has not passed");
        m.per_tx_cap = p.per_tx_cap;
        m.daily_cap = p.daily_cap;
        m.cooling_threshold = p.cooling_threshold;
        m.challenge_window_s = p.challenge_window_s;
        m.pending_limits = None;
        self.mandates.insert(mandate_id, m);
        event("limits_applied", format!("{{\"id\":{}}}", mandate_id));
    }

    // ───────────── owner: native NEAR balance ─────────────

    /// The owner tops up the NEAR a mandate may pay out. Only the owner can fund, and only the
    /// owner can take it back. The agent never touches this balance.
    #[payable]
    pub fn fund_mandate(&mut self, mandate_id: u64) {
        let m = self.mandate(mandate_id);
        require!(env::predecessor_account_id() == m.owner, "only the owner can fund");
        let amt = env::attached_deposit().as_yoctonear();
        require!(amt > 0, "attach NEAR to fund the mandate");
        let bal = self.near_balances.get(&mandate_id).copied().unwrap_or(0);
        self.near_balances.insert(mandate_id, bal + amt);
        event("near_funded", format!("{{\"mandate\":{},\"amount\":\"{}\"}}", mandate_id, amt));
    }

    /// The owner takes unspent NEAR back, any time, even after a revoke.
    pub fn withdraw_near(&mut self, mandate_id: u64, amount: U128) -> Promise {
        let m = self.mandate(mandate_id);
        require!(env::predecessor_account_id() == m.owner, "only the owner can withdraw");
        let bal = self.near_balances.get(&mandate_id).copied().unwrap_or(0);
        require!(amount.0 > 0 && amount.0 <= bal, "amount exceeds the mandate's NEAR balance");
        self.near_balances.insert(mandate_id, bal - amount.0);
        event("near_withdrawn", format!("{{\"mandate\":{},\"amount\":\"{}\"}}", mandate_id, amount.0));
        Promise::new(m.owner).transfer(NearToken::from_yoctonear(amount.0))
    }

    // ───────────── owner: storage reserve ─────────────

    /// The owner tops up the mandate's storage reserve (it pays for the agent's proposals).
    #[payable]
    pub fn fund_storage(&mut self, mandate_id: u64) {
        let m = self.mandate(mandate_id);
        require!(env::predecessor_account_id() == m.owner, "only the owner can fund storage");
        let amt = env::attached_deposit().as_yoctonear();
        require!(amt > 0, "attach NEAR");
        let r = self.reserve.get(&mandate_id).copied().unwrap_or(0);
        self.reserve.insert(mandate_id, r + amt);
    }

    /// After the mandate is revoked or expired, the owner takes back the unused reserve.
    pub fn withdraw_storage_reserve(&mut self, mandate_id: u64, amount: U128) -> Promise {
        let m = self.mandate(mandate_id);
        require!(env::predecessor_account_id() == m.owner, "only the owner can withdraw");
        require!(
            m.state == MandateState::Revoked || env::block_timestamp() >= m.expires_at.0,
            "the reserve unlocks after revoke or expiry"
        );
        let r = self.reserve.get(&mandate_id).copied().unwrap_or(0);
        require!(amount.0 > 0 && amount.0 <= r, "amount exceeds the storage reserve");
        self.reserve.insert(mandate_id, r - amount.0);
        Promise::new(m.owner).transfer(NearToken::from_yoctonear(amount.0))
    }

    /// The owner takes USDC back out of the mandate's Base address, in any state of the mandate
    /// (revoked and expired included). Without this, USDC left at the address when a mandate ends
    /// could never be moved again. The caps do not apply: it is the owner's own money. The
    /// proposal goes straight to `Signing`; the executor signs and broadcasts it as usual.
    pub fn owner_withdraw_base(&mut self, mandate_id: u64, amount: U128, recipient: String) -> Proposal {
        let m = self.mandate(mandate_id);
        require!(env::predecessor_account_id() == m.owner, "only the owner can withdraw");
        self.owner_withdraw_base_inner(mandate_id, amount, recipient)
    }

    /// Relayed EVM-owner Base USDC withdrawal.
    #[allow(clippy::too_many_arguments)]
    pub fn evm_owner_withdraw_base(
        &mut self,
        mandate_id: u64,
        amount: U128,
        recipient: String,
        evm_owner: String,
        nonce: u64,
        deadline_ms: u64,
        signature: String,
    ) -> Proposal {
        let addr = evm::parse_address(&recipient).unwrap_or_else(|| env::panic_str("recipient is not a valid EVM address"));
        let action = format!("owner_withdraw_base:{}:{}:0x{}", mandate_id, amount.0, evm::hex(&addr));
        let norm = self.verify_evm_action(&evm_owner, nonce, deadline_ms, &action, &signature);
        self.require_evm_owner(mandate_id, &norm);
        self.owner_withdraw_base_inner(mandate_id, amount, recipient)
    }

    // ───────────── agent ─────────────

    /// The agent posts its bond. Required before it can propose.
    #[payable]
    pub fn post_bond(&mut self, mandate_id: u64) {
        let mut m = self.mandate(mandate_id);
        require!(env::predecessor_account_id() == m.agent, "only the agent posts the bond");
        m.bond_posted = U128(m.bond_posted.0 + env::attached_deposit().as_yoctonear());
        self.mandates.insert(mandate_id, m);
    }

    /// The agent's only tool. Records the decision either way: blocked proposals are stored with
    /// the rule that stopped them.
    pub fn propose_payment(
        &mut self,
        mandate_id: u64,
        chain: Chain,
        asset: String,
        amount: U128,
        recipient: String,
    ) -> Proposal {
        let mut m = self.mandate(mandate_id);
        require!(env::predecessor_account_id() == m.agent, "only the mandate's agent can propose");
        require!(recipient.len() <= MAX_RECIPIENT_LEN && asset.len() <= MAX_ASSET_LEN, "recipient or asset too long");
        let now = env::block_timestamp();
        self.roll_day(&mut m, now);
        self.apply_due_limits(&mut m, now);
        let asset = asset.to_uppercase();

        let block: Option<String> = if m.state == MandateState::Revoked {
            Some("The mandate is revoked".into())
        } else if now >= m.expires_at.0 {
            Some("The mandate has expired".into())
        } else if m.bond_posted.0 < m.bond.0 {
            Some("The agent bond is not fully posted".into())
        } else if !m.chains.contains(&chain) {
            Some("Chain is not allowed by the mandate".into())
        } else if !m.assets.contains(&asset) {
            Some("Asset is not allowed by the mandate".into())
        } else if chain == Chain::Solana {
            Some("Solana payments are not built yet".into())
        } else if chain == Chain::Base && asset != "USDC" {
            Some("Base payments support USDC only".into())
        } else if chain == Chain::Near && asset != "NEAR" {
            Some("Native NEAR payments use the NEAR asset".into())
        } else if chain == Chain::Near && recipient.parse::<AccountId>().is_err() {
            Some("Recipient is not a valid NEAR account".into())
        } else if !m.allowlist.iter().any(|r| r.chain == chain && r.address == recipient) {
            Some("Recipient is not on the allowlist".into())
        } else if amount.0 == 0 {
            Some("Amount must be above zero".into())
        } else if amount.0 > m.per_tx_cap.0 {
            Some("Over the per-payment cap".into())
        } else if m.spent_today.0 + amount.0 > m.daily_cap.0 {
            Some("Over the daily cap".into())
        } else {
            None
        };

        let id = self.next_proposal;
        self.next_proposal += 1;
        let (status, executable_at) = match &block {
            Some(_) => (ProposalStatus::Rejected, now),
            None if amount.0 > m.cooling_threshold.0 => {
                (ProposalStatus::Waiting, now + m.challenge_window_s * SEC_NS)
            }
            None => (ProposalStatus::Ready, now),
        };
        if block.is_none() {
            m.spent_today = U128(m.spent_today.0 + amount.0);
        }
        let p = Proposal {
            id,
            mandate_id,
            chain,
            asset,
            amount,
            recipient,
            status,
            reason: block,
            created_at: U64(now),
            executable_at: U64(executable_at),
            flagger: None,
            flag_reason: None,
            flag_bond: U128(0),
            tx_hash: None,
        };
        self.mandates.insert(mandate_id, m);
        self.proposals.insert(id, p.clone());
        let extra = if status != ProposalStatus::Rejected && chain == Chain::Base { SIGNING_RECORD_BYTES } else { 0 };
        self.charge_storage(mandate_id, extra);
        event("proposal", format!("{{\"id\":{},\"mandate\":{},\"status\":\"{:?}\"}}", id, mandate_id, status));
        p
    }

    /// After a revoke or expiry, with nothing flagged or signing, the agent takes its bond back.
    pub fn withdraw_bond(&mut self, mandate_id: u64) -> Promise {
        let mut m = self.mandate(mandate_id);
        require!(env::predecessor_account_id() == m.agent, "only the agent can withdraw");
        require!(
            m.state == MandateState::Revoked || env::block_timestamp() >= m.expires_at.0,
            "bond unlocks after revoke or expiry"
        );
        // Waiting and Ready proposals cannot execute any more once the mandate is over, so only
        // flagged ones (the owner may still slash) and signing ones (a signature may be out) hold
        // the bond.
        require!(self.holds.get(&mandate_id).copied().unwrap_or(0) == 0, "proposals are still in flight");
        let amt = m.bond_posted.0;
        require!(amt > 0, "no bond posted");
        m.bond_posted = U128(0);
        self.mandates.insert(mandate_id, m.clone());
        Promise::new(m.agent).transfer(NearToken::from_yoctonear(amt))
    }

    // ───────────── watchers ─────────────

    /// Flag a waiting proposal. The watcher stakes a bond of one tenth of the agent bond.
    #[payable]
    pub fn flag(&mut self, proposal_id: u64, reason: String) {
        let mut p = self.proposal(proposal_id);
        let m = self.mandate(p.mandate_id);
        require!(p.status == ProposalStatus::Waiting, "only waiting proposals can be flagged");
        require!(env::block_timestamp() < p.executable_at.0, "challenge window has closed");
        require!(!reason.trim().is_empty() && reason.len() <= 280, "give a short reason");
        let need = (m.bond.0 / 10).max(MIN_WATCHER_BOND);
        require!(env::attached_deposit().as_yoctonear() >= need, "attach the watcher bond");
        p.status = ProposalStatus::Flagged;
        p.flagger = Some(env::predecessor_account_id());
        p.flag_reason = Some(reason);
        p.flag_bond = U128(env::attached_deposit().as_yoctonear());
        // Owner gets a full window to answer from the moment of the flag.
        p.executable_at = U64(env::block_timestamp() + m.challenge_window_s * SEC_NS);
        self.proposals.insert(proposal_id, p);
        self.hold(m.id);
        event("flagged", format!("{{\"id\":{}}}", proposal_id));
    }

    // ───────────── owner: decisions ─────────────

    pub fn veto(&mut self, proposal_id: u64) {
        let p = self.proposal(proposal_id);
        let m = self.mandate(p.mandate_id);
        require!(env::predecessor_account_id() == m.owner, "only the owner can veto");
        self.veto_inner(proposal_id, p, m);
    }

    /// Relayed EVM-owner veto.
    pub fn evm_veto(
        &mut self,
        proposal_id: u64,
        evm_owner: String,
        nonce: u64,
        deadline_ms: u64,
        signature: String,
    ) {
        let norm = self.verify_evm_action(&evm_owner, nonce, deadline_ms, &format!("veto:{}", proposal_id), &signature);
        let p = self.proposal(proposal_id);
        self.require_evm_owner(p.mandate_id, &norm);
        let m = self.mandate(p.mandate_id);
        self.veto_inner(proposal_id, p, m);
    }

    /// Owner answers a flag. `confirm = true`: cancel it and slash the agent bond (40% watcher,
    /// 30% owner, 30% burned). `confirm = false`: dismiss it; the watcher's bond goes to the agent.
    pub fn resolve_flag(&mut self, proposal_id: u64, confirm: bool) {
        let mut p = self.proposal(proposal_id);
        let mut m = self.mandate(p.mandate_id);
        require!(env::predecessor_account_id() == m.owner, "only the owner can resolve a flag");
        require!(p.status == ProposalStatus::Flagged, "proposal is not flagged");
        let watcher = p.flagger.clone().unwrap();
        let wbond = p.flag_bond.0;
        if confirm {
            self.refund_budget(&mut m, &p);
            let slash = m.bond_posted.0.min(m.bond.0);
            m.bond_posted = U128(m.bond_posted.0 - slash);
            let to_watcher = slash * 40 / 100;
            let to_owner = slash * 30 / 100;
            let burn = slash - to_watcher - to_owner;
            Promise::new(watcher).transfer(NearToken::from_yoctonear(to_watcher + wbond)).detach();
            Promise::new(m.owner.clone()).transfer(NearToken::from_yoctonear(to_owner)).detach();
            // The burn share stays in the contract for good: no account can ever spend it.
            self.burned += burn;
            p.status = ProposalStatus::Cancelled;
            event("flag_confirmed", format!("{{\"id\":{},\"slashed\":\"{}\"}}", proposal_id, slash));
        } else {
            Promise::new(m.agent.clone()).transfer(NearToken::from_yoctonear(wbond)).detach();
            p.status = ProposalStatus::Waiting;
            p.executable_at = U64(env::block_timestamp()); // already waited; ready now
            event("flag_dismissed", format!("{{\"id\":{}}}", proposal_id));
        }
        p.flag_bond = U128(0);
        self.release(p.mandate_id);
        self.mandates.insert(p.mandate_id, m);
        self.proposals.insert(proposal_id, p);
    }

    /// Anyone can close a flag the owner never answered. Nothing moves; the watcher is refunded.
    pub fn expire_flag(&mut self, proposal_id: u64) {
        let mut p = self.proposal(proposal_id);
        let mut m = self.mandate(p.mandate_id);
        require!(p.status == ProposalStatus::Flagged, "proposal is not flagged");
        require!(env::block_timestamp() >= p.executable_at.0, "owner still has time to answer");
        self.refund_budget(&mut m, &p);
        self.refund_flagger(&mut p);
        p.status = ProposalStatus::Expired;
        self.release(p.mandate_id);
        self.mandates.insert(p.mandate_id, m);
        self.proposals.insert(proposal_id, p);
        event("flag_expired", format!("{{\"id\":{}}}", proposal_id));
    }

    // ───────────── execution ─────────────

    /// Permissionless. Clears a proposal for signing once its rules allow it.
    /// INTEGRATION POINT: this is where the chain adapter builds the transaction and calls the
    /// MPC signer. Until the spike is done it only marks the proposal `Signing` and logs an event
    /// that the executor service reads.
    pub fn execute(&mut self, proposal_id: u64) {
        let mut p = self.proposal(proposal_id);
        let m = self.mandate(p.mandate_id);
        require!(m.state == MandateState::Active, "mandate is revoked");
        require!(env::block_timestamp() < m.expires_at.0, "mandate has expired");
        match p.status {
            ProposalStatus::Ready => {}
            ProposalStatus::Waiting => {
                // The owner may approve a held payment right away. Everyone else waits out the window,
                // which is what gives watchers time to flag it.
                require!(
                    env::block_timestamp() >= p.executable_at.0 || env::predecessor_account_id() == m.owner,
                    "still in the challenge window"
                )
            }
            _ => env::panic_str("proposal cannot be executed"),
        }
        if p.chain == Chain::Near {
            // Native NEAR: no signer. Take the amount from the mandate's balance and pay out now;
            // `on_near_paid` finishes the proposal or puts the money back.
            let bal = self.near_balances.get(&m.id).copied().unwrap_or(0);
            require!(bal >= p.amount.0, "mandate's NEAR balance is too low; the owner must fund it");
            self.near_balances.insert(m.id, bal - p.amount.0);
            p.status = ProposalStatus::Signing;
            p.executable_at = U64(env::block_timestamp());
            self.proposals.insert(proposal_id, p.clone());
            self.hold(m.id);
            let to: AccountId = p.recipient.parse().unwrap_or_else(|_| env::panic_str("bad recipient"));
            let fee = p.amount.0.saturating_mul(self.native_fee_bps as u128) / 10_000;
            let payout = p.amount.0 - fee;
            Promise::new(to)
                .transfer(NearToken::from_yoctonear(payout))
                .then(Self::ext(env::current_account_id()).with_static_gas(CALLBACK_GAS).on_near_paid(proposal_id))
                .detach();
            return;
        }
        p.status = ProposalStatus::Signing;
        // The signing timeout runs from now, not from when the proposal became eligible.
        p.executable_at = U64(env::block_timestamp());
        self.proposals.insert(proposal_id, p.clone());
        self.hold(m.id);
        event(
            "ready_to_sign",
            format!(
                "{{\"id\":{},\"mandate\":{},\"chain\":\"{:?}\",\"asset\":\"{}\",\"amount\":\"{}\",\"recipient\":\"{}\"}}",
                p.id, p.mandate_id, p.chain, p.asset, p.amount.0, p.recipient
            ),
        );
    }


    /// Executor only. Builds the Base USDC transfer for a cleared proposal and asks the MPC
    /// signer to sign it with the key derived for this mandate. The executor chooses only the
    /// nonce and fees; the token, recipient and amount come from the proposal, so nobody can
    /// redirect the payment. One signature per proposal: a second call is refused.
    /// Attach 300 TGas. Returns the stored signing record, or null if the MPC call failed.
    pub fn request_signature(
        &mut self,
        proposal_id: u64,
        nonce: u64,
        max_fee_per_gas: U128,
        max_priority_fee_per_gas: U128,
        gas_limit: u64,
    ) -> Promise {
        require!(env::predecessor_account_id() == self.executor, "only the executor can request signatures");
        let p = self.proposal(proposal_id);
        let m = self.mandate(p.mandate_id);
        require!(p.status == ProposalStatus::Signing, "proposal is not being signed");
        // An owner withdrawal may be signed after the mandate has ended; an agent payment may not.
        if !self.sweeps.contains(&proposal_id) {
            require!(m.state == MandateState::Active, "mandate is revoked");
            require!(env::block_timestamp() < m.expires_at.0, "mandate has expired");
        }
        require!(p.chain == Chain::Base, "only Base signing is built");
        require!(p.asset == "USDC", "only USDC is supported");
        require!(!self.signing.contains_key(&proposal_id), "a signature was already requested for this proposal");
        require!(gas_limit > 0 && gas_limit <= MAX_GAS_LIMIT, "gas limit out of range");
        require!(max_fee_per_gas.0 > 0 && max_fee_per_gas.0 <= MAX_FEE_PER_GAS, "max fee out of range");
        require!(max_priority_fee_per_gas.0 <= max_fee_per_gas.0, "priority fee above max fee");

        let token = evm::parse_address(BASE_USDC).unwrap_or_else(|| env::panic_str("bad token"));
        let recipient = evm::parse_address(&p.recipient)
            .unwrap_or_else(|| env::panic_str("recipient is not a valid EVM address"));
        let unsigned = evm::unsigned_eip1559_transfer(&evm::Eip1559Transfer {
            chain_id: BASE_CHAIN_ID,
            nonce,
            max_priority_fee_per_gas: max_priority_fee_per_gas.0,
            max_fee_per_gas: max_fee_per_gas.0,
            gas_limit,
            token: &token,
            recipient: &recipient,
            amount: p.amount.0,
        });
        let digest = env::keccak256_array(&unsigned);
        let unsigned_hex = evm::hex(&unsigned);

        self.signing.insert(
            proposal_id,
            SigningRecord {
                state: SigningState::Requested,
                nonce,
                unsigned_tx: unsigned_hex.clone(),
                r: None,
                s: None,
                recovery_id: None,
            },
        );
        event(
            "signature_requested",
            format!(
                "{{\"id\":{},\"mandate\":{},\"path\":\"{}\",\"nonce\":{},\"digest\":\"{}\"}}",
                proposal_id, p.mandate_id, derivation_path(p.mandate_id), nonce, evm::hex(&digest)
            ),
        );

        let args = near_sdk::serde_json::json!({
            "request": {
                "payload_v2": { "Ecdsa": evm::hex(&digest) },
                "path": derivation_path(p.mandate_id),
                "domain_id": 0
            }
        })
        .to_string()
        .into_bytes();
        let signer: AccountId = SIGNER_ID.parse().unwrap();
        Promise::new(signer)
            .function_call("sign".to_string(), args, NearToken::from_yoctonear(1), SIGN_GAS)
            .then(Self::ext(env::current_account_id()).with_static_gas(CALLBACK_GAS).on_signed(proposal_id))
    }

    #[private]
    pub fn on_near_paid(&mut self, proposal_id: u64, #[callback_result] result: Result<(), PromiseError>) {
        let mut p = self.proposal(proposal_id);
        if p.status != ProposalStatus::Signing || p.chain != Chain::Near {
            return;
        }
        self.release(p.mandate_id);
        if result.is_ok() {
            let fee = p.amount.0.saturating_mul(self.native_fee_bps as u128) / 10_000;
            if fee > 0 {
                self.fees_collected += fee;
                Promise::new(self.treasury.clone())
                    .transfer(NearToken::from_yoctonear(fee))
                    .detach();
            }
            p.status = ProposalStatus::Executed;
            event("executed", format!("{{\"id\":{}}}", proposal_id));
        } else {
            // The transfer failed (for example the account does not exist). Put the money back
            // and let the proposal be executed again.
            let bal = self.near_balances.get(&p.mandate_id).copied().unwrap_or(0);
            self.near_balances.insert(p.mandate_id, bal + p.amount.0);
            p.status = ProposalStatus::Ready;
            p.reason = Some("NEAR transfer failed; nothing moved".into());
            event("near_transfer_failed", format!("{{\"id\":{}}}", proposal_id));
        }
        self.proposals.insert(proposal_id, p);
    }

    #[private]
    pub fn on_signed(
        &mut self,
        proposal_id: u64,
        #[callback_result] result: Result<SignResponse, PromiseError>,
    ) -> Option<SigningRecord> {
        let mut rec = self.signing.get(&proposal_id).cloned()?;
        match result {
            Ok(sig) if sig.big_r.affine_point.len() == 66 && sig.s.scalar.len() == 64 && sig.recovery_id <= 1 => {
                rec.state = SigningState::Signed;
                rec.r = Some(sig.big_r.affine_point[2..].to_string());
                rec.s = Some(sig.s.scalar);
                rec.recovery_id = Some(sig.recovery_id);
                self.signing.insert(proposal_id, rec.clone());
                event("signed", format!("{{\"id\":{}}}", proposal_id));
                Some(rec)
            }
            _ => {
                // Free the slot so the executor can ask again. Nothing was signed.
                self.signing.remove(&proposal_id);
                event("signature_failed", format!("{{\"id\":{}}}", proposal_id));
                None
            }
        }
    }

    /// The registered executor reports the broadcast transaction.
    pub fn report_execution(&mut self, proposal_id: u64, tx_hash: String) {
        require!(env::predecessor_account_id() == self.executor, "only the executor can report");
        let mut p = self.proposal(proposal_id);
        require!(p.status == ProposalStatus::Signing, "proposal is not being signed");
        require!(p.chain != Chain::Near, "native NEAR payments settle on-chain");
        self.release(p.mandate_id);
        p.status = ProposalStatus::Executed;
        p.tx_hash = Some(tx_hash);
        self.proposals.insert(proposal_id, p);
        event("executed", format!("{{\"id\":{}}}", proposal_id));
    }

    /// The registered executor reports that signing or broadcast failed.
    pub fn report_failure(&mut self, proposal_id: u64, reason: String) {
        require!(env::predecessor_account_id() == self.executor, "only the executor can report");
        let mut p = self.proposal(proposal_id);
        require!(p.status == ProposalStatus::Signing, "proposal is not being signed");
        require!(p.chain != Chain::Near, "native NEAR payments settle on-chain");
        let mut m = self.mandate(p.mandate_id);
        // A stored signature is a valid transaction anyone can still broadcast, so the executor
        // saying "it failed" must not hand the daily budget back. Only an unsigned proposal is
        // refunded.
        if !self.signing.contains_key(&proposal_id) {
            self.refund_budget(&mut m, &p);
        }
        self.release(p.mandate_id);
        p.status = ProposalStatus::Cancelled;
        p.reason = Some(reason);
        self.mandates.insert(p.mandate_id, m);
        self.proposals.insert(proposal_id, p);
        event("execution_failed", format!("{{\"id\":{}}}", proposal_id));
    }

    /// If a proposal has been stuck in Signing for over 1 hour, anyone can expire it
    /// so the agent's bond does not remain stuck indefinitely.
    pub fn timeout_signing(&mut self, proposal_id: u64) {
        let mut p = self.proposal(proposal_id);
        require!(p.status == ProposalStatus::Signing, "proposal is not in signing state");
        require!(p.chain != Chain::Near, "native NEAR payments settle on-chain");
        require!(
            !self.signing.contains_key(&proposal_id),
            "a signature exists; the executor must broadcast it and report"
        );
        let timeout_ns = 3600 * SEC_NS;
        require!(
            env::block_timestamp() >= p.executable_at.0 + timeout_ns,
            "signing has not timed out yet"
        );
        let mut m = self.mandate(p.mandate_id);
        self.refund_budget(&mut m, &p);
        self.release(p.mandate_id);
        p.status = ProposalStatus::Expired;
        p.reason = Some("Signing timed out without execution report".into());
        self.mandates.insert(p.mandate_id, m);
        self.proposals.insert(proposal_id, p);
        event("signing_timed_out", format!("{{\"id\":{}}}", proposal_id));
    }

    // ───────────── views ─────────────

    pub fn get_signing(&self, proposal_id: u64) -> Option<SigningRecord> {
        self.signing.get(&proposal_id).cloned()
    }

    /// The derivation path the MPC signer uses for this mandate's Base address.
    pub fn get_near_balance(&self, mandate_id: u64) -> U128 {
        U128(self.near_balances.get(&mandate_id).copied().unwrap_or(0))
    }

    pub fn get_storage_reserve(&self, mandate_id: u64) -> U128 {
        U128(self.reserve.get(&mandate_id).copied().unwrap_or(0))
    }

    pub fn get_burned(&self) -> U128 {
        U128(self.burned)
    }

    pub fn get_derivation_path(&self, mandate_id: u64) -> String {
        derivation_path(mandate_id)
    }

    pub fn get_config(&self) -> Config {
        Config { executor: self.executor.clone(), flag_bond_divisor: 10 }
    }

    pub fn get_fee_config(&self) -> FeeConfig {
        FeeConfig {
            treasury: self.treasury.clone(),
            mandate_fee: U128(self.mandate_fee_yocto),
            claim_fee: U128(self.claim_fee_yocto),
            native_fee_bps: self.native_fee_bps,
            fees_collected: U128(self.fees_collected),
        }
    }

    pub fn get_mandate(&self, mandate_id: u64) -> Option<Mandate> {
        self.mandates.get(&mandate_id).cloned()
    }

    /// Mandates where the account is the owner or the agent.
    pub fn list_mandates_for(&self, account_id: AccountId, from: u64, limit: u64) -> Vec<Mandate> {
        self.mandates
            .values()
            .filter(|m| m.owner == account_id || m.agent == account_id)
            .skip(from as usize)
            .take(limit.min(100) as usize)
            .cloned()
            .collect()
    }

    pub fn get_evm_owner(&self, mandate_id: u64) -> Option<String> {
        self.evm_owners.get(&mandate_id).cloned()
    }

    pub fn get_evm_nonce(&self, evm_owner: String) -> u64 {
        let Some(addr) = evm::parse_address(&evm_owner) else {
            return 0;
        };
        let norm = format!("0x{}", evm::hex(&addr));
        self.evm_nonces.get(&norm).copied().unwrap_or(0)
    }

    /// Mandates owned by a relayed EVM address (`0x...`).
    pub fn list_mandates_for_evm(&self, evm_owner: String, from: u64, limit: u64) -> Vec<Mandate> {
        let Some(addr) = evm::parse_address(&evm_owner) else {
            return vec![];
        };
        let norm = format!("0x{}", evm::hex(&addr));
        self.mandates
            .values()
            .filter(|m| self.evm_owners.get(&m.id).map(|s| s.as_str()) == Some(norm.as_str()))
            .skip(from as usize)
            .take(limit.min(100) as usize)
            .cloned()
            .collect()
    }

    pub fn get_proposal(&self, proposal_id: u64) -> Option<Proposal> {
        self.proposals.get(&proposal_id).cloned()
    }

    /// Newest first. `mandate_id = None` lists across all mandates (for watchers).
    pub fn list_proposals(&self, mandate_id: Option<u64>, from: u64, limit: u64) -> Vec<Proposal> {
        let mut v: Vec<&Proposal> = self
            .proposals
            .values()
            .filter(|p| mandate_id.map_or(true, |id| p.mandate_id == id))
            .collect();
        v.sort_by(|a, b| b.id.cmp(&a.id));
        v.into_iter().skip(from as usize).take(limit.min(100) as usize).cloned().collect()
    }

    pub fn count_mandates(&self) -> u64 {
        self.next_mandate - 1
    }

    pub fn count_proposals(&self) -> u64 {
        self.next_proposal - 1
    }

    // ───────────── internals ─────────────

    #[allow(clippy::too_many_arguments)]
    fn create_mandate_inner(
        &mut self,
        owner: AccountId,
        agent: AccountId,
        chains: Vec<Chain>,
        assets: Vec<String>,
        allowlist: Vec<Recipient>,
        per_tx_cap: U128,
        daily_cap: U128,
        cooling_threshold: U128,
        challenge_window_s: u64,
        bond: U128,
        expiry_days: u64,
    ) -> Mandate {
        require!(!chains.is_empty(), "choose at least one chain");
        require!(!assets.is_empty(), "choose at least one asset");
        require!(
            !chains.contains(&Chain::Near) || chains.len() == 1,
            "a NEAR mandate cannot be combined with other chains: the caps are in one asset's units"
        );
        require!(allowlist.len() <= MAX_ALLOWLIST, "allowlist too long");
        require!(per_tx_cap.0 > 0 && daily_cap.0 >= per_tx_cap.0, "daily cap must be at least the per-payment cap");
        require!(cooling_threshold.0 <= per_tx_cap.0, "threshold must not exceed the per-payment cap");
        require!(
            (MIN_WINDOW_S..=MAX_WINDOW_S).contains(&challenge_window_s),
            "challenge window must be 60 to 86400 seconds"
        );
        require!(expiry_days >= 1 && expiry_days <= MAX_EXPIRY_DAYS, "expiry must be 1 to 30 days");
        for r in &allowlist {
            require!(chains.contains(&r.chain), "allowlist uses a chain the mandate does not allow");
            require!(!r.address.trim().is_empty() && r.address.len() <= 128, "bad recipient address");
            match r.chain {
                Chain::Base => require!(evm::parse_address(&r.address).is_some(), "allowlist has an invalid EVM address"),
                Chain::Near => require!(r.address.parse::<AccountId>().is_ok(), "allowlist has an invalid NEAR account"),
                Chain::Solana => {}
            }
        }
        let now = env::block_timestamp();
        let id = self.next_mandate;
        self.next_mandate += 1;
        let m = Mandate {
            id,
            owner,
            agent,
            chains,
            assets: assets.into_iter().map(|a| a.to_uppercase()).collect(),
            allowlist,
            per_tx_cap,
            daily_cap,
            cooling_threshold,
            challenge_window_s,
            bond,
            bond_posted: U128(0),
            expires_at: U64(now + expiry_days * DAY_NS),
            state: MandateState::Active,
            day_index: now / DAY_NS,
            spent_today: U128(0),
            created_at: U64(now),
            pending_limits: None,
        };
        self.mandates.insert(id, m.clone());
        self.reserve.insert(id, 0);
        let own_bytes = 800
            + m.allowlist.iter().map(|r| r.address.len() as u64 + 8).sum::<u64>()
            + m.assets.iter().map(|a| a.len() as u64 + 4).sum::<u64>();
        let own_cost = own_bytes as u128 * env::storage_byte_cost().as_yoctonear();
        let attached = env::attached_deposit().as_yoctonear();
        require!(
            attached >= own_cost + MIN_STORAGE_RESERVE + self.mandate_fee_yocto,
            "attach NEAR for the mandate's storage, its reserve, and the protocol fee"
        );
        self.reserve.insert(id, attached - own_cost - self.mandate_fee_yocto);
        if self.mandate_fee_yocto > 0 {
            self.fees_collected += self.mandate_fee_yocto;
            Promise::new(self.treasury.clone())
                .transfer(NearToken::from_yoctonear(self.mandate_fee_yocto))
                .detach();
        }
        event("mandate_created", format!("{{\"id\":{},\"owner\":\"{}\",\"agent\":\"{}\"}}", id, m.owner, m.agent));
        m
    }

    fn revoke_inner(&mut self, mandate_id: u64, mut m: Mandate) {
        m.state = MandateState::Revoked;
        self.mandates.insert(mandate_id, m);
        event("mandate_revoked", format!("{{\"id\":{}}}", mandate_id));
    }

    fn update_limits_inner(
        &mut self,
        mandate_id: u64,
        mut m: Mandate,
        per_tx_cap: U128,
        daily_cap: U128,
        cooling_threshold: U128,
        challenge_window_s: u64,
    ) {
        require!(m.state == MandateState::Active, "mandate is revoked");
        require!(daily_cap.0 >= per_tx_cap.0 && per_tx_cap.0 > 0, "daily cap must be at least the per-payment cap");
        require!(cooling_threshold.0 <= per_tx_cap.0, "threshold must not exceed the per-payment cap");
        require!(
            (MIN_WINDOW_S..=MAX_WINDOW_S).contains(&challenge_window_s),
            "challenge window must be 60 to 86400 seconds"
        );
        let loosens = per_tx_cap.0 > m.per_tx_cap.0
            || daily_cap.0 > m.daily_cap.0
            || cooling_threshold.0 > m.cooling_threshold.0
            || challenge_window_s < m.challenge_window_s;
        if loosens {
            let at = env::block_timestamp() + m.challenge_window_s * SEC_NS;
            m.pending_limits = Some(PendingLimits {
                per_tx_cap,
                daily_cap,
                cooling_threshold,
                challenge_window_s,
                effective_at: U64(at),
            });
            event("limits_loosening_queued", format!("{{\"id\":{},\"effective_at\":\"{}\"}}", mandate_id, at));
        } else {
            m.per_tx_cap = per_tx_cap;
            m.daily_cap = daily_cap;
            m.cooling_threshold = cooling_threshold;
            m.challenge_window_s = challenge_window_s;
            m.pending_limits = None;
            event("limits_tightened", format!("{{\"id\":{}}}", mandate_id));
        }
        self.mandates.insert(mandate_id, m);
    }

    fn owner_withdraw_base_inner(&mut self, mandate_id: u64, amount: U128, recipient: String) -> Proposal {
        require!(amount.0 > 0, "amount must be above zero");
        require!(evm::parse_address(&recipient).is_some(), "recipient is not a valid EVM address");
        let now = env::block_timestamp();
        let id = self.next_proposal;
        self.next_proposal += 1;
        let p = Proposal {
            id,
            mandate_id,
            chain: Chain::Base,
            asset: "USDC".into(),
            amount,
            recipient,
            status: ProposalStatus::Signing,
            reason: Some("Owner withdrawal".into()),
            created_at: U64(now),
            executable_at: U64(now),
            flagger: None,
            flag_reason: None,
            flag_bond: U128(0),
            tx_hash: None,
        };
        self.proposals.insert(id, p.clone());
        self.sweeps.insert(id);
        self.hold(mandate_id);
        self.charge_storage(mandate_id, SIGNING_RECORD_BYTES);
        event(
            "ready_to_sign",
            format!(
                "{{\"id\":{},\"mandate\":{},\"chain\":\"Base\",\"asset\":\"USDC\",\"amount\":\"{}\",\"recipient\":\"{}\"}}",
                id, mandate_id, amount.0, p.recipient
            ),
        );
        p
    }

    fn veto_inner(&mut self, proposal_id: u64, mut p: Proposal, mut m: Mandate) {
        require!(
            matches!(p.status, ProposalStatus::Waiting | ProposalStatus::Ready | ProposalStatus::Flagged),
            "too late to veto"
        );
        let had_flag = p.status == ProposalStatus::Flagged;
        self.refund_budget(&mut m, &p);
        p.status = ProposalStatus::Vetoed;
        self.mandates.insert(p.mandate_id, m);
        if had_flag {
            self.refund_flagger(&mut p);
            self.release(p.mandate_id);
        }
        self.proposals.insert(proposal_id, p);
        event("vetoed", format!("{{\"id\":{}}}", proposal_id));
    }

    #[allow(clippy::too_many_arguments)]
    fn format_create_action(
        agent: &AccountId,
        chains: &[Chain],
        assets: &[String],
        allowlist: &[Recipient],
        per_tx_cap: U128,
        daily_cap: U128,
        cooling_threshold: U128,
        challenge_window_s: u64,
        bond: U128,
        expiry_days: u64,
    ) -> String {
        let chains_s: Vec<&str> = chains
            .iter()
            .map(|c| match c {
                Chain::Base => "Base",
                Chain::Solana => "Solana",
                Chain::Near => "Near",
            })
            .collect();
        let assets_s: Vec<String> = assets.iter().map(|a| a.to_uppercase()).collect();
        let allow_s: Vec<String> = allowlist
            .iter()
            .map(|r| {
                let c = match r.chain {
                    Chain::Base => "Base",
                    Chain::Solana => "Solana",
                    Chain::Near => "Near",
                };
                let addr = match r.chain {
                    Chain::Base => evm::parse_address(&r.address)
                        .map(|a| format!("0x{}", evm::hex(&a)))
                        .unwrap_or_else(|| r.address.trim().to_lowercase()),
                    _ => r.address.trim().to_string(),
                };
                format!("{}:{}", c, addr)
            })
            .collect();
        format!(
            "create_mandate:{}:{}:{}:{}:{}:{}:{}:{}:{}:{}",
            agent,
            chains_s.join(","),
            assets_s.join(","),
            allow_s.join(","),
            per_tx_cap.0,
            daily_cap.0,
            cooling_threshold.0,
            challenge_window_s,
            bond.0,
            expiry_days
        )
    }

    fn verify_evm_action(&mut self, evm_owner: &str, nonce: u64, deadline_ms: u64, action: &str, signature: &str) -> String {
        let expected = evm::parse_address(evm_owner).unwrap_or_else(|| env::panic_str("invalid EVM owner address"));
        let norm = format!("0x{}", evm::hex(&expected));
        let deadline_ns = deadline_ms.saturating_mul(1_000_000);
        require!(env::block_timestamp() <= deadline_ns, "EVM signature expired");
        let want_nonce = self.evm_nonces.get(&norm).copied().unwrap_or(0);
        require!(nonce == want_nonce, "bad EVM nonce");

        let msg = format!(
            "Bridle EVM Owner Action\nContract: {}\nSigner: {}\nNonce: {}\nDeadline: {}\nAction: {}",
            env::current_account_id(),
            norm,
            nonce,
            deadline_ms,
            action
        );
        let prefixed = format!("\x19Ethereum Signed Message:\n{}{}", msg.len(), msg);
        let hash = env::keccak256(prefixed.as_bytes());
        let sig_hex = signature.strip_prefix("0x").or_else(|| signature.strip_prefix("0X")).unwrap_or(signature);
        require!(sig_hex.len() == 130, "invalid EVM signature length");
        let mut sig = [0u8; 65];
        for i in 0..65 {
            sig[i] = u8::from_str_radix(sig_hex.get(i * 2..i * 2 + 2).unwrap_or(""), 16)
                .unwrap_or_else(|_| env::panic_str("invalid EVM signature hex"));
        }
        let v = if sig[64] >= 27 { sig[64] - 27 } else { sig[64] };
        require!(v <= 1, "invalid EVM signature recovery id");
        let mut sig64 = [0u8; 64];
        sig64.copy_from_slice(&sig[..64]);
        let pubkey = env::ecrecover(&hash, &sig64, v, true).unwrap_or_else(|| env::panic_str("invalid EVM signature"));
        let pub_hash = env::keccak256(&pubkey);
        require!(pub_hash[12..32] == expected, "EVM signature does not match owner");

        self.evm_nonces.insert(norm.clone(), nonce + 1);
        norm
    }

    fn require_evm_owner(&self, mandate_id: u64, norm_evm: &str) {
        let got = self.evm_owners.get(&mandate_id).map(|s| s.as_str());
        require!(got == Some(norm_evm), "only the EVM owner can do this");
    }

    fn mandate(&self, id: u64) -> Mandate {
        self.mandates.get(&id).cloned().unwrap_or_else(|| env::panic_str("mandate not found"))
    }

    fn proposal(&self, id: u64) -> Proposal {
        self.proposals.get(&id).cloned().unwrap_or_else(|| env::panic_str("proposal not found"))
    }

    fn roll_day(&self, m: &mut Mandate, now: u64) {
        let today = now / DAY_NS;
        if today != m.day_index {
            m.day_index = today;
            m.spent_today = U128(0);
        }
    }

    fn apply_due_limits(&self, m: &mut Mandate, now: u64) {
        if let Some(p) = m.pending_limits.clone() {
            if now >= p.effective_at.0 {
                m.per_tx_cap = p.per_tx_cap;
                m.daily_cap = p.daily_cap;
                m.cooling_threshold = p.cooling_threshold;
                m.challenge_window_s = p.challenge_window_s;
                m.pending_limits = None;
            }
        }
    }

    fn hold(&mut self, mandate_id: u64) {
        let n = self.holds.get(&mandate_id).copied().unwrap_or(0);
        self.holds.insert(mandate_id, n + 1);
    }

    fn release(&mut self, mandate_id: u64) {
        let n = self.holds.get(&mandate_id).copied().unwrap_or(0);
        self.holds.insert(mandate_id, n.saturating_sub(1));
    }

    /// Charge one stored proposal (plus `extra_bytes`) to the mandate's
    /// reserve, so a caller can never make the contract pay for its storage.
    fn charge_storage(&mut self, mandate_id: u64, extra_bytes: u64) {
        let Some(r) = self.reserve.get(&mandate_id).copied() else { return };
        let bytes = PROPOSAL_BYTES + extra_bytes;
        let cost = bytes as u128 * env::storage_byte_cost().as_yoctonear();
        require!(r >= cost, "the mandate's storage reserve is used up; the owner must top it up");
        self.reserve.insert(mandate_id, r - cost);
    }

    fn refund_budget(&self, m: &mut Mandate, p: &Proposal) {
        if self.sweeps.contains(&p.id) {
            return; // owner withdrawals never counted against the budget
        }
        // Only refund within the same UTC day the amount was counted in.
        if p.created_at.0 / DAY_NS == m.day_index {
            m.spent_today = U128(m.spent_today.0.saturating_sub(p.amount.0));
        }
    }

    fn refund_flagger(&self, p: &mut Proposal) {
        if let Some(w) = p.flagger.clone() {
            if p.flag_bond.0 > 0 {
                Promise::new(w).transfer(NearToken::from_yoctonear(p.flag_bond.0)).detach();
            }
        }
        p.flag_bond = U128(0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use near_sdk::test_utils::VMContextBuilder;
    use near_sdk::testing_env;

    fn acct(n: &str) -> AccountId {
        n.parse().unwrap()
    }
    fn ctx(who: &str, deposit: u128, ts: u64) {
        testing_env!(VMContextBuilder::new()
            .predecessor_account_id(acct(who))
            .attached_deposit(NearToken::from_yoctonear(deposit))
            .block_timestamp(ts)
            .build());
    }
    const NEAR: u128 = 1_000_000_000_000_000_000_000_000;
    const T0: u64 = 10 * DAY_NS;
    const ADDR: &str = "0x1111111111111111111111111111111111111111";

    /// owner signs a mandate (caps 25/50, threshold 20, window 600s); agent posts the bond.
    fn setup() -> (Bridle, u64) {
        ctx("owner.testnet", 0, T0);
        let mut c = Bridle::new(acct("exec.testnet"));
        ctx("owner.testnet", NEAR / 5, T0);
        let m = c.create_mandate(
            acct("agent.testnet"),
            vec![Chain::Base],
            vec!["usdc".into()],
            vec![Recipient { chain: Chain::Base, address: ADDR.into() }],
            U128(25_000_000),
            U128(50_000_000),
            U128(20_000_000),
            600,
            U128(NEAR),
            7,
        );
        ctx("agent.testnet", NEAR, T0);
        c.post_bond(m.id);
        (c, m.id)
    }
    fn propose(c: &mut Bridle, id: u64, amt: u128, to: &str, ts: u64) -> Proposal {
        ctx("agent.testnet", 0, ts);
        c.propose_payment(id, Chain::Base, "USDC".into(), U128(amt), to.into())
    }

    mod audit;

    #[test]
    fn small_payment_is_ready_and_executes() {
        let (mut c, id) = setup();
        let p = propose(&mut c, id, 18_000_000, ADDR, T0);
        assert_eq!(p.status, ProposalStatus::Ready);
        ctx("anyone.testnet", 0, T0);
        c.execute(p.id);
        assert_eq!(c.get_proposal(p.id).unwrap().status, ProposalStatus::Signing);
        ctx("exec.testnet", 0, T0);
        c.report_execution(p.id, "0xabc".into());
        assert_eq!(c.get_proposal(p.id).unwrap().status, ProposalStatus::Executed);
    }

    #[test]
    fn blocked_proposals_name_the_rule() {
        let (mut c, id) = setup();
        let p = propose(&mut c, id, 18_000_000, "0xdead", T0);
        assert_eq!(p.status, ProposalStatus::Rejected);
        assert_eq!(p.reason.as_deref(), Some("Recipient is not on the allowlist"));
        let p = propose(&mut c, id, 26_000_000, ADDR, T0);
        assert_eq!(p.reason.as_deref(), Some("Over the per-payment cap"));
    }

    #[test]
    fn daily_cap_counts_accepted_payments_only() {
        let (mut c, id) = setup();
        assert_eq!(propose(&mut c, id, 20_000_000, ADDR, T0).status, ProposalStatus::Ready);
        assert_eq!(propose(&mut c, id, 20_000_000, ADDR, T0).status, ProposalStatus::Ready);
        let p = propose(&mut c, id, 15_000_000, ADDR, T0);
        assert_eq!(p.reason.as_deref(), Some("Over the daily cap"));
        // next UTC day the counter resets
        assert_eq!(propose(&mut c, id, 20_000_000, ADDR, T0 + DAY_NS).status, ProposalStatus::Ready);
    }

    #[test]
    fn large_payment_waits_for_the_window() {
        let (mut c, id) = setup();
        let p = propose(&mut c, id, 24_000_000, ADDR, T0);
        assert_eq!(p.status, ProposalStatus::Waiting);
        ctx("anyone.testnet", 0, T0 + 599 * SEC_NS);
        assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let mut c2 = c.clone_for_test();
            c2.execute(p.id)
        }))
        .is_err());
    }

    #[test]
    fn flag_confirm_slashes_the_bond() {
        let (mut c, id) = setup();
        let p = propose(&mut c, id, 24_000_000, ADDR, T0);
        ctx("watcher.testnet", NEAR / 10, T0 + 5 * SEC_NS);
        c.flag(p.id, "recipient looks wrong".into());
        assert_eq!(c.get_proposal(p.id).unwrap().status, ProposalStatus::Flagged);
        ctx("owner.testnet", 0, T0 + 10 * SEC_NS);
        c.resolve_flag(p.id, true);
        assert_eq!(c.get_proposal(p.id).unwrap().status, ProposalStatus::Cancelled);
        assert_eq!(c.get_mandate(id).unwrap().bond_posted.0, 0);
        // the cancelled amount no longer counts against the day
        assert_eq!(c.get_mandate(id).unwrap().spent_today.0, 0);
    }

    #[test]
    fn flagged_proposal_never_executes_without_dismissal() {
        let (mut c, id) = setup();
        let p = propose(&mut c, id, 24_000_000, ADDR, T0);
        ctx("watcher.testnet", NEAR / 10, T0 + 5 * SEC_NS);
        c.flag(p.id, "check this".into());
        ctx("anyone.testnet", 0, T0 + 5000 * SEC_NS);
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| c.execute(p.id)));
        assert!(r.is_err());
    }

    #[test]
    fn loosening_is_delayed_and_tightening_is_instant() {
        let (mut c, id) = setup();
        ctx("owner.testnet", 0, T0);
        c.update_limits(id, U128(10_000_000), U128(30_000_000), U128(5_000_000), 600);
        let m = c.get_mandate(id).unwrap();
        assert_eq!(m.per_tx_cap.0, 10_000_000);
        c.update_limits(id, U128(40_000_000), U128(60_000_000), U128(5_000_000), 600);
        let m = c.get_mandate(id).unwrap();
        assert_eq!(m.per_tx_cap.0, 10_000_000);
        assert!(m.pending_limits.is_some());
    }

    #[test]
    fn revoke_blocks_everything() {
        let (mut c, id) = setup();
        let p = propose(&mut c, id, 10_000_000, ADDR, T0);
        ctx("owner.testnet", 0, T0);
        c.revoke(id);
        ctx("anyone.testnet", 0, T0);
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| c.execute(p.id)));
        assert!(r.is_err());
        assert_eq!(propose(&mut c, id, 1_000_000, ADDR, T0).reason.as_deref(), Some("The mandate is revoked"));
    }

    #[test]
    fn revoke_cancels_in_flight_proposals_and_allows_bond_withdrawal() {
        let (mut c, id) = setup();
        // Waiting proposal (above threshold)
        let p = propose(&mut c, id, 24_000_000, ADDR, T0);
        assert_eq!(p.status, ProposalStatus::Waiting);

        ctx("owner.testnet", 0, T0 + 10 * SEC_NS);
        c.revoke(id);

        // Revoke is one write; it cannot execute any more, and anyone can close it.
        assert_eq!(c.get_proposal(p.id).unwrap().status, ProposalStatus::Waiting);
        ctx("anyone.testnet", 0, T0 + 12 * SEC_NS);
        c.close_dead_proposal(p.id);
        assert_eq!(c.get_proposal(p.id).unwrap().status, ProposalStatus::Cancelled);
        assert_eq!(c.get_mandate(id).unwrap().spent_today.0, 0);

        // Bond is unlocked and can be withdrawn by agent
        ctx("agent.testnet", 0, T0 + 15 * SEC_NS);
        let _ = c.withdraw_bond(id);
        assert_eq!(c.get_mandate(id).unwrap().bond_posted.0, 0);
    }


    // ───────────── Chain Signatures ─────────────

    fn signing_proposal() -> (Bridle, Proposal) {
        let (mut c, id) = setup();
        let p = propose(&mut c, id, 18_000_000, ADDR, T0);
        ctx("anyone.testnet", 0, T0);
        c.execute(p.id);
        (c, p)
    }
    fn request(c: &mut Bridle, id: u64, nonce: u64) {
        ctx("exec.testnet", 0, T0);
        let _ = c.request_signature(id, nonce, U128(2_000_000), U128(1_000_000), 100_000);
    }
    fn sig(rec: u8) -> SignResponse {
        SignResponse {
            big_r: AffinePoint { affine_point: format!("03{}", "ab".repeat(32)) },
            s: ScalarValue { scalar: "cd".repeat(32) },
            recovery_id: rec,
        }
    }

    #[test]
    fn contract_builds_the_transfer_not_the_executor() {
        let (mut c, p) = signing_proposal();
        request(&mut c, p.id, 5);
        let rec = c.get_signing(p.id).unwrap();
        assert_eq!(rec.state, SigningState::Requested);
        assert_eq!(rec.nonce, 5);
        let token = evm::parse_address(BASE_USDC).unwrap();
        let to = evm::parse_address(ADDR).unwrap();
        let expected = evm::unsigned_eip1559_transfer(&evm::Eip1559Transfer {
            chain_id: BASE_CHAIN_ID,
            nonce: 5,
            max_priority_fee_per_gas: 1_000_000,
            max_fee_per_gas: 2_000_000,
            gas_limit: 100_000,
            token: &token,
            recipient: &to,
            amount: 18_000_000,
        });
        assert_eq!(rec.unsigned_tx, evm::hex(&expected));
        // the call goes to the USDC token and carries zero ETH
        assert!(rec.unsigned_tx.contains("036cbd53842c5426634e7929541ec2318f3dcf7e80b844a9059cbb"));
    }

    #[test]
    #[should_panic(expected = "only the executor")]
    fn only_the_executor_can_request_a_signature() {
        let (mut c, p) = signing_proposal();
        ctx("agent.testnet", 0, T0);
        let _ = c.request_signature(p.id, 0, U128(2_000_000), U128(1), 100_000);
    }

    #[test]
    #[should_panic(expected = "already requested")]
    fn a_proposal_is_signed_once() {
        let (mut c, p) = signing_proposal();
        request(&mut c, p.id, 0);
        request(&mut c, p.id, 1); // a different nonce must not produce a second payment
    }

    #[test]
    #[should_panic(expected = "not being signed")]
    fn only_cleared_proposals_are_signed() {
        let (mut c, id) = setup();
        let p = propose(&mut c, id, 18_000_000, ADDR, T0); // Ready, not yet executed
        request(&mut c, p.id, 0);
    }

    #[test]
    #[should_panic(expected = "max fee out of range")]
    fn executor_cannot_set_absurd_fees() {
        let (mut c, p) = signing_proposal();
        ctx("exec.testnet", 0, T0);
        let _ = c.request_signature(p.id, 0, U128(MAX_FEE_PER_GAS + 1), U128(1), 100_000);
    }

    #[test]
    #[should_panic(expected = "gas limit out of range")]
    fn executor_cannot_set_absurd_gas_limits() {
        let (mut c, p) = signing_proposal();
        ctx("exec.testnet", 0, T0);
        let _ = c.request_signature(p.id, 0, U128(2_000_000), U128(1), MAX_GAS_LIMIT + 1);
    }

    #[test]
    #[should_panic(expected = "mandate is revoked")]
    fn revoked_mandates_are_not_signed() {
        let (mut c, p) = signing_proposal();
        ctx("owner.testnet", 0, T0);
        c.revoke(p.mandate_id);
        request(&mut c, p.id, 0);
    }

    #[test]
    fn signature_is_stored_and_blocks_timeout() {
        let (mut c, p) = signing_proposal();
        request(&mut c, p.id, 0);
        let rec = c.on_signed(p.id, Ok(sig(1))).unwrap();
        assert_eq!(rec.state, SigningState::Signed);
        assert_eq!(rec.r.as_deref(), Some("ab".repeat(32).as_str()));
        assert_eq!(rec.recovery_id, Some(1));
        // a stored signature means a transaction may be in flight: the budget is not refunded
        ctx("anyone.testnet", 0, T0 + 2 * 3600 * SEC_NS);
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| c.timeout_signing(p.id)));
        assert!(r.is_err());
        assert_eq!(c.get_proposal(p.id).unwrap().status, ProposalStatus::Signing);
    }

    #[test]
    fn failed_signing_frees_the_slot_for_a_retry() {
        let (mut c, p) = signing_proposal();
        request(&mut c, p.id, 0);
        assert!(c.on_signed(p.id, Err(PromiseError::Failed)).is_none());
        assert!(c.get_signing(p.id).is_none());
        request(&mut c, p.id, 0); // allowed again: nothing was signed
        assert_eq!(c.get_signing(p.id).unwrap().state, SigningState::Requested);
    }

    #[test]
    fn malformed_signatures_are_rejected() {
        let (mut c, p) = signing_proposal();
        request(&mut c, p.id, 0);
        let mut bad = sig(0);
        bad.s.scalar = "cd".into();
        assert!(c.on_signed(p.id, Ok(bad)).is_none());
        request(&mut c, p.id, 0);
        assert!(c.on_signed(p.id, Ok(sig(2))).is_none()); // recovery id must be 0 or 1
    }

    #[test]
    fn derivation_path_is_per_mandate() {
        let (c, id) = setup();
        assert_eq!(c.get_derivation_path(id), format!("bridle-{}", id));
        assert_ne!(c.get_derivation_path(1), c.get_derivation_path(2));
    }

    const ADE: &str = "ade.testnet";

    /// owner signs a NEAR mandate (caps 5/8, threshold 3 NEAR) and funds it with 10 NEAR.
    fn setup_near() -> (Bridle, u64) {
        ctx("owner.testnet", 0, T0);
        let mut c = Bridle::new(acct("exec.testnet"));
        ctx("owner.testnet", NEAR / 5, T0);
        let m = c.create_mandate(
            acct("agent.testnet"),
            vec![Chain::Near],
            vec!["near".into()],
            vec![Recipient { chain: Chain::Near, address: ADE.into() }],
            U128(5 * NEAR),
            U128(8 * NEAR),
            U128(3 * NEAR),
            600,
            U128(NEAR),
            7,
        );
        ctx("agent.testnet", NEAR, T0);
        c.post_bond(m.id);
        ctx("owner.testnet", 10 * NEAR, T0);
        c.fund_mandate(m.id);
        (c, m.id)
    }
    fn propose_near(c: &mut Bridle, id: u64, amt: u128, to: &str) -> Proposal {
        ctx("agent.testnet", 0, T0);
        c.propose_payment(id, Chain::Near, "NEAR".into(), U128(amt), to.into())
    }

    #[test]
    #[should_panic(expected = "cannot be combined with other chains")]
    fn near_mandates_are_near_only() {
        ctx("owner.testnet", 0, T0);
        let mut c = Bridle::new(acct("exec.testnet"));
        ctx("owner.testnet", NEAR / 5, T0);
        c.create_mandate(
            acct("agent.testnet"),
            vec![Chain::Base, Chain::Near],
            vec!["usdc".into(), "near".into()],
            vec![],
            U128(5 * NEAR),
            U128(8 * NEAR),
            U128(3 * NEAR),
            600,
            U128(0),
            7,
        );
    }

    /// The web app's one-click Pay sends these four calls in one transaction, as the same account.
    #[test]
    fn one_click_pay_batch_works_end_to_end() {
        ctx("owner.testnet", 0, T0);
        let mut c = Bridle::new(acct("exec.testnet"));
        ctx("owner.testnet", NEAR / 5, T0);
        let amt = 2 * NEAR;
        let m = c.create_mandate(
            acct("owner.testnet"),
            vec![Chain::Near],
            vec!["NEAR".into()],
            vec![Recipient { chain: Chain::Near, address: ADE.into() }],
            U128(amt),
            U128(amt),
            U128(amt),
            60,
            U128(0),
            1,
        );
        ctx("owner.testnet", amt, T0);
        c.fund_mandate(m.id);
        ctx("owner.testnet", 0, T0);
        let p = c.propose_payment(m.id, Chain::Near, "NEAR".into(), U128(amt), ADE.into());
        assert_eq!(p.status, ProposalStatus::Ready);
        c.execute(p.id);
        assert_eq!(c.get_near_balance(m.id).0, 0);
        c.on_near_paid(p.id, Ok(()));
        assert_eq!(c.get_proposal(p.id).unwrap().status, ProposalStatus::Executed);
    }

    #[test]
    fn near_payment_pays_from_the_mandate_balance() {
        let (mut c, id) = setup_near();
        let p = propose_near(&mut c, id, 2 * NEAR, ADE);
        assert_eq!(p.status, ProposalStatus::Ready);
        ctx("anyone.testnet", 0, T0);
        c.execute(p.id);
        assert_eq!(c.get_proposal(p.id).unwrap().status, ProposalStatus::Signing);
        assert_eq!(c.get_near_balance(id).0, 8 * NEAR);
        c.on_near_paid(p.id, Ok(()));
        assert_eq!(c.get_proposal(p.id).unwrap().status, ProposalStatus::Executed);
        assert_eq!(c.get_near_balance(id).0, 8 * NEAR);
    }

    #[test]
    fn failed_near_transfer_puts_the_money_back() {
        let (mut c, id) = setup_near();
        let p = propose_near(&mut c, id, 2 * NEAR, ADE);
        ctx("anyone.testnet", 0, T0);
        c.execute(p.id);
        c.on_near_paid(p.id, Err(PromiseError::Failed));
        assert_eq!(c.get_near_balance(id).0, 10 * NEAR);
        assert_eq!(c.get_proposal(p.id).unwrap().status, ProposalStatus::Ready);
    }

    #[test]
    fn near_rules_still_apply() {
        let (mut c, id) = setup_near();
        let p = propose_near(&mut c, id, 2 * NEAR, "mallory.testnet");
        assert_eq!(p.reason.as_deref(), Some("Recipient is not on the allowlist"));
        let p = propose_near(&mut c, id, 6 * NEAR, ADE);
        assert_eq!(p.reason.as_deref(), Some("Over the per-payment cap"));
        let p = propose_near(&mut c, id, 4 * NEAR, ADE);
        assert_eq!(p.status, ProposalStatus::Waiting);
        let p = propose_near(&mut c, id, 4 * NEAR, "NOT A VALID ACCOUNT");
        assert_eq!(p.reason.as_deref(), Some("Recipient is not a valid NEAR account"));
        ctx("agent.testnet", 0, T0);
        let p = c.propose_payment(id, Chain::Near, "USDC".into(), U128(NEAR), ADE.into());
        assert_eq!(p.reason.as_deref(), Some("Asset is not allowed by the mandate"));
    }

    #[test]
    #[should_panic(expected = "NEAR balance is too low")]
    fn near_payment_needs_funds() {
        let (mut c, id) = setup_near();
        ctx("owner.testnet", 0, T0);
        let _ = c.withdraw_near(id, U128(9 * NEAR + NEAR / 2));
        let p = propose_near(&mut c, id, 2 * NEAR, ADE);
        ctx("anyone.testnet", 0, T0);
        c.execute(p.id);
    }

    #[test]
    #[should_panic(expected = "only the owner can fund")]
    fn only_the_owner_funds() {
        let (mut c, id) = setup_near();
        ctx("agent.testnet", NEAR, T0);
        c.fund_mandate(id);
    }

    #[test]
    #[should_panic(expected = "only the owner can withdraw")]
    fn the_agent_cannot_withdraw_the_balance() {
        let (mut c, id) = setup_near();
        ctx("agent.testnet", 0, T0);
        let _ = c.withdraw_near(id, U128(NEAR));
    }

    #[test]
    fn owner_withdraws_unspent_near() {
        let (mut c, id) = setup_near();
        ctx("owner.testnet", 0, T0);
        let _ = c.withdraw_near(id, U128(4 * NEAR));
        assert_eq!(c.get_near_balance(id).0, 6 * NEAR);
    }

    #[test]
    #[should_panic(expected = "settle on-chain")]
    fn executor_cannot_report_on_a_near_payment() {
        let (mut c, id) = setup_near();
        let p = propose_near(&mut c, id, 2 * NEAR, ADE);
        ctx("anyone.testnet", 0, T0);
        c.execute(p.id);
        ctx("exec.testnet", 0, T0);
        c.report_execution(p.id, "0xabc".into());
    }

    #[test]
    fn protocol_fees_mandate_native_and_linkdrop() {
        let mut c = Bridle::new("exec.testnet".parse().unwrap());
        c.set_fees(
            "treasury.testnet".parse().unwrap(),
            U128(NEAR / 4),      // 0.25 NEAR mandate fee
            U128(NEAR / 20),     // 0.05 NEAR claim-link fee
            25,                  // 0.25% native NEAR payment fee
        );
        let cfg = c.get_fee_config();
        assert_eq!(cfg.treasury.as_str(), "treasury.testnet");
        assert_eq!(cfg.native_fee_bps, 25);

        // Creating a mandate collects mandate_fee
        ctx("owner.testnet", NEAR, T0);
        let m = c.create_mandate(
            "agent.testnet".parse().unwrap(),
            vec![Chain::Near],
            vec!["NEAR".into()],
            vec![Recipient { chain: Chain::Near, address: ADE.into() }],
            U128(10 * NEAR),
            U128(20 * NEAR),
            U128(10 * NEAR),
            60,
            U128(0),
            7,
        );
        assert_eq!(c.get_fee_config().fees_collected.0, NEAR / 4);

        // Native NEAR payment deducts 25 bps on success
        ctx("owner.testnet", 10 * NEAR, T0);
        c.fund_mandate(m.id);
        let p = propose_near(&mut c, m.id, 4 * NEAR, ADE);
        ctx("anyone.testnet", 0, T0);
        c.execute(p.id);
        c.on_near_paid(p.id, Ok(()));
        let expected_native_fee = (4 * NEAR) * 25 / 10_000;
        assert_eq!(c.get_fee_config().fees_collected.0, NEAR / 4 + expected_native_fee);

        // Linkdrop wrapper collects claim_fee
        let pk: near_sdk::PublicKey = "ed25519:6E8sCci9badyRkXb3JoRpBj5p8C6Tw41ELDZoiihKEtp".parse().unwrap();
        ctx("sender.testnet", NEAR + NEAR / 10 + NEAR / 20, T0);
        let _ = c.create_linkdrop(pk);
        assert_eq!(
            c.get_fee_config().fees_collected.0,
            NEAR / 4 + expected_native_fee + NEAR / 20
        );
    }

    #[test]
    #[should_panic(expected = "5% cap")]
    fn fee_bps_above_cap_is_rejected() {
        let mut c = Bridle::new("exec.testnet".parse().unwrap());
        c.set_fees("treasury.testnet".parse().unwrap(), U128(0), U128(0), 501);
    }

    impl Bridle {
        fn clone_for_test(&self) -> Bridle {
            let mut c = Bridle::new(self.executor.clone());
            for m in self.mandates.values() { c.mandates.insert(m.id, m.clone()); }
            for p in self.proposals.values() { c.proposals.insert(p.id, p.clone()); }
            c.next_mandate = self.next_mandate;
            c.next_proposal = self.next_proposal;
            for (k, v) in self.near_balances.iter() { c.near_balances.insert(*k, *v); }
            c
        }
    }
}
