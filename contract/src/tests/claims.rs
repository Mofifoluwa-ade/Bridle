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
fn open_link(c: &mut Bridle, deposit: u128) {
    ctx("sender.testnet", deposit, T0);
    let _ = c.create_linkdrop(pk(KEY));
}

#[test]
fn creating_a_link_records_the_payout_after_fee_and_overhead() {
    let mut c = fresh();
    open_link(&mut c, 2 * NEAR);
    assert_eq!(c.get_key_balance(pk(KEY)).0, 2 * NEAR - FEE - CLAIM_OVERHEAD);
    assert_eq!(c.get_claim(pk(KEY)).unwrap().sender, acct("sender.testnet"));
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
fn the_fee_counts_only_once_the_key_is_added() {
    let mut c = fresh();
    open_link(&mut c, 2 * NEAR);
    ctx("bridle.testnet", 0, T0);
    assert_eq!(c.get_fees_accrued().0, 0);
    c.on_link_created(acct("sender.testnet"), U128(2 * NEAR), U128(FEE), pk(KEY), Ok(()));
    assert_eq!(c.get_fees_accrued().0, FEE);
}

#[test]
fn a_failed_key_add_drops_the_record_and_refunds_everything() {
    let mut c = fresh();
    open_link(&mut c, 2 * NEAR);
    ctx("bridle.testnet", 0, T0);
    c.on_link_created(acct("sender.testnet"), U128(2 * NEAR), U128(FEE), pk(KEY), Err(PromiseError::Failed));
    assert_eq!(c.get_key_balance(pk(KEY)).0, 0);
    assert_eq!(c.get_fees_accrued().0, 0);
    assert_eq!(near_sdk::test_utils::get_created_receipts().len(), 2); // refund + ledger callback
}

#[test]
fn the_link_key_claims_once_and_the_record_is_gone_before_any_transfer() {
    let mut c = fresh();
    open_link(&mut c, 2 * NEAR);
    as_link_key(KEY, "bridle.testnet");
    let _ = c.claim(acct("alice.testnet"));
    assert_eq!(c.get_key_balance(pk(KEY)).0, 0);
}

#[test]
#[should_panic(expected = "no open link")]
fn a_second_claim_with_the_same_key_panics() {
    let mut c = fresh();
    open_link(&mut c, 2 * NEAR);
    as_link_key(KEY, "bridle.testnet");
    let _ = c.claim(acct("alice.testnet"));
    let _ = c.claim(acct("alice.testnet"));
}

#[test]
#[should_panic(expected = "no open link")]
fn a_key_without_a_link_cannot_claim() {
    let mut c = fresh();
    open_link(&mut c, 2 * NEAR);
    as_link_key(OTHER, "bridle.testnet");
    let _ = c.claim(acct("alice.testnet"));
}

#[test]
#[should_panic(expected = "only a link key")]
fn another_account_cannot_call_claim_even_with_the_right_key_in_the_context() {
    let mut c = fresh();
    open_link(&mut c, 2 * NEAR);
    as_link_key(KEY, "mallory.testnet");
    let _ = c.claim(acct("mallory.testnet"));
}

#[test]
#[should_panic(expected = "top-level")]
fn a_link_cannot_create_a_top_level_account() {
    let mut c = fresh();
    open_link(&mut c, 2 * NEAR);
    as_link_key(KEY, "bridle.testnet");
    let _ = c.create_account_and_claim(acct("alice"), pk(OTHER));
}

#[test]
fn create_account_and_claim_consumes_the_link() {
    let mut c = fresh();
    open_link(&mut c, 2 * NEAR);
    as_link_key(KEY, "bridle.testnet");
    let _ = c.create_account_and_claim(acct("alice.testnet"), pk(OTHER));
    assert_eq!(c.get_key_balance(pk(KEY)).0, 0);
}

#[test]
fn a_failed_payout_puts_the_link_back() {
    let mut c = fresh();
    open_link(&mut c, 2 * NEAR);
    let amount = c.get_key_balance(pk(KEY));
    as_link_key(KEY, "bridle.testnet");
    let _ = c.claim(acct("ghost.testnet"));
    assert_eq!(c.get_key_balance(pk(KEY)).0, 0);
    ctx("bridle.testnet", 0, T0);
    c.on_claimed(pk(KEY), ClaimLink { sender: acct("sender.testnet"), amount }, Err(PromiseError::Failed));
    assert_eq!(c.get_key_balance(pk(KEY)), amount);
}

#[test]
fn a_successful_payout_leaves_the_link_closed() {
    let mut c = fresh();
    ctx("bridle.testnet", 0, T0);
    c.on_claimed(pk(KEY), ClaimLink { sender: acct("sender.testnet"), amount: U128(NEAR) }, Ok(()));
    assert_eq!(c.get_key_balance(pk(KEY)).0, 0);
}

#[test]
fn only_the_sender_can_cancel_and_cancelling_closes_the_link() {
    let mut c = fresh();
    open_link(&mut c, 2 * NEAR);
    ctx("sender.testnet", 0, T0);
    let _ = c.cancel_claim(pk(KEY));
    assert_eq!(c.get_key_balance(pk(KEY)).0, 0);
}

#[test]
#[should_panic(expected = "only the sender")]
fn someone_else_cannot_cancel() {
    let mut c = fresh();
    open_link(&mut c, 2 * NEAR);
    ctx("mallory.testnet", 0, T0);
    let _ = c.cancel_claim(pk(KEY));
}

#[test]
#[should_panic(expected = "no open link")]
fn a_cancelled_link_cannot_be_claimed() {
    let mut c = fresh();
    open_link(&mut c, 2 * NEAR);
    ctx("sender.testnet", 0, T0);
    let _ = c.cancel_claim(pk(KEY));
    as_link_key(KEY, "bridle.testnet");
    let _ = c.claim(acct("alice.testnet"));
}
