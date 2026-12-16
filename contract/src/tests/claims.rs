//! Bridle's own claim links. Promises do not run in unit tests, so the callbacks are called
//! directly with the result the network would give.
use super::*;
use near_sdk::test_utils::VMContextBuilder;
use near_sdk::testing_env;

const KEY: &str = "ed25519:6E8sCci9badyRkXb3JoRpBj5p8C6Tw41ELDZoiihKEtp";
const OTHER: &str = "ed25519:7PGseFbWxvYVgZ89K1uTJKYoKetWs7BJtbyXDzfbAcqX";
const FEE: u128 = NEAR / 10;

fn pk(s: &str) -> PublicKey {
    s.parse().unwrap()
}
fn as_link_key(signer: &str, predecessor: &str) {
    testing_env!(VMContextBuilder::new()
        .current_account_id(acct("bridle.testnet"))
        .predecessor_account_id(acct(predecessor))
        .signer_account_pk(pk(signer))
        .build());
}
fn fresh() -> Bridle {
    ctx("owner.testnet", 0, T0);
    let mut c = Bridle::new(acct("exec.testnet"));
    ctx("bridle.testnet", 0, T0);
    c.set_fees(Some(acct("treasury.testnet")), U128(0), U128(FEE), acct("testnet"));
    c
}
/// Create a link; it stays Pending until the add-key callback lands.
fn open_link(c: &mut Bridle, deposit: u128) {
    ctx("sender.testnet", deposit, T0);
    let _ = c.create_linkdrop(pk(KEY), None);
}
/// Create a link and land the add-key callback, so it is Open.
fn live_link(c: &mut Bridle, deposit: u128) {
    open_link(c, deposit);
    ctx("bridle.testnet", 0, T0);
    c.on_link_created(acct("sender.testnet"), U128(deposit), U128(FEE), pk(KEY), Ok(()));
    assert_eq!(c.get_claim(pk(KEY)).unwrap().state, ClaimState::Open);
}
fn receipts() -> usize {
    near_sdk::test_utils::get_created_receipts().len()
}

#[test]
fn creating_a_link_records_the_payout_after_fee_and_overhead() {
    let mut c = fresh();
    open_link(&mut c, 2 * NEAR);
    assert_eq!(c.get_key_balance(pk(KEY)).0, 2 * NEAR - FEE - CLAIM_OVERHEAD);
    let rec = c.get_claim(pk(KEY)).unwrap();
    assert_eq!(rec.sender, acct("sender.testnet"));
    assert_eq!(rec.state, ClaimState::Pending);
    assert_eq!(c.get_key_balance(pk(OTHER)).0, 0);
}

#[test]
#[should_panic(expected = "at least 0.01 NEAR")]
fn a_link_too_small_to_cover_fee_and_overhead_is_refused() {
    let mut c = fresh();
    open_link(&mut c, FEE + CLAIM_OVERHEAD);
}

#[test]
#[should_panic(expected = "already in use")]
fn the_same_key_cannot_back_two_links() {
    let mut c = fresh();
    open_link(&mut c, 2 * NEAR);
    open_link(&mut c, 2 * NEAR);
}

#[test]
#[should_panic(expected = "claim fee changed")]
fn a_fee_above_the_senders_cap_is_refused() {
    // Audit L6: the sender read the schedule, then the fee moved.
    let mut c = fresh();
    ctx("sender.testnet", 2 * NEAR, T0);
    let _ = c.create_linkdrop(pk(KEY), Some(U128(FEE - 1)));
}

#[test]
fn a_fee_at_the_senders_cap_is_accepted() {
    let mut c = fresh();
    ctx("sender.testnet", 2 * NEAR, T0);
    let _ = c.create_linkdrop(pk(KEY), Some(U128(FEE)));
    assert_eq!(c.get_key_balance(pk(KEY)).0, 2 * NEAR - FEE - CLAIM_OVERHEAD);
}

#[test]
fn the_fee_counts_only_once_the_key_is_added() {
    let mut c = fresh();
    open_link(&mut c, 2 * NEAR);
    ctx("bridle.testnet", 0, T0);
    assert_eq!(c.get_fees_accrued().0, 0);
    c.on_link_created(acct("sender.testnet"), U128(2 * NEAR), U128(FEE), pk(KEY), Ok(()));
    assert_eq!(c.get_fees_accrued().0, FEE);
    assert_eq!(c.get_claim(pk(KEY)).unwrap().state, ClaimState::Open);
}

