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

/// EVM addresses (Base and Robinhood) match regardless of letter case. Rules saved before
/// addresses were normalised may hold a checksummed (mixed-case) address, so compare without
/// case. Other chains stay exact.
fn same_recipient(chain: Chain, a: &str, b: &str) -> bool {
    if is_evm(chain) {
        a.eq_ignore_ascii_case(b)
    } else {
        a == b
    }
}

use near_sdk::json_types::{U128, U64};
use near_sdk::store::{IterableMap, LookupMap, LookupSet};
use near_sdk::{
    env, near, require, AccountId, BorshStorageKey, Gas, NearToken, PanicOnDefault, Promise,
    PromiseError, PublicKey,
};
use near_sdk::Allowance;

const DAY_NS: u64 = 86_400 * 1_000_000_000;
/// How long a claim link stays claimable.
const CLAIM_TTL_NS: u64 = 2 * DAY_NS;
const MAX_LINKS_PER_SENDER: usize = 200;
const SEC_NS: u64 = 1_000_000_000;
const MIN_WINDOW_S: u64 = 60;
const MAX_WINDOW_S: u64 = 86_400;
const MAX_EXPIRY_DAYS: u64 = 30;
const MAX_ALLOWLIST: usize = 50;
/// Bounds on mandate shape (audit L8): the chain enum has four variants, and no rule needs more
/// than a handful of assets. Caps are shared across chains/assets in one unit (see AUDIT.md).
const MAX_CHAINS: usize = 4;
const MAX_ASSETS: usize = 8;
/// Bytes charged (saturating, never blocking the flag) for a flag's stored flagger + reason.
const FLAG_BYTES: u64 = 400;
/// Grace after mandate expiry for proposals created before expiry to finish clearing/signing
/// (audit L7). Bounded by the longest challenge window plus an hour.
const EXECUTION_GRACE_NS: u64 = (MAX_WINDOW_S + 3600) * SEC_NS;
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
/// Storage reserved for the agent identity and purpose metadata written by an A2A proposal.
const AGENT_PAYMENT_BYTES: u64 = 500;
/// Storage reserved for one registered destination mapping.
const AGENT_RECIPIENT_BYTES: u64 = 250;
/// Longest recipient and asset string an agent may submit.
const MAX_RECIPIENT_LEN: usize = 128;
const MAX_ASSET_LEN: usize = 16;

// ── Deployment config: Chain Signatures + EVM chains (TESTNET values) ──
// These are compile-time constants on purpose: the token a payment goes to must never be
// changeable at runtime, or whoever could change it could redirect every payment. A mainnet
// deployment is a fresh contract built with mainnet values here (signer `v1.signer`, Base
// mainnet chain id/token, Robinhood mainnet chain id/token — verify each against the chain's
// own docs at cutover; do not copy testnet values). Derived mandate addresses depend on the
// signer and this contract's account, so testnet-funded addresses do not carry over: plan the
// cutover as a new deployment with new mandates, not a state migration. See contract/AUDIT.md.
/// NEAR MPC signer. Mainnet is `v1.signer`.
const SIGNER_ID: &str = "v1.signer-prod.testnet";
/// Base Sepolia.
const BASE_CHAIN_ID: u64 = 84_532;
/// Circle USDC on Base Sepolia.
const BASE_USDC: &str = "0x036cbd53842c5426634e7929541ec2318f3dcf7e";
/// Robinhood Chain testnet.
const ROBINHOOD_CHAIN_ID: u64 = 46_630;
/// Canonical Paxos Global Dollar (USDG, 6 decimals) on Robinhood Chain testnet. Fixed in code,
/// never changeable at runtime, so nobody can redirect payments to another token.
const ROBINHOOD_TOKEN: &str = "0x7E955252E15c84f5768B83c41a71F9eba181802F";

/// An EVM chain the contract can build and sign a payment for.
#[derive(Clone, Copy)]
struct EvmChain {
    chain_id: u64,
    token: &'static str,
    asset: &'static str,
}

/// Where each EVM chain's payments go. `None` means the chain is known but not switched on.
fn evm_chain(chain: Chain) -> Option<EvmChain> {
    match chain {
        Chain::Base => Some(EvmChain { chain_id: BASE_CHAIN_ID, token: BASE_USDC, asset: "USDC" }),
        Chain::Robinhood if ROBINHOOD_TOKEN != "0x0000000000000000000000000000000000000000" => {
            Some(EvmChain { chain_id: ROBINHOOD_CHAIN_ID, token: ROBINHOOD_TOKEN, asset: "USDG" })
        }
        _ => None,
    }
}

fn is_evm(chain: Chain) -> bool {
    matches!(chain, Chain::Base | Chain::Robinhood)
}
/// The executor picks nonce and fees; these caps bound what a bad executor can burn in gas.
const MAX_GAS_LIMIT: u64 = 250_000;
const MAX_FEE_PER_GAS: u128 = 200_000_000_000; // 200 gwei
const SIGN_GAS: Gas = Gas::from_tgas(230);
const CALLBACK_GAS: Gas = Gas::from_tgas(15);
/// No fee may be set above this, so a compromised contract key cannot turn fees into a drain.
const MAX_FEE: u128 = 1_000_000_000_000_000_000_000_000; // 1 NEAR
const LINKDROP_GAS: Gas = Gas::from_tgas(30);
/// Kept by the contract out of every claim link: pays the storage for the record and the link
/// key, and the gas allowance the link key spends when it claims. The payout is what is left
/// after this and the claim fee, so no other user's funds ever pay for a link.
pub const CLAIM_OVERHEAD: u128 = 10_000_000_000_000_000_000_000; // 0.01 NEAR
/// Gas budget of a link key. NEAR checks it against the prepaid gas priced at about 10x the
/// current gas price (measured on testnet: 30.9 TGas cost 0.0309 NEAR of allowance while the
/// reported price was 0.0001 NEAR/TGas), so 0.005 NEAR could not cover even a `claim`. 0.1 NEAR
/// covers `create_account_and_claim` at 70 TGas with room for the price to rise. Real gas is
/// burned at the real price, so the gas a link can ever cost stays near `CLAIM_OVERHEAD`, and
/// what the overhead does not spend stays as protocol fees.
pub const CLAIM_KEY_ALLOWANCE: u128 = 100_000_000_000_000_000_000_000; // 0.1 NEAR
const MIN_CLAIM_PAYOUT: u128 = 10_000_000_000_000_000_000_000; // 0.01 NEAR
const CLAIM_METHODS: &str = "claim,create_account_and_claim";
const WD_BALANCE: u8 = 0;
const WD_RESERVE: u8 = 1;
const WD_BOND: u8 = 2;

const STALE_SIGNING_NS: u64 = 7 * DAY_NS;

#[near(serializers = [json, borsh])]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Chain {
    Base,
    Solana,
    /// Native NEAR, paid out by this contract from the mandate's NEAR balance. No signer needed.
    Near,
    /// Robinhood Chain (an Arbitrum Orbit L2). Added last so stored values keep their meaning.
    Robinhood,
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

/// A receiving agent publishes a destination for one chain. This is an address book entry only;
/// the payer's mandate allowlist remains the payment authorization boundary.
#[near(serializers = [json, borsh])]
#[derive(Clone)]
pub struct RegisteredAgent {
    pub agent: AccountId,
    pub mandate_id: u64,
    pub chain: Chain,
    pub address: String,
    pub updated_at: U64,
}

/// Agent-to-agent context stored separately so Proposal's deployed Borsh layout stays stable.
#[near(serializers = [json, borsh])]
#[derive(Clone, PartialEq, Eq, Debug)]
pub struct AgentPaymentDetails {
    pub originating_agent: AccountId,
    pub recipient_agent: AccountId,
    pub purpose: String,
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
    EvmByOwner,
    Claimable,
    MandatesByAccount,
    ProposalsByMandate,
    Claims,
    ClaimsBySender,
    RegisteredAgents,
    PaymentDetails,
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
    /// Protocol fees. All zero until the contract account calls `set_fees`.
    fees: FeeConfig,
    /// Fees collected and not yet paid out. Only the treasury can withdraw them.
    fees_accrued: u128,
    /// Optional EVM owner address (lowercase 0x...) for rules created through the relayer.
    /// For these the stored `owner` is the relayer account, so every direct owner method is refused.
    evm_owners: LookupMap<u64, String>,
    /// Replay-protection nonce per lowercase 0x... EVM owner address.
    evm_nonces: LookupMap<String, u64>,
    /// Rule ids per lowercase 0x... EVM owner, so listing an owner's rules does not walk every rule.
    evm_by_owner: LookupMap<String, Vec<u64>>,
    /// NEAR owed to an account whose payout transfer failed (audit L3). Claimable any time with
    /// `claim_payout`; never stranded in the contract without a ledger entry.
    claimable: LookupMap<AccountId, u128>,
    /// Rule ids per NEAR account (owner or agent), so `list_mandates_for` does not scan (L6).
    mandates_by_account: LookupMap<AccountId, Vec<u64>>,
    /// Proposal ids per mandate, oldest first, so `list_proposals` does not scan (L6).
    proposals_by_mandate: LookupMap<u64, Vec<u64>>,
    /// Claim links, keyed by the link's public key string. The money is held here until the
    /// link key claims it or the sender cancels. A record exists for the whole life of a link,
    /// including while a promise about it is in flight, so its key can never be re-registered
    /// underneath a pending callback (audit M2).
    claims: LookupMap<String, ClaimLink>,
    /// Link keys per sender, so a wallet can list (and cancel) its own links without the
    /// secrets. Kept in step with `claims` at every insert and remove.
    claims_by_sender: LookupMap<AccountId, Vec<String>>,
    /// Receiving identities are labels for destinations, never spending credentials.
    registered_agents: LookupMap<String, RegisteredAgent>,
    /// Optional A2A context keyed by proposal id; separate from the stable Proposal layout.
    payment_details: LookupMap<u64, AgentPaymentDetails>,
}

/// Where a claim link is in its life. Only `Open` links can be claimed or cancelled; the other
/// states mean a promise is in flight and its callback owns the next transition.
#[near(serializers = [borsh, json])]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum ClaimState {
    /// Record stored, the add-key promise has not landed yet.
    Pending,
    /// Key added; the link can be claimed or cancelled.
    Open,
    /// A claim payout is in flight.
    Claiming,
    /// A cancel (key deletion) is in flight; the refund follows in its callback.
    Cancelling,
}

/// One claim link: who funded it, how much the claimer receives, its state, and when it stops
/// being claimable. After `expires_at` the key can no longer claim and anyone may cancel the
/// link, which refunds the sender (never the caller).
#[near(serializers = [borsh, json])]
#[derive(Clone)]
pub struct ClaimLink {
    pub sender: AccountId,
    pub amount: U128,
    pub state: ClaimState,
    pub expires_at: U64,
}

/// A link as listed for its sender: the key plus the record.
#[near(serializers = [json])]
pub struct ClaimEntry {
    pub key: String,
    pub sender: AccountId,
    pub amount: U128,
    pub state: ClaimState,
    pub expires_at: U64,
}

