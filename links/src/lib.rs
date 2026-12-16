//! Bridle links: claim links as their own contract (links.bridle.testnet).
//!
//! A sender attaches NEAR and a fresh public key. The contract holds the money and adds the key
//! to its own account as a function-call key that can only call `claim` or
//! `create_account_and_claim`, with a small gas allowance. Whoever holds the secret (the link)
//! claims to an existing account or opens a new one. The sender can cancel an unclaimed link,
//! and after it expires anyone can cancel it, which refunds the sender (never the caller).
//!
//! Unlike the claim links that lived in the rules contract, a record is never deleted: claimed
//! and cancelled links stay as history, and the history of the old contract is imported once
//! with `import_links` before `close_import` locks that door for good.
//!
//! Carried over from the rules contract's audit: compare-and-swap callbacks (M2), the key is
//! only deleted after a successful payout so its allowance cannot be refilled (H1), failed
//! refunds go to a claimable ledger (M1, L3), the registrar is pinned (L2), a Pending link
//! cannot be cancelled (L1), and the sender caps the fee they agreed to (L6).

use near_sdk::json_types::{U128, U64};
use near_sdk::store::{LookupMap, Vector};
use near_sdk::{
    env, near, require, AccountId, Allowance, BorshStorageKey, Gas, NearToken, PanicOnDefault, Promise,
    PromiseError, PublicKey,
};

pub const NEAR: u128 = 1_000_000_000_000_000_000_000_000;
/// How long a link stays claimable.
pub const LINK_TTL_NS: u64 = 2 * 86_400_000_000_000;
/// Open links one sender may hold at once.
pub const MAX_OPEN_PER_SENDER: u32 = 200;
/// Kept by the contract out of every link: pays the storage of its permanent record and the
/// gas its key burns when it claims. Never paid out, so no other link's money pays for a link.
pub const LINK_OVERHEAD: u128 = NEAR / 100; // 0.01 NEAR
/// Gas budget of a link key. NEAR checks it against prepaid gas at about 10x the real price, so
/// it must be far above what a claim burns. Real gas is burned at the real price.
pub const LINK_KEY_ALLOWANCE: u128 = NEAR / 10; // 0.1 NEAR
pub const MIN_PAYOUT: u128 = NEAR / 100; // 0.01 NEAR
pub const MAX_FEE: u128 = NEAR; // 1 NEAR
const LINK_METHODS: &str = "claim,create_account_and_claim";
const CALLBACK_GAS: Gas = Gas::from_tgas(15);
const REGISTRAR_GAS: Gas = Gas::from_tgas(30);
/// Records one `import_links` call may carry, so a batch always fits in one transaction.
pub const MAX_IMPORT_BATCH: usize = 50;
/// Most records one list call returns.
pub const MAX_PAGE: u32 = 100;

#[derive(BorshStorageKey)]
#[near]
enum Key {
    Links,
    All,
    BySender,
    OpenBySender,
    Claimable,
}

/// Where a link is in its life. `Open` is the only state that can be claimed or cancelled.
/// `Claimed` and `Cancelled` are final and kept as history.
#[near(serializers = [json, borsh])]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LinkState {
    /// Key being added; cannot be claimed or cancelled yet.
    Pending,
    Open,
    /// A payout is in flight.
    Claiming,
    /// A refund is in flight.
    Cancelling,
    Claimed,
    Cancelled,
    /// The key could not be added; everything attached went back to the sender.
    Failed,
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Debug, PartialEq)]
pub struct Link {
    pub sender: AccountId,
    /// What the claimer receives (or the sender gets back on cancel).
    pub amount: U128,
    pub fee: U128,
    pub state: LinkState,
    pub created_at: U64,
    pub expires_at: U64,
    /// When the link was claimed or cancelled.
    pub closed_at: Option<U64>,
    /// The account that received the money.
    pub claimed_by: Option<AccountId>,
    /// Set on imported history: the contract the link actually lives on. Such a record is
    /// read-only here; claims and cancels for it go to that contract.
    pub source: Option<AccountId>,
}

/// A link as listed: its public key plus the record. The secret is never on chain.
#[near(serializers = [json])]
#[derive(Clone, Debug, PartialEq)]
pub struct LinkView {
    pub key: String,
    #[serde(flatten)]
    pub link: Link,
}