#[test]
fn a_failed_key_add_drops_the_record_and_refunds_everything() {
    let mut c = fresh();
    open_link(&mut c, 2 * NEAR);
    ctx("bridle.testnet", 0, T0);
    c.on_link_created(acct("sender.testnet"), U128(2 * NEAR), U128(FEE), pk(KEY), Err(PromiseError::Failed));
    assert_eq!(c.get_key_balance(pk(KEY)).0, 0);
    assert!(c.get_claim(pk(KEY)).is_none());
    assert_eq!(c.get_fees_accrued().0, 0);
    assert_eq!(receipts(), 2); // refund + ledger callback
}

#[test]
#[should_panic(expected = "still being created")]
fn a_pending_link_cannot_be_claimed() {
    let mut c = fresh();
    open_link(&mut c, 2 * NEAR);
    as_link_key(KEY, "bridle.testnet");
    let _ = c.claim(acct("alice.testnet"));
}

#[test]
#[should_panic(expected = "still being created")]
fn a_pending_link_cannot_be_cancelled() {
    // Audit L1: cancelling mid-creation could brick the key.
    let mut c = fresh();
    open_link(&mut c, 2 * NEAR);
    ctx("sender.testnet", 0, T0);
    let _ = c.cancel_claim(pk(KEY));
}

#[test]
fn the_link_key_claims_once_and_the_record_blocks_a_second_claim() {
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    as_link_key(KEY, "bridle.testnet");
    let _ = c.claim(acct("alice.testnet"));
    // Claiming: balance reads 0 and the record still owns the key.
    assert_eq!(c.get_key_balance(pk(KEY)).0, 0);
    assert_eq!(c.get_claim(pk(KEY)).unwrap().state, ClaimState::Claiming);
}

#[test]
#[should_panic(expected = "already in progress")]
fn a_second_claim_while_one_is_in_flight_panics() {
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    as_link_key(KEY, "bridle.testnet");
    let _ = c.claim(acct("alice.testnet"));
    let _ = c.claim(acct("alice.testnet"));
}

#[test]
#[should_panic(expected = "already in use")]
fn the_key_cannot_be_re_registered_while_a_claim_is_in_flight() {
    // Audit M2: the public key is public; anyone could otherwise register it mid-claim and
    // have the pending callback overwrite their record.
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    as_link_key(KEY, "bridle.testnet");
    let _ = c.claim(acct("alice.testnet"));
    ctx("mallory.testnet", NEAR, T0);
    let _ = c.create_linkdrop(pk(KEY), None);
}

#[test]
#[should_panic(expected = "already in progress")]
fn the_sender_cannot_cancel_while_a_claim_is_in_flight() {
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    as_link_key(KEY, "bridle.testnet");
    let _ = c.claim(acct("alice.testnet"));
    ctx("sender.testnet", 0, T0);
    let _ = c.cancel_claim(pk(KEY));
}

#[test]
#[should_panic(expected = "no open link")]
fn a_key_without_a_link_cannot_claim() {
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    as_link_key(OTHER, "bridle.testnet");
    let _ = c.claim(acct("alice.testnet"));
}

#[test]
#[should_panic(expected = "only a link key")]
fn another_account_cannot_call_claim_even_with_the_right_key_in_the_context() {
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    as_link_key(KEY, "mallory.testnet");
    let _ = c.claim(acct("mallory.testnet"));
}

#[test]
#[should_panic(expected = "directly under the registrar")]
fn a_link_cannot_create_a_top_level_account() {
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    as_link_key(KEY, "bridle.testnet");
    let _ = c.create_account_and_claim(acct("alice"), pk(OTHER));
}

#[test]
#[should_panic(expected = "directly under the registrar")]
fn a_link_cannot_pay_an_arbitrary_registrar() {
    // Audit L2: `x.evil` must not send the amount to `evil`'s create_account.
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    as_link_key(KEY, "bridle.testnet");
    let _ = c.create_account_and_claim(acct("x.evil"), pk(OTHER));
}

#[test]
#[should_panic(expected = "directly under the registrar")]
fn a_link_cannot_create_a_nested_account() {
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    as_link_key(KEY, "bridle.testnet");
    let _ = c.create_account_and_claim(acct("a.b.testnet"), pk(OTHER));
}