/// State layout before claim links (everything except `claims`). `migrate_v8`.
#[near(serializers = [borsh])]
struct BridleV8 {
    executor: AccountId,
    next_mandate: u64,
    next_proposal: u64,
    mandates: IterableMap<u64, Mandate>,
    proposals: IterableMap<u64, Proposal>,
    signing: IterableMap<u64, SigningRecord>,
    near_balances: IterableMap<u64, u128>,
    holds: LookupMap<u64, u64>,
    reserve: LookupMap<u64, u128>,
    sweeps: LookupSet<u64>,
    burned: u128,
    fees: FeeConfig,
    fees_accrued: u128,
    evm_owners: LookupMap<u64, String>,
    evm_nonces: LookupMap<String, u64>,
    evm_by_owner: LookupMap<String, Vec<u64>>,
    claimable: LookupMap<AccountId, u128>,
    mandates_by_account: LookupMap<AccountId, Vec<u64>>,
    proposals_by_mandate: LookupMap<u64, Vec<u64>>,
}

/// State layout before L3/L6 (no claimable ledger, no account/mandate indexes). `migrate_v7`.
#[near(serializers = [borsh])]
struct BridleV7 {
    executor: AccountId,
    next_mandate: u64,
    next_proposal: u64,
    mandates: IterableMap<u64, Mandate>,
    proposals: IterableMap<u64, Proposal>,
    signing: IterableMap<u64, SigningRecord>,
    near_balances: IterableMap<u64, u128>,
    holds: LookupMap<u64, u64>,
    reserve: LookupMap<u64, u128>,
    sweeps: LookupSet<u64>,
    burned: u128,
    fees: FeeConfig,
    fees_accrued: u128,
    evm_owners: LookupMap<u64, String>,
    evm_nonces: LookupMap<String, u64>,
    evm_by_owner: LookupMap<String, Vec<u64>>,
}

/// Build the L6 indexes from existing mandates/proposals (one pass; used by every migrate).
fn build_indexes(
    mandates: &IterableMap<u64, Mandate>,
    proposals: &IterableMap<u64, Proposal>,
) -> (LookupMap<AccountId, Vec<u64>>, LookupMap<u64, Vec<u64>>) {
    let mut by_account: LookupMap<AccountId, Vec<u64>> = LookupMap::new(Key::MandatesByAccount);
    let mut ms: Vec<&Mandate> = mandates.values().collect();
    ms.sort_by_key(|m| m.id);
    for m in ms {
        for acct in [&m.owner, &m.agent] {
            let mut ids = by_account.get(acct).cloned().unwrap_or_default();
            if !ids.contains(&m.id) {
                ids.push(m.id);
                by_account.insert(acct.clone(), ids);
            }
        }
    }
    let mut by_mandate: LookupMap<u64, Vec<u64>> = LookupMap::new(Key::ProposalsByMandate);
    let mut ps: Vec<&Proposal> = proposals.values().collect();
    ps.sort_by_key(|p| p.id);
    for pr in ps {
        let mut ids = by_mandate.get(&pr.mandate_id).cloned().unwrap_or_default();
        ids.push(pr.id);
        by_mandate.insert(pr.mandate_id, ids);
    }
    (by_account, by_mandate)
}

/// Protocol fees, all in yoctoNEAR. A rule's fee is fixed when the rule is created, so changing
/// the config later never reaches rules that already exist.
#[near(serializers = [borsh, json])]
#[derive(Clone)]
pub struct FeeConfig {
    pub treasury: Option<AccountId>,
    /// Charged once when a rule is created, out of the attached deposit.
    pub mandate_fee: U128,
    /// Charged per claim link created, out of the attached deposit.
    pub claim_fee: U128,
    /// Account whose `send(public_key)` creates the claim link (`testnet` on testnet).
    pub linkdrop_account: AccountId,
}

fn default_fees() -> FeeConfig {
    FeeConfig {
        treasury: None,
        mandate_fee: U128(0),
        claim_fee: U128(0),
        linkdrop_account: "testnet".parse().unwrap(),
    }
}

/// State layout with EVM owners but no per-owner index. Used only by `migrate_v6`.
#[near(serializers = [borsh])]
struct BridleV6 {
    executor: AccountId,
    next_mandate: u64,
    next_proposal: u64,
    mandates: IterableMap<u64, Mandate>,
    proposals: IterableMap<u64, Proposal>,
    signing: IterableMap<u64, SigningRecord>,
    near_balances: IterableMap<u64, u128>,
    holds: LookupMap<u64, u64>,
    reserve: LookupMap<u64, u128>,
    sweeps: LookupSet<u64>,
    burned: u128,
    fees: FeeConfig,
    fees_accrued: u128,
    evm_owners: LookupMap<u64, String>,
    evm_nonces: LookupMap<String, u64>,
}

/// State layout with fees but without EVM owners. Used only by `migrate_v5`.
#[near(serializers = [borsh])]
struct BridleV5 {
    executor: AccountId,
    next_mandate: u64,
    next_proposal: u64,
    mandates: IterableMap<u64, Mandate>,
    proposals: IterableMap<u64, Proposal>,
    signing: IterableMap<u64, SigningRecord>,
    near_balances: IterableMap<u64, u128>,
    holds: LookupMap<u64, u64>,
    reserve: LookupMap<u64, u128>,
    sweeps: LookupSet<u64>,
    burned: u128,
    fees: FeeConfig,
    fees_accrued: u128,
}

/// State layout with the audit fixes but without fees. Used only by `migrate_v4`.
#[near(serializers = [borsh])]
struct BridleV4 {
    executor: AccountId,
    next_mandate: u64,
    next_proposal: u64,
    mandates: IterableMap<u64, Mandate>,
    proposals: IterableMap<u64, Proposal>,
    signing: IterableMap<u64, SigningRecord>,
    near_balances: IterableMap<u64, u128>,
    holds: LookupMap<u64, u64>,
    reserve: LookupMap<u64, u128>,
    sweeps: LookupSet<u64>,
    burned: u128,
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

/// Every migrator builds the full current layout, so exactly one of them — the one matching the
/// layout actually deployed — must run, once. Running another afterwards would re-read current
/// state as an older layout and rebuild tables over live data (audit M3). Current-layout state
/// deserialises as `Bridle`; every older layout is a strict prefix and fails to, so this check
/// refuses a second migrator outright.
///
/// Read the raw `STATE` bytes and try to parse them: `env::state_read::<Bridle>()` panics with
/// "Cannot deserialize the contract state" on an older layout instead of returning `None`, which
/// killed every migrator in this guard on first real use (2026-12-13, bridle.testnet). No state
/// at all is not current-layout state, so it passes here and the migrator itself reports
/// "no old state".
fn require_unmigrated() {
    use near_sdk::borsh::BorshDeserialize;
    let already_current = env::storage_read(b"STATE")
        .is_some_and(|bytes| Bridle::try_from_slice(&bytes).is_ok());
    require!(
        !already_current,
        "state is already in the current layout; do not run a migrator again"
    );
}

/// Emergency pause flag. Kept under its own storage key, outside the `Bridle` struct, so adding
/// it needs no state migration: a deployment that never paused simply has no key. `Key` prefixes
/// are single bytes and the state lives under `STATE`, so this key collides with neither.
const PAUSED_KEY: &[u8] = b"PAUSED";

fn paused() -> bool {
    env::storage_read(PAUSED_KEY).is_some_and(|v| v.first() == Some(&1))
}

/// Refuses while paused. Guards everything that moves money to someone other than its owner or
/// brings new money in. What an owner needs to protect themselves (revoke, veto, flag, owner
/// withdrawals, the agent's bond and storage reserve refunds, cancelling a claim link) stays open.
fn require_not_paused() {
    require!(!paused(), "Bridle is paused. Payments and new rules are on hold; owners can still revoke and withdraw");
}

#[near]
impl Bridle {
    #[init]
    pub fn new(executor: AccountId) -> Self {
        Self {
            executor,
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
            fees: default_fees(),
            fees_accrued: 0,
            evm_owners: LookupMap::new(Key::EvmOwners),
            evm_nonces: LookupMap::new(Key::EvmNonces),
            evm_by_owner: LookupMap::new(Key::EvmByOwner),
            claimable: LookupMap::new(Key::Claimable),
            mandates_by_account: LookupMap::new(Key::MandatesByAccount),
            proposals_by_mandate: LookupMap::new(Key::ProposalsByMandate),
            claims: LookupMap::new(Key::Claims),
            claims_by_sender: LookupMap::new(Key::ClaimsBySender),
            registered_agents: LookupMap::new(Key::RegisteredAgents),
            payment_details: LookupMap::new(Key::PaymentDetails),
        }
    }

    /// Adds the claim-link table (empty) to the pre-claim-link layout (the one with the
    /// claimable ledger and indexes). Only for a deployment already on that layout — which is
    /// what bridle.testnet runs (verified on-chain 2026-12-13), so its upgrade is this migrator
    /// alone. Every migrator builds the full current layout, claim links included; never run two.
    #[private]
    #[init(ignore_state)]
    pub fn migrate_v8() -> Self {
        require_unmigrated();
        let old: BridleV8 = env::state_read().unwrap_or_else(|| env::panic_str("no old state"));
        Self {
            executor: old.executor,
            next_mandate: old.next_mandate,
            next_proposal: old.next_proposal,
            mandates: old.mandates,
            proposals: old.proposals,
            signing: old.signing,
            near_balances: old.near_balances,
            holds: old.holds,
            reserve: old.reserve,
            sweeps: old.sweeps,
            burned: old.burned,
            fees: old.fees,
            fees_accrued: old.fees_accrued,
            evm_owners: old.evm_owners,
            evm_nonces: old.evm_nonces,
            evm_by_owner: old.evm_by_owner,
            claimable: old.claimable,
            mandates_by_account: old.mandates_by_account,
            proposals_by_mandate: old.proposals_by_mandate,
            claims: LookupMap::new(Key::Claims),
            claims_by_sender: LookupMap::new(Key::ClaimsBySender),
            registered_agents: LookupMap::new(Key::RegisteredAgents),
            payment_details: LookupMap::new(Key::PaymentDetails),
        }
    }

    /// Upgrade the pre-L3/L6 layout: adds the claimable ledger and the claim-link table (both
    /// empty) and builds the account/mandate indexes in one pass. Only for a deployment still on
    /// that layout (bridle.testnet is past it — it runs `migrate_v8`); do not follow it with
    /// `migrate_v8` (the guard refuses, and it would be wrong: this already built that table).
    #[private]
    #[init(ignore_state)]
    pub fn migrate_v7() -> Self {
        require_unmigrated();
        let old: BridleV7 = env::state_read().unwrap_or_else(|| env::panic_str("no old state"));
        let (by_account, by_mandate) = build_indexes(&old.mandates, &old.proposals);
        Self {
            executor: old.executor,
            next_mandate: old.next_mandate,
            next_proposal: old.next_proposal,
            mandates: old.mandates,
            proposals: old.proposals,
            signing: old.signing,
            near_balances: old.near_balances,
            holds: old.holds,
            reserve: old.reserve,
            sweeps: old.sweeps,
            burned: old.burned,
            fees: old.fees,
            fees_accrued: old.fees_accrued,
            evm_owners: old.evm_owners,
            evm_nonces: old.evm_nonces,
            evm_by_owner: old.evm_by_owner,
            claimable: LookupMap::new(Key::Claimable),
            mandates_by_account: by_account,
            proposals_by_mandate: by_mandate,
            claims: LookupMap::new(Key::Claims),
            claims_by_sender: LookupMap::new(Key::ClaimsBySender),
            registered_agents: LookupMap::new(Key::RegisteredAgents),
            payment_details: LookupMap::new(Key::PaymentDetails),
        }
    }