/// One record of the old contract's history, as `import_links` takes it.
#[near(serializers = [json])]
#[derive(Clone, Debug)]
pub struct ImportedLink {
    pub key: String,
    pub sender: AccountId,
    pub amount: U128,
    pub fee: U128,
    pub state: LinkState,
    pub created_at: U64,
    pub expires_at: U64,
    pub closed_at: Option<U64>,
    pub claimed_by: Option<AccountId>,
    pub source: AccountId,
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Debug, PartialEq)]
pub struct Config {
    /// Receives the claim fees. Must be set before any fee is.
    pub treasury: Option<AccountId>,
    /// Charged per link, out of the attached deposit. 0 by default.
    pub claim_fee: U128,
    /// Account whose `create_account` opens new accounts (`testnet` on testnet).
    pub registrar: AccountId,
}

#[near(serializers = [json, borsh])]
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Stats {
    pub created: u64,
    pub claimed: u64,
    pub cancelled: u64,
    pub imported: u64,
    /// NEAR currently held for open links.
    pub held: U128,
}

#[near(contract_state)]
#[derive(PanicOnDefault)]
pub struct Links {
    links: LookupMap<String, Link>,
    /// Every key ever stored, oldest first: the global history.
    all: Vector<String>,
    /// Every key per sender, oldest first.
    by_sender: LookupMap<AccountId, Vec<String>>,
    open_by_sender: LookupMap<AccountId, u32>,
    /// NEAR owed to an account whose refund failed. Claimable any time with `claim_payout`.
    claimable: LookupMap<AccountId, u128>,
    config: Config,
    fees_accrued: u128,
    paused: bool,
    /// True until `close_import`: the only window in which history can be written.
    import_open: bool,
    stats: Stats,
}

fn event(name: &str, data: String) {
    env::log_str(&format!(
        "EVENT_JSON:{{\"standard\":\"bridle_links\",\"version\":\"1.0.0\",\"event\":\"{}\",\"data\":{}}}",
        name, data
    ));
}

fn require_self() {
    require!(env::predecessor_account_id() == env::current_account_id(), "only the contract account can do this");
}

#[near]
impl Links {
    #[init]
    pub fn new(registrar: AccountId) -> Self {
        Self {
            links: LookupMap::new(Key::Links),
            all: Vector::new(Key::All),
            by_sender: LookupMap::new(Key::BySender),
            open_by_sender: LookupMap::new(Key::OpenBySender),
            claimable: LookupMap::new(Key::Claimable),
            config: Config { treasury: None, claim_fee: U128(0), registrar },
            fees_accrued: 0,
            paused: false,
            import_open: true,
            stats: Stats::default(),
        }
    }

    pub fn version(&self) -> u32 {
        1
    }

    // ───────────── operator (the contract account itself) ─────────────

    /// Sets the claim fee (capped at 1 NEAR) and the treasury. A fee needs a treasury. The fee
    /// is fixed on each link when it is made, so a change never touches existing links.
    #[private]
    pub fn set_config(&mut self, treasury: Option<AccountId>, claim_fee: U128, registrar: AccountId) {
        require_self();
        require!(claim_fee.0 <= MAX_FEE, "fee is above the 1 NEAR cap");
        require!(treasury.is_some() || claim_fee.0 == 0, "set a treasury before setting a fee");
        self.config = Config { treasury, claim_fee, registrar };
        event("config_set", format!("{{\"claim_fee\":\"{}\"}}", claim_fee.0));
    }

    /// Stops new links and claims. Cancels (refunds) stay open, so money is never trapped.
    #[private]
    pub fn pause(&mut self) {
        require_self();
        self.paused = true;
        event("paused", "{}".to_string());
    }

    #[private]
    pub fn unpause(&mut self) {
        require_self();
        self.paused = false;
        event("unpaused", "{}".to_string());
    }

