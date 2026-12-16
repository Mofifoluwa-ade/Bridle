//! Promises do not run in unit tests, so callbacks are called directly with the result the
//! network would give.
use super::*;
use near_sdk::test_utils::{get_created_receipts, get_logs, VMContextBuilder};
use near_sdk::testing_env;

const KEY: &str = "ed25519:6E8sCci9badyRkXb3JoRpBj5p8C6Tw41ELDZoiihKEtp";
const OTHER: &str = "ed25519:7PGseFbWxvYVgZ89K1uTJKYoKetWs7BJtbyXDzfbAcqX";
const SELF: &str = "links.bridle.testnet";
const T0: u64 = 1_800_000_000_000_000_000;

fn acct(s: &str) -> AccountId {
    s.parse().unwrap()
}
fn pk(s: &str) -> PublicKey {
    s.parse().unwrap()
}
fn ctx(predecessor: &str, deposit: u128, now: u64) {
    testing_env!(VMContextBuilder::new()
        .current_account_id(acct(SELF))
        .predecessor_account_id(acct(predecessor))
        .attached_deposit(NearToken::from_yoctonear(deposit))
        .block_timestamp(now)
        .build());
}
fn as_link_key(signer: &str, now: u64) {
    testing_env!(VMContextBuilder::new()
        .current_account_id(acct(SELF))
        .predecessor_account_id(acct(SELF))
        .signer_account_pk(pk(signer))
        .block_timestamp(now)
        .build());
}
fn fresh() -> Links {
    ctx(SELF, 0, T0);
    Links::new(acct("testnet"))
}
fn with_fee(fee: u128) -> Links {
    let mut c = fresh();
    c.set_config(Some(acct("treasury.testnet")), U128(fee), acct("testnet"));
    c
}
fn pending(c: &mut Links, key: &str, deposit: u128) {
    ctx("sender.testnet", deposit, T0);
    let _ = c.create_link(pk(key), None);
}
fn live(c: &mut Links, key: &str, deposit: u128) {
    pending(c, key, deposit);
    ctx(SELF, 0, T0);
    c.on_link_created(acct("sender.testnet"), U128(deposit), pk(key), Ok(()));
}
fn state(c: &Links, key: &str) -> LinkState {
    c.get_link(pk(key)).unwrap().link.state
}

#[test]
fn a_link_holds_the_deposit_less_fee_and_overhead() {
    let mut c = with_fee(NEAR / 10);
    pending(&mut c, KEY, 2 * NEAR);
    let l = c.get_link(pk(KEY)).unwrap().link;
    assert_eq!(l.amount.0, 2 * NEAR - NEAR / 10 - LINK_OVERHEAD);
    assert_eq!(l.state, LinkState::Pending);
    assert_eq!(l.expires_at.0, T0 + LINK_TTL_NS);
    assert_eq!(c.get_key_balance(pk(KEY)).0, l.amount.0);
    // The fee is booked only once the key lands.
    assert_eq!(c.fees_accrued().0, 0);
    ctx(SELF, 0, T0);
    c.on_link_created(acct("sender.testnet"), U128(2 * NEAR), pk(KEY), Ok(()));
    assert_eq!(state(&c, KEY), LinkState::Open);
    assert_eq!(c.fees_accrued().0, NEAR / 10);
    assert_eq!(c.stats().created, 1);
    assert!(get_logs().iter().any(|l| l.contains("\"link_created\"") && l.contains(KEY)));
}

#[test]
#[should_panic(expected = "at least 0.01 NEAR")]
fn too_small_a_link_is_refused() {
    let mut c = fresh();
    pending(&mut c, KEY, LINK_OVERHEAD);
}

#[test]
#[should_panic(expected = "the claim fee changed")]
fn a_fee_above_the_agreed_cap_is_refused() {
    let mut c = with_fee(NEAR / 10);
    ctx("sender.testnet", NEAR, T0);
    let _ = c.create_link(pk(KEY), Some(U128(0)));
}

#[test]
#[should_panic(expected = "has been used before")]
fn a_key_is_never_reused() {
    let mut c = fresh();
    live(&mut c, KEY, NEAR);
    pending(&mut c, KEY, NEAR);
}

#[test]
#[should_panic(expected = "set a treasury")]
fn a_fee_needs_a_treasury() {
    let mut c = fresh();
    c.set_config(None, U128(1), acct("testnet"));
}