    /// Contract account only. Rotates the executor: the account allowed to request signatures
    /// and report execution. A lost executor key would otherwise brick every EVM payment, and
    /// a compromised one could grief (bad nonce/fees, fake reports) until rotated. Takes effect
    /// immediately; proposals already Signing stay signable by the new executor.
    #[private]
    pub fn set_executor(&mut self, executor: AccountId) {
        // Explicit as well as #[private], so the gate holds however the method is reached.
        require!(
            env::predecessor_account_id() == env::current_account_id(),
            "only the contract account can set the executor"
        );
        let old = std::mem::replace(&mut self.executor, executor);
        event(
            "executor_set",
            format!("{{\"old\":\"{}\",\"new\":\"{}\"}}", old, self.executor),
        );
    }

    /// Emergency stop. The contract account or the executor can pause; only the contract account
    /// can resume. The executor's key is the hot one on a server, so letting it pause (and
    /// nothing more) means a monitor can stop payments in seconds without the cold key, while a
    /// stolen executor key still cannot restart them. While paused: no new rules, no funding,
    /// no agent proposals, no execution, no agent payment signatures, no claim links or payouts.
    pub fn pause(&mut self, reason: String) {
        let who = env::predecessor_account_id();
        require!(
            who == env::current_account_id() || who == self.executor,
            "only the contract account or the executor can pause"
        );
        require!(reason.len() <= 280, "reason is too long");
        require!(!paused(), "already paused");
        env::storage_write(PAUSED_KEY, &[1]);
        event(
            "paused",
            format!("{{\"by\":\"{}\",\"reason\":{}}}", who, near_sdk::serde_json::to_string(&reason).unwrap()),
        );
    }

    /// Resume after a pause. Contract account only, explicitly checked like `set_executor`.
    #[private]
    pub fn unpause(&mut self) {
        require!(
            env::predecessor_account_id() == env::current_account_id(),
            "only the contract account can resume"
        );
        require!(paused(), "not paused");
        env::storage_remove(PAUSED_KEY);
        event("unpaused", format!("{{\"by\":\"{}\"}}", env::predecessor_account_id()));
    }

    /// Whether the emergency pause is on.
    pub fn is_paused(&self) -> bool {
        paused()
    }

    /// Upgrade a contract that has EVM owners but no per-owner index. Keeps all data and builds the
    /// index with one pass over the rules, so run it while there are few. Call once, by the
    /// contract account, right after deploying.
    #[private]
    #[init(ignore_state)]
    pub fn migrate_v6() -> Self {
        require_unmigrated();
        let old: BridleV6 = env::state_read().unwrap_or_else(|| env::panic_str("no old state"));
        let mut by_owner: LookupMap<String, Vec<u64>> = LookupMap::new(Key::EvmByOwner);
        for m in old.mandates.values() {
            if let Some(owner) = old.evm_owners.get(&m.id) {
                let mut ids = by_owner.get(owner).cloned().unwrap_or_default();
                ids.push(m.id);
                by_owner.insert(owner.clone(), ids);
            }
        }
        let (by_account, by_mandate) = build_indexes(&old.mandates, &old.proposals);
        Self {
            executor: old.executor,
            next_mandate: old.next_mandate,
            next_proposal: old.next_proposal,
            mandates: old.mandates,
            proposals: old.proposals,
            signing: old.signing,
            near_balances: old.near_balances,
            holds: old.holds,
            reserve: old.reserve,
            sweeps: old.sweeps,
            burned: old.burned,
            fees: old.fees,
            fees_accrued: old.fees_accrued,
            evm_owners: old.evm_owners,
            evm_nonces: old.evm_nonces,
            evm_by_owner: by_owner,
            claimable: LookupMap::new(Key::Claimable),
            mandates_by_account: by_account,
            proposals_by_mandate: by_mandate,
            claims: LookupMap::new(Key::Claims),
            claims_by_sender: LookupMap::new(Key::ClaimsBySender),
            registered_agents: LookupMap::new(Key::RegisteredAgents),
            payment_details: LookupMap::new(Key::PaymentDetails),
        }
    }

    /// Upgrade a contract that has fees but no EVM owners. Keeps all data. Call once, by the
    /// contract account, right after deploying.
    #[private]
    #[init(ignore_state)]
    pub fn migrate_v5() -> Self {
        require_unmigrated();
        let old: BridleV5 = env::state_read().unwrap_or_else(|| env::panic_str("no old state"));
        let (by_account, by_mandate) = build_indexes(&old.mandates, &old.proposals);
        Self {
            executor: old.executor,
            next_mandate: old.next_mandate,
            next_proposal: old.next_proposal,
            mandates: old.mandates,
            proposals: old.proposals,
            signing: old.signing,
            near_balances: old.near_balances,
            holds: old.holds,
            reserve: old.reserve,
            sweeps: old.sweeps,
            burned: old.burned,
            fees: old.fees,
            fees_accrued: old.fees_accrued,
            evm_owners: LookupMap::new(Key::EvmOwners),
            evm_nonces: LookupMap::new(Key::EvmNonces),
            evm_by_owner: LookupMap::new(Key::EvmByOwner),
            claimable: LookupMap::new(Key::Claimable),
            mandates_by_account: by_account,
            proposals_by_mandate: by_mandate,
            claims: LookupMap::new(Key::Claims),
            claims_by_sender: LookupMap::new(Key::ClaimsBySender),
            registered_agents: LookupMap::new(Key::RegisteredAgents),
            payment_details: LookupMap::new(Key::PaymentDetails),
        }
    }

    /// Upgrade a contract that already has the audit-fix layout (holds, reserve, sweeps) to the
    /// one with fees. Keeps all data; fees start at zero. Call once, by the contract account,
    /// right after deploying.
    #[private]
    #[init(ignore_state)]
    pub fn migrate_v4() -> Self {
        require_unmigrated();
        let old: BridleV4 = env::state_read().unwrap_or_else(|| env::panic_str("no old state"));
        let (by_account, by_mandate) = build_indexes(&old.mandates, &old.proposals);
        Self {
            executor: old.executor,
            next_mandate: old.next_mandate,
            next_proposal: old.next_proposal,
            mandates: old.mandates,
            proposals: old.proposals,
            signing: old.signing,
            near_balances: old.near_balances,
            holds: old.holds,
            reserve: old.reserve,
            sweeps: old.sweeps,
            burned: old.burned,
            fees: default_fees(),
            fees_accrued: 0,
            evm_owners: LookupMap::new(Key::EvmOwners),
            evm_nonces: LookupMap::new(Key::EvmNonces),
            evm_by_owner: LookupMap::new(Key::EvmByOwner),
            claimable: LookupMap::new(Key::Claimable),
            mandates_by_account: by_account,
            proposals_by_mandate: by_mandate,
            claims: LookupMap::new(Key::Claims),
            claims_by_sender: LookupMap::new(Key::ClaimsBySender),
            registered_agents: LookupMap::new(Key::RegisteredAgents),
            payment_details: LookupMap::new(Key::PaymentDetails),
        }
    }

    /// Upgrade a contract deployed with the native NEAR payments layout. Keeps every mandate,
    /// proposal, signing record and NEAR balance, and counts the proposals that are Flagged or
    /// Signing (one pass over the proposals, so run it while there are few). Call once, by the
    /// contract account, right after deploying the new code.
    #[private]
    #[init(ignore_state)]
    pub fn migrate() -> Self {
        require_unmigrated();
        let old: BridleV3 = env::state_read().unwrap_or_else(|| env::panic_str("no old state"));
        let mut holds: LookupMap<u64, u64> = LookupMap::new(Key::Holds);
        for p in old.proposals.values() {
            if matches!(p.status, ProposalStatus::Flagged | ProposalStatus::Signing) {
                let n = holds.get(&p.mandate_id).copied().unwrap_or(0);
                holds.insert(p.mandate_id, n + 1);
            }
        }
        let (by_account, by_mandate) = build_indexes(&old.mandates, &old.proposals);
        Self {
            executor: old.executor,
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
            fees: default_fees(),
            fees_accrued: 0,
            evm_owners: LookupMap::new(Key::EvmOwners),
            evm_nonces: LookupMap::new(Key::EvmNonces),
            evm_by_owner: LookupMap::new(Key::EvmByOwner),
            claimable: LookupMap::new(Key::Claimable),
            mandates_by_account: by_account,
            proposals_by_mandate: by_mandate,
            claims: LookupMap::new(Key::Claims),
            claims_by_sender: LookupMap::new(Key::ClaimsBySender),
            registered_agents: LookupMap::new(Key::RegisteredAgents),
            payment_details: LookupMap::new(Key::PaymentDetails),
        }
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

    /// Relayed EVM-owner version of `create_mandate`. The relayer attaches the NEAR deposit and
    /// pays gas; the EVM owner authorises the rule with an EIP-191 signature checked on-chain with
    /// `env::ecrecover`. EVM-owned rules cannot use native NEAR payments (their caps are in NEAR and
    /// the owner has no NEAR account). The stored `owner` is the relayer, so every direct owner method
    /// refuses these rules: only a valid owner signature can change them.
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
        require!(!chains.contains(&Chain::Near), "a rule owned by an EVM address cannot use native NEAR payments");
        let action = Self::format_create_action(&agent, &chains, &assets, &allowlist, per_tx_cap, daily_cap, cooling_threshold, challenge_window_s, bond, expiry_days);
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
        let mut ids = self.evm_by_owner.get(&norm).cloned().unwrap_or_default();
        ids.push(m.id);
        self.evm_by_owner.insert(norm.clone(), ids);
        event("evm_owner_set", format!("{{\"id\":{},\"evm_owner\":\"{}\"}}", m.id, norm));
        m
    }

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
        require_not_paused();
        require!(!chains.is_empty() && chains.len() <= MAX_CHAINS, "choose 1 to 4 chains");
        require!(!assets.is_empty() && assets.len() <= MAX_ASSETS, "choose 1 to 8 assets");
        for (i, c) in chains.iter().enumerate() {
            require!(!chains[..i].contains(c), "duplicate chain");
        }
        let assets_up: Vec<String> = assets.iter().map(|a| a.to_uppercase()).collect();
        for (i, a) in assets_up.iter().enumerate() {
            require!(!assets_up[..i].contains(a), "duplicate asset");
            require!(
                !a.is_empty() && a.len() <= 16 && a.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit()),
                "asset names must be 1-16 chars of A-Z/0-9"
            );
        }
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
        for (i, r) in allowlist.iter().enumerate() {
            require!(
                !allowlist[..i].iter().any(|q| q.chain == r.chain && same_recipient(r.chain, &q.address, &r.address)),
                "duplicate allowlist entry"
            );
            require!(chains.contains(&r.chain), "allowlist uses a chain the mandate does not allow");
            require!(!r.address.trim().is_empty() && r.address.len() <= 128, "bad recipient address");
            match r.chain {
                Chain::Base | Chain::Robinhood => require!(evm::parse_address(&r.address).is_some(), "allowlist has an invalid EVM address"),
                Chain::Near => require!(r.address.parse::<AccountId>().is_ok(), "allowlist has an invalid NEAR account"),
                Chain::Solana => require!(
                    (32..=44).contains(&r.address.trim().len())
                        && r.address.trim().bytes().all(|b| matches!(b, b'1'..=b'9' | b'A'..=b'H' | b'J'..=b'N' | b'P'..=b'Z' | b'a'..=b'k' | b'm'..=b'z')),
                    "allowlist has an invalid Solana address"
                ),
            }
        }
        let allowlist: Vec<Recipient> = allowlist
            .into_iter()
            .map(|mut r| {
                if is_evm(r.chain) {
                    if let Some(addr) = evm::parse_address(&r.address) {
                        r.address = format!("0x{}", evm::hex(&addr));
                    }
                }
                r
            })
            .collect();
        let now = env::block_timestamp();
        let id = self.next_mandate;
        self.next_mandate += 1;
        let m = Mandate {
            id,
            owner,
            agent,
            chains,
            assets: assets_up,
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
        self.index_mandate(&m.owner, &m.agent, id);
        self.reserve.insert(id, 0);
        let own_bytes = 800
            + m.allowlist.iter().map(|r| r.address.len() as u64 + 8).sum::<u64>()
            + m.assets.iter().map(|a| a.len() as u64 + 4).sum::<u64>();
        let own_cost = own_bytes as u128 * env::storage_byte_cost().as_yoctonear();
        let attached = env::attached_deposit().as_yoctonear();
        let fee = self.fees.mandate_fee.0;
        require!(
            attached >= own_cost + fee + MIN_STORAGE_RESERVE,
            "attach NEAR for the mandate's storage, the protocol fee and its reserve (at least 0.05 NEAR above storage cost plus fee)"
        );
        self.fees_accrued += fee;
        self.reserve.insert(id, attached - own_cost - fee);
        event("mandate_created", format!("{{\"id\":{},\"owner\":\"{}\",\"agent\":\"{}\"}}", id, m.owner, m.agent));
        m
    }