    /// Writes history from the old contract. Only while the import is open. A key already held
    /// by a link made here is skipped; an earlier imported copy is replaced, so a later run can
    /// record that an old link has since been claimed or cancelled. Returns how many were written.
    #[private]
    pub fn import_links(&mut self, links: Vec<ImportedLink>) -> u32 {
        require_self();
        require!(self.import_open, "the import is closed");
        require!(links.len() <= MAX_IMPORT_BATCH, "too many records in one batch");
        let mut n = 0u32;
        for l in links {
            let _: PublicKey = l.key.parse().unwrap_or_else(|_| env::panic_str("an imported key does not parse"));
            require!(l.source != env::current_account_id(), "imported history must name the contract it came from");
            let existing = self.links.get(&l.key).cloned();
            match existing {
                Some(e) if e.source.is_none() => continue,
                Some(_) => {}
                None => {
                    self.all.push(l.key.clone());
                    let mut keys = self.by_sender.get(&l.sender).cloned().unwrap_or_default();
                    keys.push(l.key.clone());
                    self.by_sender.insert(l.sender.clone(), keys);
                    self.stats.imported += 1;
                }
            }
            self.links.insert(
                l.key,
                Link {
                    sender: l.sender,
                    amount: l.amount,
                    fee: l.fee,
                    state: l.state,
                    created_at: l.created_at,
                    expires_at: l.expires_at,
                    closed_at: l.closed_at,
                    claimed_by: l.claimed_by,
                    source: Some(l.source),
                },
            );
            n += 1;
        }
        event("links_imported", format!("{{\"count\":{}}}", n));
        n
    }

    /// Locks the import for good. History written so far stays; nothing more can be written.
    #[private]
    pub fn close_import(&mut self) {
        require_self();
        self.import_open = false;
        event("import_closed", "{}".to_string());
    }