#[test]
fn create_account_and_claim_consumes_the_link() {
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    as_link_key(KEY, "bridle.testnet");
    let _ = c.create_account_and_claim(acct("alice.testnet"), pk(OTHER));
    assert_eq!(c.get_key_balance(pk(KEY)).0, 0);
    assert_eq!(c.get_claim(pk(KEY)).unwrap().state, ClaimState::Claiming);
}

#[test]
fn a_failed_payout_reopens_the_link_without_touching_the_key() {
    // Audit H1: the old code deleted the key before payout and re-added it with a fresh gas
    // allowance on failure, so looping failed claims drained the pooled balance. Now the key
    // is never deleted or re-added around a payout: no receipts for either, ever.
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    let rec = c.get_claim(pk(KEY)).unwrap();
    as_link_key(KEY, "bridle.testnet");
    let _ = c.claim(acct("ghost.testnet"));
    assert_eq!(receipts(), 2); // transfer + callback only; no delete-key
    ctx("bridle.testnet", 0, T0);
    c.finish_claim(pk(KEY), rec.clone(), false);
    assert_eq!(receipts(), 0); // no re-add-key: the allowance is not refilled
    assert_eq!(c.get_key_balance(pk(KEY)), rec.amount);
    assert_eq!(c.get_claim(pk(KEY)).unwrap().state, ClaimState::Open);
    // And it can be claimed again (until the allowance runs out on chain).
    as_link_key(KEY, "bridle.testnet");
    let _ = c.claim(acct("alice.testnet"));
    assert_eq!(c.get_claim(pk(KEY)).unwrap().state, ClaimState::Claiming);
}

#[test]
fn a_successful_payout_closes_the_link_and_releases_the_overhead() {
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    let rec = c.get_claim(pk(KEY)).unwrap();
    as_link_key(KEY, "bridle.testnet");
    let _ = c.claim(acct("alice.testnet"));
    ctx("bridle.testnet", 0, T0);
    c.finish_claim(pk(KEY), rec, true);
    assert_eq!(c.get_key_balance(pk(KEY)).0, 0);
    assert!(c.get_claim(pk(KEY)).is_none());
    // Fee from creation plus the overhead, released now the link is closed (audit L5).
    assert_eq!(c.get_fees_accrued().0, FEE + CLAIM_OVERHEAD);
    assert_eq!(receipts(), 1); // delete-key, after the money moved
}

#[test]
fn a_stale_claim_callback_touches_nothing() {
    // Audit M2 compare-and-swap: a callback for a different amount must not close or reopen
    // the link that actually owns the key.
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    let rec = c.get_claim(pk(KEY)).unwrap();
    as_link_key(KEY, "bridle.testnet");
    let _ = c.claim(acct("alice.testnet"));
    ctx("bridle.testnet", 0, T0);
    let stale = ClaimLink { amount: U128(1), ..rec.clone() };
    c.finish_claim(pk(KEY), stale, true);
    assert_eq!(c.get_claim(pk(KEY)).unwrap().state, ClaimState::Claiming);
    c.finish_claim(pk(KEY), rec, true);
    assert!(c.get_claim(pk(KEY)).is_none());
}

#[test]
fn a_stale_creation_callback_touches_nothing() {
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    ctx("bridle.testnet", 0, T0);
    // Wrong sender/attached: not the record that owns the key now.
    c.on_link_created(acct("mallory.testnet"), U128(NEAR), U128(FEE), pk(KEY), Err(PromiseError::Failed));
    assert_eq!(c.get_claim(pk(KEY)).unwrap().state, ClaimState::Open);
    assert_eq!(receipts(), 0); // no refund for a creation that never happened
}

#[test]
fn only_the_sender_can_cancel_and_cancelling_closes_the_link() {
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    let rec = c.get_claim(pk(KEY)).unwrap();
    ctx("sender.testnet", 0, T0);
    let _ = c.cancel_claim(pk(KEY));
    assert_eq!(c.get_key_balance(pk(KEY)).0, 0);
    assert_eq!(c.get_claim(pk(KEY)).unwrap().state, ClaimState::Cancelling);
    // Even if deleting the key failed, the refund still runs (audit M1).
    ctx("bridle.testnet", 0, T0);
    c.on_cancelled(pk(KEY), rec.clone(), Err(PromiseError::Failed));
    assert!(c.get_claim(pk(KEY)).is_none());
    assert_eq!(c.get_fees_accrued().0, FEE + CLAIM_OVERHEAD);
    assert_eq!(receipts(), 2); // refund transfer + ledger callback
    // If that refund transfer also fails, the amount is claimable, never stranded.
    c.on_payout_done(acct("sender.testnet"), rec.amount, Err(PromiseError::Failed));
    assert_eq!(c.get_claimable(acct("sender.testnet")), rec.amount);
}