    /// Instant revoke. Nothing that is not yet signed can move again. This is a single write on
    /// purpose: it never loops over proposals, so nobody can make it too expensive to call.
    /// Proposals still waiting are closed afterwards with `close_dead_proposal`.
    pub fn revoke(&mut self, mandate_id: u64) {
        let m = self.mandate(mandate_id);
        self.require_direct_owner(&m, "only the owner can revoke");
        self.revoke_inner(mandate_id, m);
    }

    /// Relayed EVM-owner revoke.
    pub fn evm_revoke(&mut self, mandate_id: u64, evm_owner: String, nonce: u64, deadline_ms: u64, signature: String) {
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
        self.require_direct_owner(&m, "only the owner can change limits");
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
        let action = format!("update_limits:{}:{}:{}:{}:{}", mandate_id, per_tx_cap.0, daily_cap.0, cooling_threshold.0, challenge_window_s);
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
        require_not_paused();
        let m = self.mandate(mandate_id);
        self.require_direct_owner(&m, "only the owner can fund");
        let amt = env::attached_deposit().as_yoctonear();
        require!(amt > 0, "attach NEAR to fund the mandate");
        let bal = self.near_balances.get(&mandate_id).copied().unwrap_or(0);
        self.near_balances.insert(mandate_id, bal + amt);
        event("near_funded", format!("{{\"mandate\":{},\"amount\":\"{}\"}}", mandate_id, amt));
    }

    /// The owner takes unspent NEAR back, any time, even after a revoke.
    pub fn withdraw_near(&mut self, mandate_id: u64, amount: U128) -> Promise {
        let m = self.mandate(mandate_id);
        self.require_direct_owner(&m, "only the owner can withdraw");
        let bal = self.near_balances.get(&mandate_id).copied().unwrap_or(0);
        require!(amount.0 > 0 && amount.0 <= bal, "amount exceeds the mandate's NEAR balance");
        self.near_balances.insert(mandate_id, bal - amount.0);
        event("near_withdrawn", format!("{{\"mandate\":{},\"amount\":\"{}\"}}", mandate_id, amount.0));
        Promise::new(m.owner)
            .transfer(NearToken::from_yoctonear(amount.0))
            .then(Self::ext(env::current_account_id()).with_static_gas(CALLBACK_GAS).on_withdraw_done(WD_BALANCE, mandate_id, amount))
    }

    // ───────────── owner: storage reserve ─────────────

    /// The owner tops up the mandate's storage reserve (it pays for the agent's proposals).
    #[payable]
    pub fn fund_storage(&mut self, mandate_id: u64) {
        require_not_paused();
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
        Promise::new(m.owner)
            .transfer(NearToken::from_yoctonear(amount.0))
            .then(Self::ext(env::current_account_id()).with_static_gas(CALLBACK_GAS).on_withdraw_done(WD_RESERVE, mandate_id, amount))
    }

    /// The owner takes USDC back out of the mandate's Base address, in any state of the mandate
    /// (revoked and expired included). Without this, USDC left at the address when a mandate ends
    /// could never be moved again. The caps do not apply: it is the owner's own money. The
    /// proposal goes straight to `Signing`; the executor signs and broadcasts it as usual.
    pub fn owner_withdraw_base(&mut self, mandate_id: u64, amount: U128, recipient: String) -> Proposal {
        self.owner_withdraw_evm(mandate_id, Chain::Base, amount, recipient)
    }

    /// The same withdrawal for any EVM chain the contract supports (Base, Robinhood Chain).
    pub fn owner_withdraw_evm(&mut self, mandate_id: u64, chain: Chain, amount: U128, recipient: String) -> Proposal {
        let m = self.mandate(mandate_id);
        self.require_direct_owner(&m, "only the owner can withdraw");
        self.owner_withdraw_inner(mandate_id, chain, amount, recipient)
    }

    /// Relayed EVM-owner withdrawal from the rule's address on any supported EVM chain.
    #[allow(clippy::too_many_arguments)]
    pub fn evm_owner_withdraw(
        &mut self,
        mandate_id: u64,
        chain: Chain,
        amount: U128,
        recipient: String,
        evm_owner: String,
        nonce: u64,
        deadline_ms: u64,
        signature: String,
    ) -> Proposal {
        let addr = evm::parse_address(&recipient).unwrap_or_else(|| env::panic_str("recipient is not a valid EVM address"));
        let action = format!("owner_withdraw:{}:{:?}:{}:0x{}", mandate_id, chain, amount.0, evm::hex(&addr));
        let norm = self.verify_evm_action(&evm_owner, nonce, deadline_ms, &action, &signature);
        self.require_evm_owner(mandate_id, &norm);
        self.owner_withdraw_inner(mandate_id, chain, amount, recipient)
    }

    // ───────────── agent ─────────────

    /// The agent posts its bond. Required before it can propose.
    #[payable]
    pub fn post_bond(&mut self, mandate_id: u64) {
        require_not_paused();
        let mut m = self.mandate(mandate_id);
        require!(env::predecessor_account_id() == m.agent, "only the agent posts the bond");
        m.bond_posted = U128(m.bond_posted.0 + env::attached_deposit().as_yoctonear());
        self.mandates.insert(mandate_id, m);
    }

    /// The direct owner of an agent mandate registers its chain-specific receiving destination.
    /// Registration does not authorize payments; every payer must independently allowlist it.
    pub fn register_agent_recipient(&mut self, mandate_id: u64, chain: Chain, address: String) -> RegisteredAgent {
        let m = self.mandate(mandate_id);
        require!(self.is_direct_owner(&m), "only the mandate owner can register an agent recipient");
        require!(m.state == MandateState::Active && env::block_timestamp() < m.expires_at.0, "mandate is not active");
        require!(m.chains.contains(&chain), "chain is not allowed by the receiving mandate");
        let agent = m.agent.clone();
        require!(address.len() <= MAX_RECIPIENT_LEN, "recipient too long");
        let address = if is_evm(chain) {
            let parsed = evm::parse_address(&address).unwrap_or_else(|| env::panic_str("invalid EVM recipient"));
            format!("0x{}", evm::hex(&parsed))
        } else {
            require!(chain == Chain::Near, "recipient registration is not supported for this chain");
            require!(address.parse::<AccountId>().is_ok(), "invalid NEAR recipient");
            address
        };
        let key = format!("{:?}:{}", chain, agent);
        if let Some(existing) = self.registered_agents.get(&key) {
            if existing.mandate_id != mandate_id {
                let prior = self.mandates.get(&existing.mandate_id);
                require!(
                    prior.map_or(true, |p| p.state != MandateState::Active || env::block_timestamp() >= p.expires_at.0)
                        || prior.is_some_and(|p| p.owner == m.owner),
                    "recipient agent is registered by another mandate owner"
                );
            }
        } else {
            self.charge_extra_storage(mandate_id, AGENT_RECIPIENT_BYTES);
        }
        let rec = RegisteredAgent { agent: agent.clone(), mandate_id, chain, address, updated_at: U64(env::block_timestamp()) };
        self.registered_agents.insert(key, rec.clone());
        rec
    }

    /// Removing a receiving identity does not affect mandates or grant the receiver authority.
    pub fn unregister_agent_recipient(&mut self, mandate_id: u64, chain: Chain) {
        let m = self.mandate(mandate_id);
        require!(self.is_direct_owner(&m), "only the mandate owner can unregister an agent recipient");
        let key = format!("{:?}:{}", chain, m.agent);
        if let Some(rec) = self.registered_agents.get(&key) {
            require!(rec.mandate_id == mandate_id, "recipient registration belongs to another mandate");
        }
        self.registered_agents.remove(&key);
    }

    pub fn get_agent_recipient(&self, agent: AccountId, chain: Chain) -> Option<RegisteredAgent> {
        let rec = self.registered_agents.get(&format!("{:?}:{}", chain, agent))?.clone();
        let mandate = self.mandates.get(&rec.mandate_id)?;
        (mandate.state == MandateState::Active && env::block_timestamp() < mandate.expires_at.0).then_some(rec)
    }

    pub fn get_agent_payment_details(&self, proposal_id: u64) -> Option<AgentPaymentDetails> {
        self.payment_details.get(&proposal_id).cloned()
    }