    /// Treasury only. Pays out the fees collected so far; a failed transfer puts them back.
    pub fn withdraw_fees(&mut self) -> Promise {
        let treasury = self.config.treasury.clone().unwrap_or_else(|| env::panic_str("no treasury is set"));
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

    /// Settles a link stuck in Claiming. `paid` says whether the money reached the claimer
    /// (check first): true closes it as claimed, false reopens it.
    #[private]
    pub fn resolve_stuck_claim(&mut self, public_key: PublicKey, paid: bool, to: AccountId) {
        require_self();
        let rec = self.link(&String::from(&public_key));
        require!(rec.state == LinkState::Claiming, "this link is not stuck in a claim");
        self.finish_claim(public_key, rec, to, paid);
    }

    // ───────────── senders ─────────────

    /// Create a link. The attached NEAR minus the claim fee and `LINK_OVERHEAD` is what the
    /// claimer receives. `max_claim_fee` caps the fee the sender agreed to, so a fee change in
    /// between refuses instead of shrinking the payout. If adding the key fails, everything
    /// attached goes back to the sender.
    #[payable]
    pub fn create_link(&mut self, public_key: PublicKey, max_claim_fee: Option<U128>) -> Promise {
        require!(!self.paused, "Bridle links are paused. New links and claims are on hold; senders can still cancel");
        let sender = env::predecessor_account_id();
        let attached = env::attached_deposit().as_yoctonear();
        let fee = self.config.claim_fee.0;
        if let Some(max) = max_claim_fee {
            require!(fee <= max.0, "the claim fee changed; check the amount and try again");
        }
        require!(attached >= fee + LINK_OVERHEAD + MIN_PAYOUT, "attach the claim fee, the link overhead and at least 0.01 NEAR");
        let key = String::from(&public_key);
        require!(self.links.get(&key).is_none(), "this link key has been used before; make a new link");
        let open = self.open_by_sender.get(&sender).copied().unwrap_or(0);
        require!(open < MAX_OPEN_PER_SENDER, "too many open links; cancel or claim some first");
        let amount = attached - fee - LINK_OVERHEAD;
        let now = env::block_timestamp();
        self.all.push(key.clone());
        let mut keys = self.by_sender.get(&sender).cloned().unwrap_or_default();
        keys.push(key.clone());
        self.by_sender.insert(sender.clone(), keys);
        self.open_by_sender.insert(sender.clone(), open + 1);
        self.stats.held = U128(self.stats.held.0 + amount);
        self.links.insert(
            key,
            Link {
                sender: sender.clone(),
                amount: U128(amount),
                fee: U128(fee),
                state: LinkState::Pending,
                created_at: U64(now),
                expires_at: U64(now + LINK_TTL_NS),
                closed_at: None,
                claimed_by: None,
                source: None,
            },
        );
        Promise::new(env::current_account_id())
            .add_access_key_allowance(
                public_key.clone(),
                Allowance::limited(NearToken::from_yoctonear(LINK_KEY_ALLOWANCE)).unwrap(),
                env::current_account_id(),
                LINK_METHODS,
            )
            .then(Self::ext(env::current_account_id()).with_static_gas(CALLBACK_GAS).on_link_created(sender, U128(attached), public_key))
    }

    #[private]
    pub fn on_link_created(&mut self, sender: AccountId, attached: U128, public_key: PublicKey, #[callback_result] result: Result<(), PromiseError>) {
        let key = String::from(&public_key);
        let rec = match self.links.get(&key).cloned() {
            Some(r) if r.state == LinkState::Pending && r.sender == sender && r.source.is_none() => r,
            _ => {
                // Stale callback. If the key landed with no record owning it, remove it.
                if result.is_ok() && self.links.get(&key).is_none() {
                    Promise::new(env::current_account_id()).delete_key(public_key).detach();
                }
                return;
            }
        };
        if result.is_ok() {
            self.links.insert(key.clone(), Link { state: LinkState::Open, ..rec.clone() });
            self.fees_accrued += rec.fee.0;
            self.stats.created += 1;
            event(
                "link_created",
                format!("{{\"key\":\"{}\",\"sender\":\"{}\",\"amount\":\"{}\",\"fee\":\"{}\"}}", key, sender, rec.amount.0, rec.fee.0),
            );
        } else {
            // The key never landed, so nothing can claim it. Keep the record as history and
            // refund everything attached, fee included.
            self.links.insert(key.clone(), Link { state: LinkState::Failed, closed_at: Some(U64(env::block_timestamp())), ..rec.clone() });
            self.close_open(&sender, rec.amount.0);
            event("link_failed", format!("{{\"key\":\"{}\",\"sender\":\"{}\",\"refunded\":\"{}\"}}", key, sender, attached.0));
            self.pay_or_credit(sender, attached.0);
        }
    }

    /// The sender takes an unclaimed link back (the amount; the fee and overhead stay). After
    /// the link expires anyone may call this, and the refund still goes to the sender.
    pub fn cancel_link(&mut self, public_key: PublicKey) -> Promise {
        let key = String::from(&public_key);
        let rec = self.link(&key);
        require!(rec.source.is_none(), "this link lives on the old contract; cancel it there");
        require!(
            env::predecessor_account_id() == rec.sender || env::block_timestamp() >= rec.expires_at.0,
            "only the sender can cancel this link until it expires"
        );
        match rec.state {
            LinkState::Open => {}
            LinkState::Pending => env::panic_str("this link is still being created; try again in a moment"),
            LinkState::Claiming => env::panic_str("a claim is already in progress"),
            LinkState::Cancelling => env::panic_str("this link is already being cancelled"),
            LinkState::Claimed => env::panic_str("this link was already claimed"),
            LinkState::Cancelled => env::panic_str("this link was already cancelled"),
            LinkState::Failed => env::panic_str("this link was never created; its money was already refunded"),
        }
        self.links.insert(key, Link { state: LinkState::Cancelling, ..rec.clone() });
        Promise::new(env::current_account_id())
            .delete_key(public_key.clone())
            .then(Self::ext(env::current_account_id()).with_static_gas(CALLBACK_GAS).on_cancelled(public_key, rec))
    }

    #[private]
    pub fn on_cancelled(&mut self, public_key: PublicKey, rec: Link, #[callback_result] _result: Result<(), PromiseError>) {
        // Refund whether or not the key deletion landed: the record is what authorises a claim,
        // and it is now closed, so the key can claim nothing.
        let key = String::from(&public_key);
        let ours = self
            .links
            .get(&key)
            .map(|c| c.state == LinkState::Cancelling && c.sender == rec.sender && c.amount == rec.amount)
            .unwrap_or(false);
        if !ours {
            return;
        }
        self.links.insert(key.clone(), Link { state: LinkState::Cancelled, closed_at: Some(U64(env::block_timestamp())), ..rec.clone() });
        self.close_open(&rec.sender, rec.amount.0);
        self.stats.cancelled += 1;
        event("link_cancelled", format!("{{\"key\":\"{}\",\"sender\":\"{}\",\"amount\":\"{}\"}}", key, rec.sender, rec.amount.0));
        self.pay_or_credit(rec.sender, rec.amount.0);
    }

    // ───────────── claimers (signed by the link key) ─────────────

    /// Sends the link's money to an existing account. The key is deleted only after the payout
    /// succeeds, so a failed payout cannot refill its allowance (H1).
    pub fn claim(&mut self, account_id: AccountId) -> Promise {
        let (pk, rec) = self.begin_claim();
        Promise::new(account_id.clone())
            .transfer(NearToken::from_yoctonear(rec.amount.0))
            .then(Self::ext(env::current_account_id()).with_static_gas(CALLBACK_GAS).on_claimed(pk, rec, account_id))
    }

    /// Opens `new_account_id` with the link's money, keyed to `new_public_key`. The registrar is
    /// the configured one, never derived from the name (L2).
    pub fn create_account_and_claim(&mut self, new_account_id: AccountId, new_public_key: PublicKey) -> Promise {
        let registrar = self.config.registrar.clone();
        let suffix = format!(".{}", registrar);
        let label = new_account_id
            .as_str()
            .strip_suffix(&suffix)
            .unwrap_or_else(|| env::panic_str("the new account must sit directly under the registrar"));
        require!(!label.is_empty() && !label.contains('.'), "the new account must sit directly under the registrar");
        let (pk, rec) = self.begin_claim();
        let args = format!("{{\"new_account_id\":\"{}\",\"new_public_key\":\"{}\"}}", new_account_id, String::from(&new_public_key));
        Promise::new(registrar)
            .function_call("create_account".to_string(), args.into_bytes(), NearToken::from_yoctonear(rec.amount.0), REGISTRAR_GAS)
            .then(Self::ext(env::current_account_id()).with_static_gas(CALLBACK_GAS).on_claimed(pk, rec, new_account_id))
    }

    /// The transfer resolves to nothing and the registrar to `true` or `false`, so success is
    /// any successful result other than `false`.
    #[private]
    pub fn on_claimed(&mut self, public_key: PublicKey, rec: Link, to: AccountId) {
        #[allow(deprecated)]
        let paid = match env::promise_result(0) {
            near_sdk::PromiseResult::Successful(v) => v.as_slice() != b"false",
            _ => false,
        };
        self.finish_claim(public_key, rec, to, paid);
    }

    /// Pays out what a failed refund left in the ledger.
    pub fn claim_payout(&mut self) -> Promise {
        let who = env::predecessor_account_id();
        let amount = self.claimable.get(&who).copied().unwrap_or(0);
        require!(amount > 0, "nothing to claim");
        self.claimable.insert(who.clone(), 0);
        Promise::new(who.clone())
            .transfer(NearToken::from_yoctonear(amount))
            .then(Self::ext(env::current_account_id()).with_static_gas(CALLBACK_GAS).on_payout_done(who, U128(amount)))
    }

    #[private]
    pub fn on_payout_done(&mut self, to: AccountId, amount: U128, #[callback_result] result: Result<(), PromiseError>) {
        if result.is_err() && amount.0 > 0 {
            let bal = self.claimable.get(&to).copied().unwrap_or(0);
            self.claimable.insert(to.clone(), bal + amount.0);
            event("payout_claimable", format!("{{\"account\":\"{}\",\"amount\":\"{}\"}}", to, amount.0));
        }
    }

    // ───────────── views ─────────────

    pub fn get_link(&self, key: PublicKey) -> Option<LinkView> {
        let key = String::from(&key);
        self.links.get(&key).map(|l| LinkView { key: key.clone(), link: l.clone() })
    }

    /// What the key can still claim here: the amount while Pending or Open, else 0. Imported
    /// history is 0 here; ask the contract it lives on.
    pub fn get_key_balance(&self, key: PublicKey) -> U128 {
        match self.links.get(&String::from(&key)) {
            Some(l) if l.source.is_none() && matches!(l.state, LinkState::Pending | LinkState::Open) => l.amount,
            _ => U128(0),
        }
    }

    /// A sender's links, newest first, including claimed, cancelled and imported ones.
    pub fn list_links_by(&self, sender: AccountId, from: Option<u32>, limit: Option<u32>) -> Vec<LinkView> {
        let keys = self.by_sender.get(&sender).cloned().unwrap_or_default();
        let from = from.unwrap_or(0) as usize;
        let limit = limit.unwrap_or(50).min(MAX_PAGE) as usize;
        keys.iter()
            .rev()
            .skip(from)
            .take(limit)
            .filter_map(|k| self.links.get(k).map(|l| LinkView { key: k.clone(), link: l.clone() }))
            .collect()
    }

    pub fn count_links_by(&self, sender: AccountId) -> u32 {
        self.by_sender.get(&sender).map(|v| v.len() as u32).unwrap_or(0)
    }

    /// Every link, newest first.
    pub fn list_links(&self, from: Option<u32>, limit: Option<u32>) -> Vec<LinkView> {
        let len = self.all.len();
        let from = from.unwrap_or(0).min(len);
        let limit = limit.unwrap_or(50).min(MAX_PAGE);
        let end = len - from;
        let start = end.saturating_sub(limit);
        (start..end)
            .rev()
            .filter_map(|i| self.all.get(i).and_then(|k| self.links.get(k).map(|l| LinkView { key: k.clone(), link: l.clone() })))
            .collect()
    }

    pub fn stats(&self) -> Stats {
        self.stats.clone()
    }

    pub fn get_config(&self) -> Config {
        self.config.clone()
    }

    pub fn fees_accrued(&self) -> U128 {
        U128(self.fees_accrued)
    }

    pub fn is_paused(&self) -> bool {
        self.paused
    }

    pub fn import_open(&self) -> bool {
        self.import_open
    }

    pub fn get_claimable(&self, account_id: AccountId) -> U128 {
        U128(self.claimable.get(&account_id).copied().unwrap_or(0))
    }
}

impl Links {
    fn link(&self, key: &str) -> Link {
        self.links.get(key).cloned().unwrap_or_else(|| env::panic_str("no link for this key"))
    }