#[test]
#[should_panic(expected = "only the sender")]
fn someone_else_cannot_cancel() {
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    ctx("mallory.testnet", 0, T0);
    let _ = c.cancel_claim(pk(KEY));
}

#[test]
#[should_panic(expected = "no open link")]
fn a_cancelled_link_cannot_be_claimed() {
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    let rec = c.get_claim(pk(KEY)).unwrap();
    ctx("sender.testnet", 0, T0);
    let _ = c.cancel_claim(pk(KEY));
    ctx("bridle.testnet", 0, T0);
    c.on_cancelled(pk(KEY), rec, Ok(()));
    as_link_key(KEY, "bridle.testnet");
    let _ = c.claim(acct("alice.testnet"));
}

#[test]
#[should_panic(expected = "already in the current layout")]
fn a_migrator_refuses_to_run_on_current_state() {
    // Audit M3: every migrator builds the full layout, so a second one must refuse.
    let c = fresh();
    env::state_write(&c);
    ctx("bridle.testnet", 0, T0);
    let _ = Bridle::migrate_v8();
}

#[test]
fn migrate_v8_upgrades_the_pre_claim_link_layout() {
    // Regression (2026-12-13): the guard read state as `Bridle` via `env::state_read`, which
    // panics on an older layout instead of returning None, so migrate_v8 died before it started
    // on bridle.testnet — whose live state is exactly this layout. Write real BridleV8 bytes and
    // run the migrator over them.
    ctx("bridle.testnet", 0, T0);
    let mut old = BridleV8 {
        executor: acct("exec.testnet"),
        next_mandate: 7,
        next_proposal: 11,
        mandates: IterableMap::new(Key::Mandates),
        proposals: IterableMap::new(Key::Proposals),
        signing: IterableMap::new(Key::Signing),
        near_balances: IterableMap::new(Key::NearBalances),
        holds: LookupMap::new(Key::Holds),
        reserve: LookupMap::new(Key::Reserve),
        sweeps: LookupSet::new(Key::Sweeps),
        burned: 5,
        fees: default_fees(),
        fees_accrued: 9,
        evm_owners: LookupMap::new(Key::EvmOwners),
        evm_nonces: LookupMap::new(Key::EvmNonces),
        evm_by_owner: LookupMap::new(Key::EvmByOwner),
        claimable: LookupMap::new(Key::Claimable),
        mandates_by_account: LookupMap::new(Key::MandatesByAccount),
        proposals_by_mandate: LookupMap::new(Key::ProposalsByMandate),
    };
    old.claimable.insert(acct("alice.testnet"), 123);
    // `store` collections cache writes in memory and only persist on flush/drop. On chain this
    // entry was flushed to the trie by the call that created it, long before the upgrade; model
    // that here, or the migrator reads a fresh map from storage and the entry is simply absent.
    old.claimable.flush();
    env::state_write(&old);
    drop(old);

    let c = Bridle::migrate_v8();
    assert_eq!(c.executor, acct("exec.testnet"));
    assert_eq!(c.next_mandate, 7);
    assert_eq!(c.next_proposal, 11);
    assert_eq!(c.burned, 5);
    assert_eq!(c.fees_accrued, 9);
    // The claimable ledger carries over; the claim-link table starts empty.
    assert_eq!(c.get_claimable(acct("alice.testnet")).0, 123);
    assert!(c.get_claim(pk(KEY)).is_none());
    assert!(c.list_claims_by(acct("alice.testnet")).is_empty());
}

#[test]
fn migrate_v7_upgrades_the_pre_ledger_layout() {
    // Same guard, older layout: migrate_v7 must also get past require_unmigrated on state that
    // does not parse as the current layout, and build the ledger/indexes/claim table empty.
    ctx("bridle.testnet", 0, T0);
    let old = BridleV7 {
        executor: acct("exec.testnet"),
        next_mandate: 3,
        next_proposal: 4,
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
    };
    env::state_write(&old);

    let c = Bridle::migrate_v7();
    assert_eq!(c.executor, acct("exec.testnet"));
    assert_eq!(c.next_mandate, 3);
    assert_eq!(c.next_proposal, 4);
    assert_eq!(c.get_claimable(acct("alice.testnet")).0, 0);
    assert!(c.get_claim(pk(KEY)).is_none());
}