    /// Propose directly to another registered agent. Its registration only resolves a destination;
    /// this mandate's allowlist, caps, review window, expiry, and revocation still decide payment.
    pub fn propose_agent_payment(
        &mut self,
        mandate_id: u64,
        recipient_agent: AccountId,
        chain: Chain,
        asset: String,
        amount: U128,
        purpose: String,
    ) -> Proposal {
        require!(
            !purpose.trim().is_empty() && purpose.len() <= 256 && !purpose.chars().any(char::is_control),
            "purpose must be 1-256 printable bytes"
        );
        let m = self.mandate(mandate_id);
        require!(env::predecessor_account_id() == m.agent, "only the mandate's agent can propose");
        // Keep unknown or inactive identities visible as blocked proposals. The empty destination
        // cannot match a valid owner-approved recipient, so the normal allowlist check rejects it.
        let address = self.get_agent_recipient(recipient_agent.clone(), chain).map_or_else(String::new, |r| r.address);
        let proposal = self.propose_payment(mandate_id, chain, asset, amount, address);
        self.charge_extra_storage(mandate_id, AGENT_PAYMENT_BYTES);
        self.payment_details.insert(proposal.id, AgentPaymentDetails {
            originating_agent: m.agent,
            recipient_agent,
            purpose: purpose.trim().to_string(),
        });
        self.proposals.get(&proposal.id).cloned().unwrap_or(proposal)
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
        require_not_paused();
        let mut m = self.mandate(mandate_id);
        require!(env::predecessor_account_id() == m.agent, "only the mandate's agent can propose");
        require!(recipient.len() <= MAX_RECIPIENT_LEN && asset.len() <= MAX_ASSET_LEN, "recipient or asset too long");
        let now = env::block_timestamp();
        self.roll_day(&mut m, now);
        self.apply_due_limits(&mut m, now);
        let asset = asset.to_uppercase();
        let recipient = if is_evm(chain) {
            if let Some(addr) = evm::parse_address(&recipient) {
                format!("0x{}", evm::hex(&addr))
            } else {
                recipient
            }
        } else {
            recipient
        };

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
        } else if chain == Chain::Robinhood && evm_chain(chain).is_none() {
            Some("Robinhood Chain payments are not switched on yet".into())
        } else if evm_chain(chain).map_or(false, |c| asset != c.asset) {
            Some(format!("{:?} payments support {} only", chain, evm_chain(chain).map_or("", |c| c.asset)))
        } else if chain == Chain::Near && asset != "NEAR" {
            Some("Native NEAR payments use the NEAR asset".into())
        } else if chain == Chain::Near && recipient.parse::<AccountId>().is_err() {
            Some("Recipient is not a valid NEAR account".into())
        } else if !m.allowlist.iter().any(|r| r.chain == chain && same_recipient(chain, &r.address, &recipient)) {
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
        self.index_proposal(mandate_id, id);
        let extra = if status != ProposalStatus::Rejected && is_evm(chain) { SIGNING_RECORD_BYTES } else { 0 };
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
        Promise::new(m.agent)
            .transfer(NearToken::from_yoctonear(amt))
            .then(Self::ext(env::current_account_id()).with_static_gas(CALLBACK_GAS).on_withdraw_done(WD_BOND, mandate_id, U128(amt)))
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
        // Charge the flag's storage to the reserve, but never refuse the flag for an empty
        // reserve: watcher protection must not depend on state the agent can drain (L6).
        self.charge_bytes_up_to(m.id, FLAG_BYTES);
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
        self.require_direct_owner(&m, "only the owner can veto");
        self.veto_inner(proposal_id, p, m);
    }

    /// Relayed EVM-owner veto.
    pub fn evm_veto(&mut self, proposal_id: u64, evm_owner: String, nonce: u64, deadline_ms: u64, signature: String) {
        let norm = self.verify_evm_action(&evm_owner, nonce, deadline_ms, &format!("veto:{}", proposal_id), &signature);
        let p = self.proposal(proposal_id);
        self.require_evm_owner(p.mandate_id, &norm);
        let m = self.mandate(p.mandate_id);
        self.veto_inner(proposal_id, p, m);
    }

    /// Owner answers a flag. `confirm = true`: cancel it and slash the agent bond (40% watcher,
    /// 30% owner, 30% burned). `confirm = false`: dismiss it; the watcher's bond goes to the agent.
    pub fn resolve_flag(&mut self, proposal_id: u64, confirm: bool) {
        let p = self.proposal(proposal_id);
        let m = self.mandate(p.mandate_id);
        self.require_direct_owner(&m, "only the owner can resolve a flag");
        self.resolve_flag_inner(proposal_id, confirm, false);
    }

    /// Relayed EVM-owner version of `resolve_flag`. The owner has no NEAR account to pay, so on a
    /// confirmed flag the owner's 30% share is burned with the rest instead of going to the relayer.
    pub fn evm_resolve_flag(&mut self, proposal_id: u64, confirm: bool, evm_owner: String, nonce: u64, deadline_ms: u64, signature: String) {
        let action = format!("resolve_flag:{}:{}", proposal_id, confirm);
        let norm = self.verify_evm_action(&evm_owner, nonce, deadline_ms, &action, &signature);
        let p = self.proposal(proposal_id);
        self.require_evm_owner(p.mandate_id, &norm);
        self.resolve_flag_inner(proposal_id, confirm, true);
    }