#[test]
#[should_panic(expected = "1 NEAR cap")]
fn the_fee_is_capped() {
    let mut c = fresh();
    c.set_config(Some(acct("t.testnet")), U128(MAX_FEE + 1), acct("testnet"));
}

#[test]
fn a_failed_key_refunds_everything_and_keeps_the_record() {
    let mut c = with_fee(NEAR / 10);
    pending(&mut c, KEY, NEAR);
    ctx(SELF, 0, T0);
    c.on_link_created(acct("sender.testnet"), U128(NEAR), pk(KEY), Err(PromiseError::Failed));
    assert_eq!(state(&c, KEY), LinkState::Failed);
    assert_eq!(c.get_key_balance(pk(KEY)).0, 0);
    assert_eq!(c.fees_accrued().0, 0);
    assert_eq!(c.stats().held.0, 0);
    assert_eq!(get_created_receipts().len(), 2); // refund transfer and its callback
}

#[test]
fn claiming_pays_once_and_keeps_history() {
    let mut c = fresh();
    live(&mut c, KEY, NEAR);
    as_link_key(KEY, T0 + 1);
    let _ = c.claim(acct("bob.testnet"));
    assert_eq!(state(&c, KEY), LinkState::Claiming);
    let rec = c.get_link(pk(KEY)).unwrap().link;
    ctx(SELF, 0, T0 + 2);
    c.finish_claim(pk(KEY), rec, acct("bob.testnet"), true);
    let l = c.get_link(pk(KEY)).unwrap().link;
    assert_eq!(l.state, LinkState::Claimed);
    assert_eq!(l.claimed_by, Some(acct("bob.testnet")));
    assert_eq!(l.closed_at, Some(U64(T0 + 2)));
    assert_eq!(c.stats().claimed, 1);
    assert_eq!(c.stats().held.0, 0);
    assert_eq!(c.list_links_by(acct("sender.testnet"), None, None).len(), 1);
}

#[test]
fn a_failed_payout_reopens_the_link() {
    let mut c = fresh();
    live(&mut c, KEY, NEAR);
    as_link_key(KEY, T0 + 1);
    let _ = c.claim(acct("missing.testnet"));
    let rec = c.get_link(pk(KEY)).unwrap().link;
    ctx(SELF, 0, T0 + 2);
    c.finish_claim(pk(KEY), rec, acct("missing.testnet"), false);
    assert_eq!(state(&c, KEY), LinkState::Open);
    assert_eq!(c.get_link(pk(KEY)).unwrap().link.claimed_by, None);
}

#[test]
#[should_panic(expected = "already claimed")]
fn a_claimed_link_cannot_be_claimed_again() {
    let mut c = fresh();
    live(&mut c, KEY, NEAR);
    as_link_key(KEY, T0 + 1);
    let _ = c.claim(acct("bob.testnet"));
    let rec = c.get_link(pk(KEY)).unwrap().link;
    c.finish_claim(pk(KEY), rec, acct("bob.testnet"), true);
    as_link_key(KEY, T0 + 3);
    let _ = c.claim(acct("eve.testnet"));
}

#[test]
#[should_panic(expected = "only a link key can claim")]
fn only_the_link_key_can_claim() {
    let mut c = fresh();
    live(&mut c, KEY, NEAR);
    ctx("eve.testnet", 0, T0);
    let _ = c.claim(acct("eve.testnet"));
}

#[test]
#[should_panic(expected = "has expired")]
fn an_expired_link_cannot_be_claimed() {
    let mut c = fresh();
    live(&mut c, KEY, NEAR);
    as_link_key(KEY, T0 + LINK_TTL_NS);
    let _ = c.claim(acct("bob.testnet"));
}

#[test]
#[should_panic(expected = "directly under the registrar")]
fn new_accounts_must_sit_under_the_registrar() {
    let mut c = fresh();
    live(&mut c, KEY, NEAR);
    as_link_key(KEY, T0 + 1);
    let _ = c.create_account_and_claim(acct("bob.evil.testnet"), pk(OTHER));
}