    fn begin_claim(&mut self) -> (PublicKey, Link) {
        require!(!self.paused, "Bridle links are paused. Claims are on hold for now");
        require!(env::predecessor_account_id() == env::current_account_id(), "only a link key can claim");
        let pk = env::signer_account_pk();
        let key = String::from(&pk);
        let rec = self.link(&key);
        require!(rec.source.is_none(), "this link lives on the old contract");
        match rec.state {
            LinkState::Open => {}
            LinkState::Pending => env::panic_str("this link is still being created; try again in a moment"),
            LinkState::Claiming => env::panic_str("a claim is already in progress"),
            LinkState::Cancelling => env::panic_str("this link is being cancelled"),
            LinkState::Claimed => env::panic_str("this link was already claimed"),
            LinkState::Cancelled => env::panic_str("this link was cancelled"),
            LinkState::Failed => env::panic_str("this link was never created"),
        }
        require!(env::block_timestamp() < rec.expires_at.0, "this link has expired; the sender can take the money back");
        self.links.insert(key, Link { state: LinkState::Claiming, ..rec.clone() });
        (pk, rec)
    }

    fn finish_claim(&mut self, public_key: PublicKey, rec: Link, to: AccountId, paid: bool) {
        let key = String::from(&public_key);
        let ours = self
            .links
            .get(&key)
            .map(|c| c.state == LinkState::Claiming && c.sender == rec.sender && c.amount == rec.amount)
            .unwrap_or(false);
        if !ours {
            event("callback_ignored", "{}".to_string());
            return;
        }
        if paid {
            self.links.insert(
                key.clone(),
                Link { state: LinkState::Claimed, closed_at: Some(U64(env::block_timestamp())), claimed_by: Some(to.clone()), ..rec.clone() },
            );
            self.close_open(&rec.sender, rec.amount.0);
            self.stats.claimed += 1;
            event("link_claimed", format!("{{\"key\":\"{}\",\"account\":\"{}\",\"amount\":\"{}\"}}", key, to, rec.amount.0));
            Promise::new(env::current_account_id()).delete_key(public_key).detach();
        } else {
            self.links.insert(key.clone(), Link { state: LinkState::Open, ..rec });
            event("link_restored", format!("{{\"key\":\"{}\"}}", key));
        }
    }

    fn close_open(&mut self, sender: &AccountId, amount: u128) {
        let open = self.open_by_sender.get(sender).copied().unwrap_or(0);
        if open <= 1 {
            self.open_by_sender.remove(sender);
        } else {
            self.open_by_sender.insert(sender.clone(), open - 1);
        }
        self.stats.held = U128(self.stats.held.0.saturating_sub(amount));
    }

    fn pay_or_credit(&mut self, to: AccountId, amount: u128) {
        if amount == 0 {
            return;
        }
        Promise::new(to.clone())
            .transfer(NearToken::from_yoctonear(amount))
            .then(Self::ext(env::current_account_id()).with_static_gas(CALLBACK_GAS).on_payout_done(to, U128(amount)))
            .detach();
    }
}

#[cfg(test)]
mod tests;