    fn resolve_flag_inner(&mut self, proposal_id: u64, confirm: bool, evm_owned: bool) {
        let mut p = self.proposal(proposal_id);
        let mut m = self.mandate(p.mandate_id);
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
            self.pay_or_claim(watcher, to_watcher + wbond);
            if evm_owned {
                self.burned += to_owner;
            } else {
                self.pay_or_claim(m.owner.clone(), to_owner);
            }
            // The burn share stays in the contract for good: no account can ever spend it.
            self.burned += burn;
            p.status = ProposalStatus::Cancelled;
            event("flag_confirmed", format!("{{\"id\":{},\"slashed\":\"{}\"}}", proposal_id, slash));
        } else {
            self.pay_or_claim(m.agent.clone(), wbond);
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
        require_not_paused();
        let mut p = self.proposal(proposal_id);
        let mut m = self.mandate(p.mandate_id);
        require!(m.state == MandateState::Active, "mandate is revoked");
        // L7: a proposal created before expiry whose challenge window ends after it may still
        // clear, within a bounded grace. Nothing proposed after expiry can execute.
        let deadline = m.expires_at.0.max(p.executable_at.0.min(m.expires_at.0 + EXECUTION_GRACE_NS));
        require!(
            p.created_at.0 < m.expires_at.0 && env::block_timestamp() <= deadline + 3600 * SEC_NS,
            "mandate has expired"
        );
        match p.status {
            ProposalStatus::Ready => {}
            ProposalStatus::Waiting => {
                // The owner may approve a held payment right away. Everyone else waits out the window,
                // which is what gives watchers time to flag it.
                require!(
                    env::block_timestamp() >= p.executable_at.0 || self.is_direct_owner(&m),
                    "still in the challenge window"
                )
            }
            _ => env::panic_str("proposal cannot be executed"),
        }
        // A cap lowered after the proposal was accepted binds at execution. A due queued change
        // must be applied before checking, and an owner may explicitly approve the exception.
        let now = env::block_timestamp();
        self.roll_day(&mut m, now);
        self.apply_due_limits(&mut m, now);
        self.mandates.insert(m.id, m.clone());
        require!(p.amount.0 <= m.per_tx_cap.0 || self.is_direct_owner(&m), "payment is over the rule's current per-payment cap");
        require!(m.spent_today.0 <= m.daily_cap.0 || self.is_direct_owner(&m), "payments exceed the rule's current daily cap");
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
            Promise::new(to)
                .transfer(NearToken::from_yoctonear(p.amount.0))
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
    /// Attach 300 TGas and the Chain Signatures fee as deposit: the whole attached deposit is
    /// forwarded to the signer call, so the MPC fee is paid by the executor, never from the
    /// contract balance that holds bonds, reserves and mandate funds. On testnet 1 yoctoNEAR
    /// suffices; on mainnet attach the signer's per-signature fee (the executor sets it via
    /// MPC_FEE_YOCTO). At least 1 yoctoNEAR is required, which the signer call itself needs.
    #[payable]
    pub fn request_signature(
        &mut self,
        proposal_id: u64,
        nonce: u64,
        max_fee_per_gas: U128,
        max_priority_fee_per_gas: U128,
        gas_limit: u64,
    ) -> Promise {
        require!(env::predecessor_account_id() == self.executor, "only the executor can request signatures");
        let mpc_fee = env::attached_deposit();
        require!(mpc_fee.as_yoctonear() >= 1, "attach the MPC signing fee (at least 1 yoctoNEAR)");
        let p = self.proposal(proposal_id);
        let m = self.mandate(p.mandate_id);
        require!(p.status == ProposalStatus::Signing, "proposal is not being signed");
        // An owner withdrawal may be signed after the mandate has ended, and while paused; an
        // agent payment may not.
        if !self.sweeps.contains(&proposal_id) {
            require_not_paused();
            require!(m.state == MandateState::Active, "mandate is revoked");
            // L7: already cleared to Signing before/within the expiry grace; let it sign.
            require!(
                p.created_at.0 < m.expires_at.0
                    && env::block_timestamp() <= m.expires_at.0 + EXECUTION_GRACE_NS + 3600 * SEC_NS,
                "mandate has expired"
            );
        }
        let cfg = evm_chain(p.chain).unwrap_or_else(|| env::panic_str("signing is not built for this chain"));
        require!(p.asset == cfg.asset, "asset does not match the configured chain token");
        require!(!self.signing.contains_key(&proposal_id), "a signature was already requested for this proposal");
        require!(gas_limit > 0 && gas_limit <= MAX_GAS_LIMIT, "gas limit out of range");
        require!(max_fee_per_gas.0 > 0 && max_fee_per_gas.0 <= MAX_FEE_PER_GAS, "max fee out of range");
        require!(max_priority_fee_per_gas.0 <= max_fee_per_gas.0, "priority fee above max fee");

        let token = evm::parse_address(cfg.token).unwrap_or_else(|| env::panic_str("bad token"));
        let recipient = evm::parse_address(&p.recipient)
            .unwrap_or_else(|| env::panic_str("recipient is not a valid EVM address"));
        let unsigned = evm::unsigned_eip1559_transfer(&evm::Eip1559Transfer {
            chain_id: cfg.chain_id,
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
            .function_call("sign".to_string(), args, mpc_fee, SIGN_GAS)
            .then(Self::ext(env::current_account_id()).with_static_gas(CALLBACK_GAS).on_signed(proposal_id))
    }

    /// After a withdrawal transfer: if it failed (for example the recipient account was deleted),
    /// put the amount back in the ledger it was taken from, so the money is not stranded in the
    /// contract with nothing recording who it belongs to.
    #[private]
    pub fn on_withdraw_done(&mut self, kind: u8, mandate_id: u64, amount: U128, #[callback_result] result: Result<(), PromiseError>) {
        if result.is_ok() {
            return;
        }
        match kind {
            WD_BALANCE => {
                let b = self.near_balances.get(&mandate_id).copied().unwrap_or(0);
                self.near_balances.insert(mandate_id, b + amount.0);
            }
            WD_RESERVE => {
                let r = self.reserve.get(&mandate_id).copied().unwrap_or(0);
                self.reserve.insert(mandate_id, r + amount.0);
            }
            WD_BOND => {
                let mut m = self.mandate(mandate_id);
                m.bond_posted = U128(m.bond_posted.0 + amount.0);
                self.mandates.insert(mandate_id, m);
            }
            _ => return,
        }
        event("withdraw_failed", format!("{{\"mandate\":{},\"kind\":{},\"amount\":\"{}\"}}", mandate_id, kind, amount.0));
    }

    // ───────────── protocol fees and claim links ─────────────

    /// Contract account only. Sets the fee schedule. Each fee is capped at 1 NEAR. A rule's fee
    /// is taken when it is created, so a change here never touches existing rules.
    #[private]
    pub fn set_fees(&mut self, treasury: Option<AccountId>, mandate_fee: U128, claim_fee: U128, linkdrop_account: AccountId) {
        require!(mandate_fee.0 <= MAX_FEE && claim_fee.0 <= MAX_FEE, "fee is above the 1 NEAR cap");
        require!(
            treasury.is_some() || (mandate_fee.0 == 0 && claim_fee.0 == 0),
            "set a treasury before setting a fee"
        );
        self.fees = FeeConfig { treasury, mandate_fee, claim_fee, linkdrop_account };
        event("fees_set", format!("{{\"mandate_fee\":\"{}\",\"claim_fee\":\"{}\"}}", mandate_fee.0, claim_fee.0));
    }

    /// Treasury only. Pays out the fees collected so far. If the transfer fails the amount goes
    /// back to the accrued balance, so it is never stranded.
    pub fn withdraw_fees(&mut self) -> Promise {
        let treasury = self.fees.treasury.clone().unwrap_or_else(|| env::panic_str("no treasury is set"));
        require!(env::predecessor_account_id() == treasury, "only the treasury can withdraw fees");
        let amount = self.fees_accrued;
        require!(amount > 0, "no fees to withdraw");
        self.fees_accrued = 0;
        Promise::new(treasury)
            .transfer(NearToken::from_yoctonear(amount))
            .then(Self::ext(env::current_account_id()).with_static_gas(CALLBACK_GAS).on_fees_paid(U128(amount)))
    }

    #[private]
    pub fn on_fees_paid(&mut self, amount: U128, #[callback_result] result: Result<(), PromiseError>) {
        if result.is_err() {
            self.fees_accrued += amount.0;
            event("fee_withdraw_failed", format!("{{\"amount\":\"{}\"}}", amount.0));
        }
    }

    /// Create a claim link held by this contract. The attached NEAR minus the claim fee and the
    /// fixed `CLAIM_OVERHEAD` is what the claimer receives. The link's key is added to this
    /// account as a function-call key that can only call `claim` / `create_account_and_claim`.
    /// If adding the key fails, everything attached goes back to the sender. `max_claim_fee`
    /// caps the fee the sender agreed to when they read the schedule, so a fee change between
    /// that read and this call refuses instead of silently shrinking the payout (audit L6).
    #[payable]
    pub fn create_linkdrop(&mut self, public_key: PublicKey, max_claim_fee: Option<U128>) -> Promise {
        require_not_paused();
        let sender = env::predecessor_account_id();
        let attached = env::attached_deposit().as_yoctonear();
        let fee = self.fees.claim_fee.0;
        if let Some(max) = max_claim_fee {
            require!(fee <= max.0, "the claim fee changed; check the amount and try again");
        }
        require!(attached >= fee + CLAIM_OVERHEAD + MIN_CLAIM_PAYOUT, "attach the claim fee, the link overhead and at least 0.01 NEAR");
        let key = String::from(&public_key);
        require!(self.claims.get(&key).is_none(), "this link key is already in use");
        let amount = attached - fee - CLAIM_OVERHEAD;
        let held = self.claims_by_sender.get(&sender).map(|v| v.len()).unwrap_or(0);
        require!(held < MAX_LINKS_PER_SENDER, "too many open links; cancel or claim some first");
        self.index_claim(&sender, &key);
        self.claims.insert(
            key,
            ClaimLink { sender: sender.clone(), amount: U128(amount), state: ClaimState::Pending, expires_at: U64(env::block_timestamp() + CLAIM_TTL_NS) },
        );
        Promise::new(env::current_account_id())
            .add_access_key_allowance(
                public_key.clone(),
                Allowance::limited(NearToken::from_yoctonear(CLAIM_KEY_ALLOWANCE)).unwrap(),
                env::current_account_id(),
                CLAIM_METHODS,
            )
            .then(Self::ext(env::current_account_id()).with_static_gas(CALLBACK_GAS).on_link_created(sender, U128(attached), U128(fee), public_key))
    }

    #[private]
    pub fn on_link_created(&mut self, sender: AccountId, attached: U128, fee: U128, public_key: PublicKey, #[callback_result] result: Result<(), PromiseError>) {
        let key = String::from(&public_key);
        // Compare-and-swap: only the record this creation stored may move (audit M2). A Pending
        // record cannot be claimed or cancelled, so a mismatch means this callback is stale.
        let amount = attached.0 - fee.0 - CLAIM_OVERHEAD;
        let ours = self
            .claims
            .get(&key)
            .map(|c| c.state == ClaimState::Pending && c.sender == sender && c.amount.0 == amount)
            .unwrap_or(false);
        if result.is_ok() {
            if ours {
                let rec = self.claims.get(&key).cloned().unwrap();
                self.claims.insert(key, ClaimLink { state: ClaimState::Open, ..rec });
                self.fees_accrued += fee.0;
                event("claim_link_created", format!("{{\"sender\":\"{}\",\"fee\":\"{}\"}}", sender, fee.0));
            } else if self.claims.get(&key).is_none() {
                // Key added but no record owns it: delete it rather than leave a dangling key.
                Promise::new(env::current_account_id()).delete_key(public_key).detach();
                event("claim_link_orphan_key_deleted", "{}".to_string());
            }
        } else if ours {
            self.drop_claim(&key);
            event("claim_link_failed", format!("{{\"sender\":\"{}\",\"refunded\":\"{}\"}}", sender, attached.0));
            self.pay_or_claim(sender, attached.0);
        }
    }

    /// Contract account only. Gives every open link from `sender` a fresh key with the current
    /// `CLAIM_KEY_ALLOWANCE`, for links made while the allowance was too small to claim. The key
    /// is deleted and re-added in one batch, so it stays the same key and the link keeps working.
    /// Owner-only because refilling a key's allowance is exactly what audit H1 forbids anyone
    /// else from doing. Returns how many links were refreshed.
    #[private]
    pub fn refresh_link_keys(&mut self, sender: AccountId) -> u32 {
        require!(env::predecessor_account_id() == env::current_account_id(), "only the contract account can refresh link keys");
        let keys = self.claims_by_sender.get(&sender).cloned().unwrap_or_default();
        let mut n = 0u32;
        for key in keys {
            let open = self.claims.get(&key).map(|c| c.state == ClaimState::Open).unwrap_or(false);
            if !open {
                continue;
            }
            let pk: PublicKey = key.parse().unwrap_or_else(|_| env::panic_str("stored link key does not parse"));
            Promise::new(env::current_account_id())
                .delete_key(pk.clone())
                .add_access_key_allowance(
                    pk,
                    Allowance::limited(NearToken::from_yoctonear(CLAIM_KEY_ALLOWANCE)).unwrap(),
                    env::current_account_id(),
                    CLAIM_METHODS,
                )
                .detach();
            n += 1;
        }
        event("link_keys_refreshed", format!("{{\"sender\":\"{}\",\"count\":{}}}", sender, n));
        n
    }

    /// Claim links hold `amount` for the claimer while Pending or Open. 0 when the key has
    /// none (never funded, claimed, cancelled, or a claim/cancel is already in flight), the
    /// same answer NEAR's linkdrop gives.
    pub fn get_key_balance(&self, key: PublicKey) -> U128 {
        match self.claims.get(&String::from(&key)) {
            Some(c) if matches!(c.state, ClaimState::Pending | ClaimState::Open) => c.amount,
            _ => U128(0),
        }
    }

    /// Every link this account has funded and that is still open, newest last. Secrets are
    /// never on chain, so this shows amounts and deadlines, not the links themselves.
    pub fn list_claims_by(&self, sender: AccountId) -> Vec<ClaimEntry> {
        self.claims_by_sender
            .get(&sender)
            .map(|keys| {
                keys.iter()
                    .filter_map(|k| self.claims.get(k).map(|c| ClaimEntry { key: k.clone(), sender: c.sender.clone(), amount: c.amount, state: c.state, expires_at: c.expires_at }))
                    .collect()
            })
            .unwrap_or_default()
    }

    pub fn get_claim(&self, key: PublicKey) -> Option<ClaimLink> {
        self.claims.get(&String::from(&key)).cloned()
    }

    /// Called by the link key (a function-call key on this account). Sends the funds to an
    /// existing account. The key is deleted only after the payout succeeds: deleting and
    /// re-adding it around a failed payout would refill its gas allowance every attempt, an
    /// unbounded drain on the pooled balance (audit H1). Left in place, the allowance simply
    /// depletes as failed attempts burn it.
    pub fn claim(&mut self, account_id: AccountId) -> Promise {
        let (pk, rec) = self.begin_claim();
        Promise::new(account_id)
            .transfer(NearToken::from_yoctonear(rec.amount.0))
            .then(Self::ext(env::current_account_id()).with_static_gas(CALLBACK_GAS).on_claimed(pk, rec))
    }

    /// Called by the link key. Creates `new_account_id` funded with the link's amount and
    /// keyed to `new_public_key`. The registrar is pinned to the configured linkdrop account
    /// (`testnet` on testnet), never derived from the name: `x.evil` must not send the amount
    /// to an arbitrary account's `create_account` (audit L2).
    pub fn create_account_and_claim(&mut self, new_account_id: AccountId, new_public_key: PublicKey) -> Promise {
        let registrar = self.fees.linkdrop_account.clone();
        let suffix = format!(".{}", registrar);
        let label = new_account_id
            .as_str()
            .strip_suffix(&suffix)
            .unwrap_or_else(|| env::panic_str("the new account must sit directly under the registrar"));
        require!(!label.is_empty() && !label.contains('.'), "the new account must sit directly under the registrar");
        let (pk, rec) = self.begin_claim();
        let args = format!("{{\"new_account_id\":\"{}\",\"new_public_key\":\"{}\"}}", new_account_id, String::from(&new_public_key));
        Promise::new(registrar)
            .function_call("create_account".to_string(), args.into_bytes(), NearToken::from_yoctonear(rec.amount.0), LINKDROP_GAS)
            .then(Self::ext(env::current_account_id()).with_static_gas(CALLBACK_GAS).on_claimed(pk, rec))
    }

    /// The sender takes an unclaimed link back (the amount only; the fee stays, and the
    /// overhead is released to accrued fees once the link closes). Only an Open link can be
    /// cancelled: cancelling while creation is in flight could leave a dangling key and brick
    /// it for future links (audit L1), so a Pending link refuses and can be cancelled seconds
    /// later once Open. The refund runs in `on_cancelled` through `pay_or_claim`, so a failed
    /// transfer credits the claimable ledger instead of stranding the amount (audit M1).
    pub fn cancel_claim(&mut self, public_key: PublicKey) -> Promise {
        let key = String::from(&public_key);
        let rec = self.claims.get(&key).cloned().unwrap_or_else(|| env::panic_str("no open link for this key"));
        require!(
            env::predecessor_account_id() == rec.sender || env::block_timestamp() >= rec.expires_at.0,
            "only the sender can cancel this link until it expires"
        );
        match rec.state {
            ClaimState::Open => {}
            ClaimState::Pending => env::panic_str("this link is still being created; try again in a moment"),
            ClaimState::Claiming => env::panic_str("a claim is already in progress"),
            ClaimState::Cancelling => env::panic_str("this link is already being cancelled"),
        }
        self.claims.insert(
            key,
            ClaimLink { state: ClaimState::Cancelling, ..rec.clone() },
        );
        Promise::new(env::current_account_id())
            .delete_key(public_key.clone())
            .then(Self::ext(env::current_account_id()).with_static_gas(CALLBACK_GAS).on_cancelled(public_key, rec))
    }

    #[private]
    pub fn on_cancelled(&mut self, public_key: PublicKey, rec: ClaimLink, #[callback_result] _result: Result<(), PromiseError>) {
        // Refund whether or not the key deletion landed: the record is what authorises a
        // claim, and it is removed here. Compare-and-swap so a stale callback cannot refund
        // twice or touch a different link under the same key (audit M2).
        let key = String::from(&public_key);
        let ours = self
            .claims
            .get(&key)
            .map(|c| c.state == ClaimState::Cancelling && c.sender == rec.sender && c.amount == rec.amount)
            .unwrap_or(false);
        if !ours {
            return;
        }
        self.drop_claim(&key);
        self.fees_accrued += CLAIM_OVERHEAD;
        event("claim_link_cancelled", format!("{{\"sender\":\"{}\",\"amount\":\"{}\"}}", rec.sender, rec.amount.0));
        self.pay_or_claim(rec.sender, rec.amount.0);
    }

    #[private]
    /// Reads the payout result raw: `claim` resolves to nothing, while the registrar's
    /// `create_account` resolves to `true` (or `false` when it could not create the account and
    /// refunded). A typed `()` callback failed to parse `true`, which left paid links stuck in
    /// Claiming, so success here is any successful result other than `false`.
    #[private]
    pub fn on_claimed(&mut self, public_key: PublicKey, rec: ClaimLink) {
        #[allow(deprecated)]
        let paid = match env::promise_result(0) {
            near_sdk::PromiseResult::Successful(v) => v.as_slice() != b"false",
            _ => false,
        };
        self.finish_claim(public_key, rec, paid);
    }

    /// Contract account only. Settles a link stuck in Claiming because an older callback could
    /// not read the registrar's reply. `paid` says whether the money reached the claimer (check
    /// the new account's balance first): true closes the link and books the overhead, false
    /// reopens it.
    #[private]
    pub fn resolve_stuck_claim(&mut self, public_key: PublicKey, paid: bool) {
        require!(env::predecessor_account_id() == env::current_account_id(), "only the contract account can resolve a claim");
        let rec = self.claims.get(&String::from(&public_key)).cloned().unwrap_or_else(|| env::panic_str("no link for this key"));
        require!(rec.state == ClaimState::Claiming, "this link is not stuck in a claim");
        self.finish_claim(public_key, rec, paid);
    }

    pub(crate) fn finish_claim(&mut self, public_key: PublicKey, rec: ClaimLink, paid: bool) {
        let key = String::from(&public_key);
        let ours = self
            .claims
            .get(&key)
            .map(|c| c.state == ClaimState::Claiming && c.sender == rec.sender && c.amount == rec.amount)
            .unwrap_or(false);
        if !ours {
            // Stale callback: another transition already owns this key. Touch nothing (M2).
            event("claim_link_callback_ignored", "{}".to_string());
            return;
        }
        if paid {
            self.drop_claim(&key);
            // The overhead backed this link while it was open; now it is surplus (audit L5).
            self.fees_accrued += CLAIM_OVERHEAD;
            event("claim_link_claimed", format!("{{\"amount\":\"{}\"}}", rec.amount.0));
            // Delete the key now that the money has moved. If this fails the key keeps only
            // its remaining allowance and no record, so it can claim nothing.
            Promise::new(env::current_account_id()).delete_key(public_key).detach();
        } else {
            // The payout failed (for example the account does not exist). Reopen the link.
            // The key was never deleted, so its allowance is whatever failed attempts left.
            self.claims.insert(key, ClaimLink { state: ClaimState::Open, ..rec });
            event("claim_link_restored", "{}".to_string());
        }
    }

    #[private]
    pub fn on_near_paid(&mut self, proposal_id: u64, #[callback_result] result: Result<(), PromiseError>) {
        let mut p = self.proposal(proposal_id);
        if p.status != ProposalStatus::Signing || p.chain != Chain::Near {
            return;
        }
        self.release(p.mandate_id);
        if result.is_ok() {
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

    /// A signature exists but the executor never reported (offline, lost the key). After a week
    /// anyone can close the proposal so the agent's bond is not held forever. The budget is NOT
    /// refunded: the signature is still a valid transaction someone could broadcast.
    pub fn release_stale_signing(&mut self, proposal_id: u64) {
        let mut p = self.proposal(proposal_id);
        require!(p.status == ProposalStatus::Signing, "proposal is not in signing state");
        require!(p.chain != Chain::Near, "native NEAR payments settle on-chain");
        require!(
            self.signing.contains_key(&proposal_id),
            "no signature yet; use timeout_signing"
        );
        require!(
            env::block_timestamp() >= p.executable_at.0 + STALE_SIGNING_NS,
            "the executor still has time to report"
        );
        self.release(p.mandate_id);
        p.status = ProposalStatus::Expired;
        p.reason = Some("No execution report within 7 days; the budget stays spent".into());
        self.proposals.insert(proposal_id, p);
        event("stale_signing_released", format!("{{\"id\":{}}}", proposal_id));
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

    pub fn get_fee_config(&self) -> FeeConfig {
        self.fees.clone()
    }

    pub fn get_fees_accrued(&self) -> U128 {
        U128(self.fees_accrued)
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

    pub fn get_mandate(&self, mandate_id: u64) -> Option<Mandate> {
        self.mandates.get(&mandate_id).cloned()
    }

    pub fn get_evm_owner(&self, mandate_id: u64) -> Option<String> {
        self.evm_owners.get(&mandate_id).cloned()
    }

    pub fn get_evm_nonce(&self, evm_owner: String) -> u64 {
        let Some(addr) = evm::parse_address(&evm_owner) else {
            return 0;
        };
        self.evm_nonces.get(&format!("0x{}", evm::hex(&addr))).copied().unwrap_or(0)
    }

    /// Rules owned by a relayed EVM address (`0x...`), oldest first. Reads the per-owner index.
    pub fn list_mandates_for_evm(&self, evm_owner: String, from: u64, limit: u64) -> Vec<Mandate> {
        let Some(addr) = evm::parse_address(&evm_owner) else {
            return vec![];
        };
        let norm = format!("0x{}", evm::hex(&addr));
        let Some(ids) = self.evm_by_owner.get(&norm) else {
            return vec![];
        };
        ids.iter()
            .skip(from as usize)
            .take(limit.min(100) as usize)
            .filter_map(|id| self.mandates.get(id).cloned())
            .collect()
    }

    /// Mandates where the account is the owner or the agent. Reads the per-account index (L6).
    pub fn list_mandates_for(&self, account_id: AccountId, from: u64, limit: u64) -> Vec<Mandate> {
        let Some(ids) = self.mandates_by_account.get(&account_id) else {
            return vec![];
        };
        ids.iter()
            .skip(from as usize)
            .take(limit.min(100) as usize)
            .filter_map(|id| self.mandates.get(id).cloned())
            .collect()
    }

    pub fn get_proposal(&self, proposal_id: u64) -> Option<Proposal> {
        self.proposals.get(&proposal_id).cloned()
    }

    /// Newest first. `mandate_id = None` lists across all mandates (for watchers).
    /// Bounded (L6): per-mandate reads the index; global walks ids downward from the newest,
    /// touching only `from + limit` records instead of collecting and sorting every proposal.
    pub fn list_proposals(&self, mandate_id: Option<u64>, from: u64, limit: u64) -> Vec<Proposal> {
        let limit = limit.min(100) as usize;
        match mandate_id {
            Some(mid) => {
                let Some(ids) = self.proposals_by_mandate.get(&mid) else {
                    return vec![];
                };
                ids.iter()
                    .rev()
                    .skip(from as usize)
                    .take(limit)
                    .filter_map(|id| self.proposals.get(id).cloned())
                    .collect()
            }
            None => {
                let mut out = Vec::with_capacity(limit);
                let mut skipped = 0u64;
                let mut id = self.next_proposal;
                while id > 1 && out.len() < limit {
                    id -= 1;
                    if let Some(p) = self.proposals.get(&id) {
                        if skipped < from {
                            skipped += 1;
                        } else {
                            out.push(p.clone());
                        }
                    }
                }
                out
            }
        }
    }

    pub fn count_mandates(&self) -> u64 {
        self.next_mandate - 1
    }

    pub fn count_proposals(&self) -> u64 {
        self.next_proposal - 1
    }

    // ───────────── internals ─────────────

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

    fn veto_inner(&mut self, proposal_id: u64, mut p: Proposal, mut m: Mandate) {
        require!(
            matches!(p.status, ProposalStatus::Waiting | ProposalStatus::Ready | ProposalStatus::Flagged),
            "too late to veto"
        );
        let had_flag = p.status == ProposalStatus::Flagged;
        self.refund_budget(&mut m, &p);
        p.status = ProposalStatus::Vetoed;
        self.mandates.insert(p.mandate_id, m);
        // A vetoed flagged proposal: the flag was right, so refund the watcher's bond.
        if had_flag {
            self.refund_flagger(&mut p);
            self.release(p.mandate_id);
        }
        self.proposals.insert(proposal_id, p);
        event("vetoed", format!("{{\"id\":{}}}", proposal_id));
    }

    fn owner_withdraw_inner(&mut self, mandate_id: u64, chain: Chain, amount: U128, recipient: String) -> Proposal {
        let cfg = evm_chain(chain).unwrap_or_else(|| env::panic_str("this chain is not switched on"));
        require!(amount.0 > 0, "amount must be above zero");
        require!(evm::parse_address(&recipient).is_some(), "recipient is not a valid EVM address");
        let recipient = if let Some(addr) = evm::parse_address(&recipient) {
            format!("0x{}", evm::hex(&addr))
        } else {
            recipient
        };
        let now = env::block_timestamp();
        let id = self.next_proposal;
        self.next_proposal += 1;
        let p = Proposal {
            id,
            mandate_id,
            chain,
            asset: cfg.asset.into(),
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
        self.index_proposal(mandate_id, id);
        self.sweeps.insert(id);
        self.hold(mandate_id);
        // The owner's exit must never depend on state the agent can use up, so a withdrawal takes
        // whatever the reserve can still cover and the contract absorbs the rest (audit M2).
        self.charge_storage_up_to(mandate_id, SIGNING_RECORD_BYTES);
        event(
            "ready_to_sign",
            format!(
                "{{\"id\":{},\"mandate\":{},\"chain\":\"{:?}\",\"asset\":\"{}\",\"amount\":\"{}\",\"recipient\":\"{}\"}}",
                id, mandate_id, chain, cfg.asset, amount.0, p.recipient
            ),
        );
        p
    }

    /// True when the caller is the rule's owner AND the rule is not owned by an EVM address.
    /// For an EVM-owned rule the stored owner is the relayer, so the relayer key alone must never
    /// be enough to act as the owner.
    fn is_direct_owner(&self, m: &Mandate) -> bool {
        env::predecessor_account_id() == m.owner && !self.evm_owners.contains_key(&m.id)
    }

    fn require_direct_owner(&self, m: &Mandate, msg: &str) {
        require!(self.is_direct_owner(m), msg);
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
        // Length-prefixed (byte length) fields and counted lists, so the encoding is
        // injective: no field value can impersonate a delimiter or split into extra
        // list entries (audit M1). Must stay byte-identical to lib/evmAuth.ts.
        fn enc(v: &str) -> String {
            format!("{}:{}", v.len(), v)
        }
        fn enc_list(items: &[String]) -> String {
            let inner: Vec<String> = items.iter().map(|i| enc(i)).collect();
            format!("{}[{}]", items.len(), inner.join(","))
        }
        let chains_s: Vec<String> = chains.iter().map(|c| format!("{:?}", c)).collect();
        let assets_s: Vec<String> = assets.iter().map(|a| a.to_uppercase()).collect();
        let allow_s: Vec<String> = allowlist
            .iter()
            .map(|r| {
                let addr = match r.chain {
                    Chain::Base | Chain::Robinhood => evm::parse_address(&r.address)
                        .map(|a| format!("0x{}", evm::hex(&a)))
                        .unwrap_or_else(|| r.address.trim().to_lowercase()),
                    _ => r.address.trim().to_string(),
                };
                format!("{:?}:{}", r.chain, addr)
            })
            .collect();
        format!(
            "create_mandate_v2|{}|{}|{}|{}|{}|{}|{}|{}|{}|{}",
            enc(agent.as_str()),
            enc_list(&chains_s),
            enc_list(&assets_s),
            enc_list(&allow_s),
            enc(&per_tx_cap.0.to_string()),
            enc(&daily_cap.0.to_string()),
            enc(&cooling_threshold.0.to_string()),
            enc(&challenge_window_s.to_string()),
            enc(&bond.0.to_string()),
            enc(&expiry_days.to_string())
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
        // Reject malleable (high-s) signatures: s must be <= secp256k1 n/2, as
        // contract/AUDIT.md and lib/relayGuard.ts already claim (audit L2).
        const SECP256K1_N_HALF: [u8; 32] = [
            0x7f, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
            0x5d, 0x57, 0x6e, 0x73, 0x57, 0xa4, 0x50, 0x1d, 0xdf, 0xe9, 0x2f, 0x46, 0x68, 0x1b, 0x20, 0xa0,
        ];
        require!(sig[32..64] <= SECP256K1_N_HALF[..], "malleable EVM signature (high s)");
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

    /// Charge storage for a map record that does not otherwise create a proposal.
    fn charge_extra_storage(&mut self, mandate_id: u64, bytes: u64) {
        let Some(r) = self.reserve.get(&mandate_id).copied() else { return };
        let cost = bytes as u128 * env::storage_byte_cost().as_yoctonear();
        require!(r >= cost, "the mandate's storage reserve is used up; the owner must top it up");
        self.reserve.insert(mandate_id, r - cost);
    }

    /// Like `charge_storage`, but never refuses: it takes what the reserve can cover and leaves
    /// the rest to the contract. Used only for owner withdrawals, which must always go through.
    fn charge_storage_up_to(&mut self, mandate_id: u64, extra_bytes: u64) {
        let Some(r) = self.reserve.get(&mandate_id).copied() else { return };
        let cost = (PROPOSAL_BYTES + extra_bytes) as u128 * env::storage_byte_cost().as_yoctonear();
        self.reserve.insert(mandate_id, r.saturating_sub(cost));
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

    fn refund_flagger(&mut self, p: &mut Proposal) {
        if let Some(w) = p.flagger.clone() {
            let amt = p.flag_bond.0;
            p.flag_bond = U128(0);
            self.pay_or_claim(w, amt);
        } else {
            p.flag_bond = U128(0);
        }
    }

    /// The claim methods are only for a link key calling this contract directly. Moves an Open
    /// link to Claiming before any promise is made, so a second claim (or a cancel, or a new
    /// link under the same key) cannot touch it until the payout callback resolves it. The
    /// record stays in place throughout, which is what blocks key reuse (audit M2).
    fn index_claim(&mut self, sender: &AccountId, key: &str) {
        let mut keys = self.claims_by_sender.get(sender).cloned().unwrap_or_default();
        keys.push(key.to_string());
        self.claims_by_sender.insert(sender.clone(), keys);
    }

    /// Remove a link record and its entry in the sender index together.
    fn drop_claim(&mut self, key: &str) {
        if let Some(rec) = self.claims.remove(key) {
            if let Some(keys) = self.claims_by_sender.get(&rec.sender).cloned() {
                let kept: Vec<String> = keys.into_iter().filter(|k| k != key).collect();
                if kept.is_empty() {
                    self.claims_by_sender.remove(&rec.sender);
                } else {
                    self.claims_by_sender.insert(rec.sender, kept);
                }
            }
        }
    }

    fn begin_claim(&mut self) -> (PublicKey, ClaimLink) {
        require_not_paused();
        require!(env::predecessor_account_id() == env::current_account_id(), "only a link key can claim");
        let pk = env::signer_account_pk();
        let key = String::from(&pk);
        let rec = self.claims.get(&key).cloned().unwrap_or_else(|| env::panic_str("no open link for this key"));
        match rec.state {
            ClaimState::Open => {}
            ClaimState::Pending => env::panic_str("this link is still being created; try again in a moment"),
            ClaimState::Claiming => env::panic_str("a claim is already in progress"),
            ClaimState::Cancelling => env::panic_str("this link is being cancelled"),
        }
        require!(env::block_timestamp() < rec.expires_at.0, "this link has expired; the sender can take the money back");
        self.claims.insert(key, ClaimLink { state: ClaimState::Claiming, ..rec.clone() });
        (pk, rec)
    }

    /// Pay `amount` to `to`; if the transfer fails (deleted account), credit the claimable
    /// ledger instead of stranding the NEAR with no record of who it belongs to (audit L3).

    fn pay_or_claim(&mut self, to: AccountId, amount: u128) {
        if amount == 0 {
            return;
        }
        Promise::new(to.clone())
            .transfer(NearToken::from_yoctonear(amount))
            .then(Self::ext(env::current_account_id()).with_static_gas(CALLBACK_GAS).on_payout_done(to, U128(amount)))
            .detach();
    }

    #[private]
    pub fn on_payout_done(&mut self, to: AccountId, amount: U128, #[callback_result] result: Result<(), PromiseError>) {
        if result.is_err() && amount.0 > 0 {
            let bal = self.claimable.get(&to).copied().unwrap_or(0);
            self.claimable.insert(to.clone(), bal + amount.0);
            event("payout_claimable", format!("{{\"account\":\"{}\",\"amount\":\"{}\"}}", to, amount.0));
        }
    }

    /// NEAR owed to `account_id` from a payout whose transfer failed.
    pub fn get_claimable(&self, account_id: AccountId) -> U128 {
        U128(self.claimable.get(&account_id).copied().unwrap_or(0))
    }

    /// Claim NEAR owed from a failed payout. Zeroed first; a failed claim re-credits via
    /// `on_payout_done`, so the amount is never lost.
    pub fn claim_payout(&mut self) -> Promise {
        require_not_paused();
        let who = env::predecessor_account_id();
        let amount = self.claimable.get(&who).copied().unwrap_or(0);
        require!(amount > 0, "nothing to claim");
        self.claimable.insert(who.clone(), 0);
        Promise::new(who.clone())
            .transfer(NearToken::from_yoctonear(amount))
            .then(Self::ext(env::current_account_id()).with_static_gas(CALLBACK_GAS).on_payout_done(who, U128(amount)))
    }

    fn index_mandate(&mut self, owner: &AccountId, agent: &AccountId, id: u64) {
        for acct in [owner, agent] {
            let mut ids = self.mandates_by_account.get(acct).cloned().unwrap_or_default();
            if !ids.contains(&id) {
                ids.push(id);
                self.mandates_by_account.insert(acct.clone(), ids);
            }
        }
    }

    fn index_proposal(&mut self, mandate_id: u64, id: u64) {
        let mut ids = self.proposals_by_mandate.get(&mandate_id).cloned().unwrap_or_default();
        ids.push(id);
        self.proposals_by_mandate.insert(mandate_id, ids);
    }

    /// Like `charge_storage` for an exact byte count, but saturating: takes what the reserve
    /// can cover and never refuses. For charges that must not block the caller (flag storage).
    fn charge_bytes_up_to(&mut self, mandate_id: u64, bytes: u64) {
        let Some(r) = self.reserve.get(&mandate_id).copied() else { return };
        let cost = bytes as u128 * env::storage_byte_cost().as_yoctonear();
        self.reserve.insert(mandate_id, r.saturating_sub(cost));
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
    mod agent_payments;
    mod chains;
    mod claims;
    mod evm_owner;
    mod fees;
    mod lows;
    mod m5;
    mod pause;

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
    fn base_recipient_matching_is_case_insensitive() {
        // A mandate made with a mixed-case address is saved in lowercase, so any case matches.
        ctx("owner.testnet", 0, T0);
        let mut c = Bridle::new(acct("exec.testnet"));
        ctx("owner.testnet", NEAR / 5, T0);
        let m = c.create_mandate(
            acct("agent.testnet"),
            vec![Chain::Base],
            vec!["usdc".into()],
            vec![Recipient { chain: Chain::Base, address: "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01".into() }],
            U128(25_000_000),
            U128(50_000_000),
            U128(20_000_000),
            600,
            U128(NEAR),
            7,
        );
        ctx("agent.testnet", NEAR, T0);
        c.post_bond(m.id);
        let lower = propose(&mut c, m.id, 10_000_000, "0xabcdef0123456789abcdef0123456789abcdef01", T0);
        assert_eq!(lower.status, ProposalStatus::Ready);
        let upper = propose(&mut c, m.id, 10_000_000, "0xABCDEF0123456789ABCDEF0123456789ABCDEF01", T0);
        assert_eq!(upper.status, ProposalStatus::Ready);
    }

    #[test]
    fn legacy_mixed_case_allowlist_still_matches() {
        // Rules made before normalisation hold the address exactly as typed. Simulate one by
        // writing the mixed-case address straight into storage.
        let (mut c, id) = setup();
        let mut m = c.mandates.get(&id).unwrap().clone();
        m.allowlist[0].address = "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01".into();
        c.mandates.insert(id, m);
        let p = propose(&mut c, id, 10_000_000, "0xabcdef0123456789abcdef0123456789abcdef01", T0);
        assert_eq!(p.status, ProposalStatus::Ready);
        let other = propose(&mut c, id, 10_000_000, "0xabcdef0123456789abcdef0123456789abcdef02", T0);
        assert_eq!(other.reason.as_deref(), Some("Recipient is not on the allowlist"));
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
        ctx("exec.testnet", 1, T0); // 1 yoctoNEAR: the testnet MPC fee, forwarded to the signer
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
        ctx("exec.testnet", 1, T0);
        let _ = c.request_signature(p.id, 0, U128(MAX_FEE_PER_GAS + 1), U128(1), 100_000);
    }

    #[test]
    #[should_panic(expected = "gas limit out of range")]
    fn executor_cannot_set_absurd_gas_limits() {
        let (mut c, p) = signing_proposal();
        ctx("exec.testnet", 1, T0);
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