#[test]
fn a_new_account_claim_records_the_new_account() {
    let mut c = fresh();
    live(&mut c, KEY, NEAR);
    as_link_key(KEY, T0 + 1);
    let _ = c.create_account_and_claim(acct("newbie.testnet"), pk(OTHER));
    let rec = c.get_link(pk(KEY)).unwrap().link;
    c.finish_claim(pk(KEY), rec, acct("newbie.testnet"), true);
    assert_eq!(c.get_link(pk(KEY)).unwrap().link.claimed_by, Some(acct("newbie.testnet")));
}

#[test]
fn the_sender_can_cancel_and_is_refunded() {
    let mut c = fresh();
    live(&mut c, KEY, NEAR);
    ctx("sender.testnet", 0, T0 + 1);
    let _ = c.cancel_link(pk(KEY));
    assert_eq!(state(&c, KEY), LinkState::Cancelling);
    let rec = c.get_link(pk(KEY)).unwrap().link;
    ctx(SELF, 0, T0 + 2);
    c.on_cancelled(pk(KEY), rec, Ok(()));
    assert_eq!(state(&c, KEY), LinkState::Cancelled);
    assert_eq!(c.stats().cancelled, 1);
    assert_eq!(c.stats().held.0, 0);
}

#[test]
#[should_panic(expected = "only the sender can cancel")]
fn others_cannot_cancel_before_expiry() {
    let mut c = fresh();
    live(&mut c, KEY, NEAR);
    ctx("eve.testnet", 0, T0 + 1);
    let _ = c.cancel_link(pk(KEY));
}

#[test]
fn anyone_can_cancel_after_expiry_and_the_sender_is_refunded() {
    let mut c = fresh();
    live(&mut c, KEY, NEAR);
    ctx("eve.testnet", 0, T0 + LINK_TTL_NS);
    let _ = c.cancel_link(pk(KEY));
    let rec = c.get_link(pk(KEY)).unwrap().link;
    assert_eq!(rec.sender, acct("sender.testnet"));
    ctx(SELF, 0, T0 + LINK_TTL_NS);
    c.on_cancelled(pk(KEY), rec, Ok(()));
    assert_eq!(state(&c, KEY), LinkState::Cancelled);
}

#[test]
#[should_panic(expected = "still being created")]
fn a_pending_link_cannot_be_cancelled() {
    let mut c = fresh();
    pending(&mut c, KEY, NEAR);
    ctx("sender.testnet", 0, T0);
    let _ = c.cancel_link(pk(KEY));
}

#[test]
fn a_stale_callback_changes_nothing() {
    let mut c = fresh();
    live(&mut c, KEY, NEAR);
    let rec = c.get_link(pk(KEY)).unwrap().link;
    // Open, not Claiming: a claim callback must not touch it.
    c.finish_claim(pk(KEY), rec.clone(), acct("bob.testnet"), true);
    assert_eq!(state(&c, KEY), LinkState::Open);
    c.on_cancelled(pk(KEY), rec, Ok(()));
    assert_eq!(state(&c, KEY), LinkState::Open);
}

#[test]
fn pausing_stops_new_links_and_claims_but_not_cancels() {
    let mut c = fresh();
    live(&mut c, KEY, NEAR);
    ctx(SELF, 0, T0);
    c.pause();
    ctx("sender.testnet", NEAR, T0);
    let created = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _ = c.create_link(pk(OTHER), None);
    }));
    assert!(created.is_err());
    ctx("sender.testnet", 0, T0 + 1);
    let _ = c.cancel_link(pk(KEY));
    assert_eq!(state(&c, KEY), LinkState::Cancelling);
}

fn imported(key: &str, st: LinkState) -> ImportedLink {
    ImportedLink {
        key: key.to_string(),
        sender: acct("old.testnet"),
        amount: U128(NEAR),
        fee: U128(0),
        state: st,
        created_at: U64(T0 - 10),
        expires_at: U64(T0 - 10 + LINK_TTL_NS),
        closed_at: None,
        claimed_by: None,
        source: acct("bridle.testnet"),
    }
}