const TTL: u64 = 2 * DAY_NS;

fn at(who: &str, ts: u64) {
    ctx(who, 0, ts);
}

#[test]
fn a_link_expires_two_days_after_it_is_made() {
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    assert_eq!(c.get_claim(pk(KEY)).unwrap().expires_at.0, T0 + TTL);
}

#[test]
fn a_link_can_still_be_claimed_just_before_expiry() {
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    testing_env!(VMContextBuilder::new()
        .current_account_id(acct("bridle.testnet"))
        .predecessor_account_id(acct("bridle.testnet"))
        .signer_account_pk(pk(KEY))
        .block_timestamp(T0 + TTL - 1)
        .build());
    let _ = c.claim(acct("alice.testnet"));
}

#[test]
#[should_panic(expected = "expired")]
fn an_expired_link_cannot_be_claimed() {
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    testing_env!(VMContextBuilder::new()
        .current_account_id(acct("bridle.testnet"))
        .predecessor_account_id(acct("bridle.testnet"))
        .signer_account_pk(pk(KEY))
        .block_timestamp(T0 + TTL)
        .build());
    let _ = c.claim(acct("alice.testnet"));
}

#[test]
#[should_panic(expected = "until it expires")]
fn a_stranger_cannot_cancel_before_expiry() {
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    at("mallory.testnet", T0 + TTL - 1);
    let _ = c.cancel_claim(pk(KEY));
}

#[test]
fn after_expiry_anyone_can_cancel_and_the_refund_goes_to_the_sender() {
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    let amount = c.get_claim(pk(KEY)).unwrap().amount;
    at("mallory.testnet", T0 + TTL);
    let _ = c.cancel_claim(pk(KEY));
    ctx("bridle.testnet", 0, T0 + TTL);
    let rec = ClaimLink { sender: acct("sender.testnet"), amount, state: ClaimState::Cancelling, expires_at: U64(T0 + TTL) };
    c.on_cancelled(pk(KEY), rec, Ok(()));
    // The refund transfer to the sender (plus its ledger callback) is queued; nothing goes to mallory.
    let rs = near_sdk::test_utils::get_created_receipts();
    assert!(rs.iter().any(|r| r.receiver_id == acct("sender.testnet")));
    assert!(!rs.iter().any(|r| r.receiver_id == acct("mallory.testnet")));
}

#[test]
fn a_wallet_can_list_its_own_links_and_they_leave_the_list_when_closed() {
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    let mine = c.list_claims_by(acct("sender.testnet"));
    assert_eq!(mine.len(), 1);
    assert_eq!(mine[0].key, KEY);
    assert!(c.list_claims_by(acct("someone.testnet")).is_empty());
    at("sender.testnet", T0);
    let _ = c.cancel_claim(pk(KEY));
    let rec = c.get_claim(pk(KEY)).unwrap();
    ctx("bridle.testnet", 0, T0);
    c.on_cancelled(pk(KEY), rec, Ok(()));
    assert!(c.list_claims_by(acct("sender.testnet")).is_empty());
}

#[test]
fn a_failed_creation_leaves_no_entry_in_the_list() {
    let mut c = fresh();
    open_link(&mut c, 2 * NEAR);
    ctx("bridle.testnet", 0, T0);
    c.on_link_created(acct("sender.testnet"), U128(2 * NEAR), U128(FEE), pk(KEY), Err(PromiseError::Failed));
    assert!(c.list_claims_by(acct("sender.testnet")).is_empty());
}

#[test]
fn the_link_key_allowance_covers_a_one_step_new_account_at_the_charged_gas_price() {
    // NEAR charges the allowance at about 10x the reported testnet price (1e8 yocto per gas).
    let charged_price = 1_000_000_000u128;
    let one_step = 71_000_000_000_000u128 * charged_price; // 70 TGas prepaid plus ~1 TGas of fees
    assert!(CLAIM_KEY_ALLOWANCE >= one_step);
}

fn as_contract() {
    testing_env!(VMContextBuilder::new().current_account_id(acct("bridle.testnet")).predecessor_account_id(acct("bridle.testnet")).block_timestamp(T0).build());
}

