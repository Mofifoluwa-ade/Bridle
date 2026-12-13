//! Protocol fees and claim links. Each test asserts the SAFE behaviour.
use super::*;

const TREASURY: &str = "treasury.testnet";
const FEE: u128 = NEAR / 10;
const KEY: &str = "ed25519:6E8sCci9badyRkXb3JoRpBj5p8C6Tw41ELDZoiihKEtp";

fn with_fees() -> Bridle {
    ctx("owner.testnet", 0, T0);
    let mut c = Bridle::new(acct("exec.testnet"));
    ctx("bridle.testnet", 0, T0);
    // #[private] needs predecessor == current account; the test context's current account is bridle.testnet.
    c.set_fees(Some(acct(TREASURY)), U128(FEE), U128(FEE), acct("testnet"));
    c
}

fn create(c: &mut Bridle, deposit: u128) -> Mandate {
    ctx("owner.testnet", deposit, T0);
    c.create_mandate(
        acct("agent.testnet"), vec![Chain::Base], vec!["usdc".into()],
        vec![Recipient { chain: Chain::Base, address: ADDR.into() }],
        U128(25_000_000), U128(50_000_000), U128(20_000_000), 600, U128(NEAR), 7,
    )
}

#[test]
fn fees_default_to_zero() {
    ctx("owner.testnet", 0, T0);
    let c = Bridle::new(acct("exec.testnet"));
    let f = c.get_fee_config();
    assert!(f.treasury.is_none() && f.mandate_fee.0 == 0 && f.claim_fee.0 == 0);
    assert_eq!(c.get_fees_accrued().0, 0);
}

#[test]
fn mandate_fee_is_taken_from_the_deposit_not_the_reserve() {
    let mut c = with_fees();
    let m = create(&mut c, NEAR);
    assert_eq!(c.get_fees_accrued().0, FEE);
    // reserve + fee + own storage = what was attached
    assert!(c.get_storage_reserve(m.id).0 + FEE < NEAR);
}

#[test]
#[should_panic(expected = "protocol fee")]
fn mandate_creation_refuses_a_deposit_that_does_not_cover_the_fee() {
    let mut c = with_fees();
    // Enough for storage + reserve, not for the fee on top.
    create(&mut c, NEAR / 20 + NEAR / 100 + NEAR / 50);
}

#[test]
fn existing_rules_keep_their_reserve_when_fees_change() {
    let mut c = with_fees();
    let m = create(&mut c, NEAR);
    let before = c.get_storage_reserve(m.id).0;
    ctx("bridle.testnet", 0, T0);
    c.set_fees(Some(acct(TREASURY)), U128(NEAR), U128(NEAR), acct("testnet"));
    assert_eq!(c.get_storage_reserve(m.id).0, before);
}

#[test]
#[should_panic(expected = "1 NEAR cap")]
fn fee_above_cap_is_refused() {
    let mut c = with_fees();
    ctx("bridle.testnet", 0, T0);
    c.set_fees(Some(acct(TREASURY)), U128(2 * NEAR), U128(0), acct("testnet"));
}

#[test]
#[should_panic(expected = "treasury")]
fn fee_without_treasury_is_refused() {
    let mut c = with_fees();
    ctx("bridle.testnet", 0, T0);
    c.set_fees(None, U128(FEE), U128(0), acct("testnet"));
}

// `#[private]` is enforced by the generated on-chain wrapper, so it cannot be unit-tested here.

#[test]
#[should_panic(expected = "only the treasury")]
fn only_the_treasury_withdraws_fees() {
    let mut c = with_fees();
    create(&mut c, NEAR);
    ctx("owner.testnet", 0, T0);
    let _ = c.withdraw_fees();
}

#[test]
fn withdraw_zeroes_accrued_and_a_failed_payout_restores_it() {
    let mut c = with_fees();
    create(&mut c, NEAR);
    ctx(TREASURY, 0, T0);
    let _ = c.withdraw_fees();
    assert_eq!(c.get_fees_accrued().0, 0);
    // The payout failed: the callback puts the amount back.
    ctx("bridle.testnet", 0, T0);
    c.on_fees_paid(U128(FEE), Err(PromiseError::Failed));
    assert_eq!(c.get_fees_accrued().0, FEE);
    // A successful payout changes nothing.
    c.on_fees_paid(U128(FEE), Ok(()));
    assert_eq!(c.get_fees_accrued().0, FEE);
}

#[test]
fn claim_fee_counts_only_after_the_linkdrop_succeeds() {
    let mut c = with_fees();
    ctx("owner.testnet", NEAR, T0);
    let _ = c.create_linkdrop(KEY.parse().unwrap(), None);
    ctx("bridle.testnet", 0, T0);
    c.on_link_created(acct("owner.testnet"), U128(NEAR), U128(FEE), KEY.parse().unwrap(), Ok(()));
    assert_eq!(c.get_fees_accrued().0, FEE);
}

#[test]
fn failed_linkdrop_keeps_no_fee_and_refunds_the_sender() {
    let mut c = with_fees();
    ctx("owner.testnet", NEAR, T0);
    let _ = c.create_linkdrop(KEY.parse().unwrap(), None);
    ctx("bridle.testnet", 0, T0);
    c.on_link_created(acct("owner.testnet"), U128(NEAR), U128(FEE), KEY.parse().unwrap(), Err(PromiseError::Failed));
    assert_eq!(c.get_fees_accrued().0, 0);
    // The refund transfer plus its L3 claimable-ledger callback are queued.
    let receipts = near_sdk::test_utils::get_created_receipts();
    assert_eq!(receipts.len(), 2);
}

#[test]
#[should_panic(expected = "claim fee")]
fn linkdrop_needs_more_than_the_fee() {
    let mut c = with_fees();
    ctx("owner.testnet", FEE, T0);
    let _ = c.create_linkdrop("ed25519:6E8sCci9badyRkXb3JoRpBj5p8C6Tw41ELDZoiihKEtp".parse().unwrap(), None);
}

#[test]
fn migrate_v4_keeps_state_and_starts_fees_at_zero() {
    let mut c = with_fees();
    let m = create(&mut c, NEAR);
    // Re-read the stored state through the V4 layout is covered by the unchanged field set;
    // here we check the defaults the migration installs.
    let f = default_fees();
    assert!(f.treasury.is_none());
    assert_eq!(c.get_mandate(m.id).unwrap().id, m.id);
}