#[test]
fn history_imports_update_and_then_lock() {
    let mut c = fresh();
    ctx(SELF, 0, T0);
    assert_eq!(c.import_links(vec![imported(KEY, LinkState::Open)]), 1);
    // Imported history is read-only here: it claims nothing.
    assert_eq!(c.get_key_balance(pk(KEY)).0, 0);
    // A later run records what happened on the old contract, without a duplicate.
    let mut done = imported(KEY, LinkState::Claimed);
    done.claimed_by = Some(acct("bob.testnet"));
    assert_eq!(c.import_links(vec![done]), 1);
    let list = c.list_links_by(acct("old.testnet"), None, None);
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].link.state, LinkState::Claimed);
    assert_eq!(c.stats().imported, 1);
    assert_eq!(c.list_links(None, None).len(), 1);
    c.close_import();
    assert!(!c.import_open());
    let again = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        c.import_links(vec![imported(OTHER, LinkState::Open)]);
    }));
    assert!(again.is_err());
}

#[test]
fn an_import_never_overwrites_a_link_made_here() {
    let mut c = fresh();
    live(&mut c, KEY, NEAR);
    ctx(SELF, 0, T0);
    assert_eq!(c.import_links(vec![imported(KEY, LinkState::Cancelled)]), 0);
    assert_eq!(state(&c, KEY), LinkState::Open);
}

#[test]
#[should_panic(expected = "only the contract account")]
fn only_the_contract_account_imports() {
    let mut c = fresh();
    ctx("eve.testnet", 0, T0);
    c.import_links(vec![imported(KEY, LinkState::Open)]);
}

#[test]
#[should_panic(expected = "lives on the old contract")]
fn imported_links_cannot_be_cancelled_here() {
    let mut c = fresh();
    ctx(SELF, 0, T0);
    c.import_links(vec![imported(KEY, LinkState::Open)]);
    ctx("old.testnet", 0, T0);
    let _ = c.cancel_link(pk(KEY));
}

#[test]
fn lists_are_newest_first_and_paged() {
    let mut c = fresh();
    live(&mut c, KEY, NEAR);
    live(&mut c, OTHER, 2 * NEAR);
    let all = c.list_links(None, None);
    assert_eq!(all.iter().map(|l| l.key.as_str()).collect::<Vec<_>>(), vec![OTHER, KEY]);
    assert_eq!(c.list_links(Some(1), Some(1))[0].key, KEY);
    assert_eq!(c.list_links_by(acct("sender.testnet"), Some(0), Some(1))[0].key, OTHER);
    assert_eq!(c.count_links_by(acct("sender.testnet")), 2);
    assert_eq!(c.list_links(Some(5), None).len(), 0);
}

#[test]
fn a_failed_refund_is_kept_for_the_sender() {
    let mut c = fresh();
    ctx(SELF, 0, T0);
    c.on_payout_done(acct("sender.testnet"), U128(NEAR), Err(PromiseError::Failed));
    assert_eq!(c.get_claimable(acct("sender.testnet")).0, NEAR);
    ctx("sender.testnet", 0, T0);
    let _ = c.claim_payout();
    assert_eq!(c.get_claimable(acct("sender.testnet")).0, 0);
}

#[test]
fn only_the_treasury_withdraws_fees() {
    let mut c = with_fee(NEAR / 10);
    live(&mut c, KEY, NEAR);
    ctx("eve.testnet", 0, T0);
    assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _ = c.withdraw_fees();
    }))
    .is_err());
    ctx("treasury.testnet", 0, T0);
    let _ = c.withdraw_fees();
    assert_eq!(c.fees_accrued().0, 0);
}

#[test]
#[should_panic(expected = "only the contract account")]
fn only_the_contract_account_pauses() {
    let mut c = fresh();
    ctx("eve.testnet", 0, T0);
    c.pause();
}

/// The real batch built from bridle.testnet's history imports as written, and lists by sender.
#[test]
fn the_bridle_testnet_batch_imports() {
    #[derive(near_sdk::serde::Deserialize)]
    #[serde(crate = "near_sdk::serde")]
    struct Batch {
        links: Vec<ImportedLink>,
    }
    let batch: Batch = near_sdk::serde_json::from_str(include_str!("../history/bridle-testnet-batch-01.json")).unwrap();
    let mut c = fresh();
    assert_eq!(c.import_links(batch.links), 6);
    let mine = c.list_links_by(acct("bridle.testnet"), None, None);
    assert_eq!(mine.len(), 6);
    assert!(mine.iter().all(|l| l.link.source == Some(acct("bridle.testnet"))));
    assert_eq!(mine.iter().filter(|l| l.link.state == LinkState::Claimed).count(), 3);
    assert_eq!(c.stats().imported, 6);
    c.close_import();
    assert!(!c.import_open());
}