#[test]
#[should_panic(expected = "only the contract account can refresh link keys")]
fn only_the_contract_account_refreshes_link_keys() {
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    testing_env!(VMContextBuilder::new().current_account_id(acct("bridle.testnet")).predecessor_account_id(acct("mallory.testnet")).build());
    c.refresh_link_keys(acct("sender.testnet"));
}

#[test]
fn refreshing_gives_each_open_link_a_new_key_and_skips_the_rest() {
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    as_contract();
    assert_eq!(c.refresh_link_keys(acct("sender.testnet")), 1);
    assert_eq!(receipts(), 1);
    assert_eq!(c.get_claim(pk(KEY)).unwrap().state, ClaimState::Open);
    // A link mid-claim is left alone.
    as_link_key(KEY, "bridle.testnet");
    let _ = c.claim(acct("bob.testnet"));
    as_contract();
    assert_eq!(c.refresh_link_keys(acct("sender.testnet")), 0);
}

/// Run on_claimed as the network would, with `result` as the payout's promise result.
fn land_claim(c: &mut Bridle, rec: ClaimLink, result: near_sdk::PromiseResult) {
    testing_env!(
        VMContextBuilder::new().current_account_id(acct("bridle.testnet")).predecessor_account_id(acct("bridle.testnet")).block_timestamp(T0).build(),
        near_sdk::test_vm_config(),
        near_sdk::RuntimeFeesConfig::test(),
        Default::default(),
        vec![result]
    );
    c.on_claimed(pk(KEY), rec);
}

fn claiming_link(c: &mut Bridle) -> ClaimLink {
    live_link(c, 2 * NEAR);
    as_link_key(KEY, "bridle.testnet");
    let _ = c.create_account_and_claim(acct("maya.testnet"), pk(OTHER));
    c.get_claim(pk(KEY)).unwrap()
}

#[test]
fn the_registrar_answering_true_closes_the_link() {
    let mut c = fresh();
    let rec = claiming_link(&mut c);
    land_claim(&mut c, rec, near_sdk::PromiseResult::Successful(b"true".to_vec()));
    assert!(c.get_claim(pk(KEY)).is_none());
}

#[test]
fn the_registrar_answering_false_reopens_the_link() {
    let mut c = fresh();
    let rec = claiming_link(&mut c);
    land_claim(&mut c, rec, near_sdk::PromiseResult::Successful(b"false".to_vec()));
    assert_eq!(c.get_claim(pk(KEY)).unwrap().state, ClaimState::Open);
}

#[test]
fn a_plain_transfer_with_an_empty_result_closes_the_link() {
    let mut c = fresh();
    let rec = claiming_link(&mut c);
    land_claim(&mut c, rec, near_sdk::PromiseResult::Successful(vec![]));
    assert!(c.get_claim(pk(KEY)).is_none());
}

#[test]
fn a_failed_payout_promise_reopens_the_link() {
    let mut c = fresh();
    let rec = claiming_link(&mut c);
    land_claim(&mut c, rec, near_sdk::PromiseResult::Failed);
    assert_eq!(c.get_claim(pk(KEY)).unwrap().state, ClaimState::Open);
}

#[test]
fn the_owner_settles_a_link_stuck_in_claiming() {
    let mut c = fresh();
    claiming_link(&mut c);
    let before = c.get_fees_accrued().0;
    as_contract();
    c.resolve_stuck_claim(pk(KEY), true);
    assert!(c.get_claim(pk(KEY)).is_none());
    assert_eq!(c.get_fees_accrued().0, before + CLAIM_OVERHEAD);
}

#[test]
#[should_panic(expected = "only the contract account can resolve a claim")]
fn only_the_owner_settles_a_stuck_claim() {
    let mut c = fresh();
    claiming_link(&mut c);
    testing_env!(VMContextBuilder::new().current_account_id(acct("bridle.testnet")).predecessor_account_id(acct("mallory.testnet")).build());
    c.resolve_stuck_claim(pk(KEY), true);
}

#[test]
#[should_panic(expected = "this link is not stuck in a claim")]
fn an_open_link_cannot_be_settled_as_paid() {
    let mut c = fresh();
    live_link(&mut c, 2 * NEAR);
    as_contract();
    c.resolve_stuck_claim(pk(KEY), true);
}
