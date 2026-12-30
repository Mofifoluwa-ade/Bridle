//! Lower limits bind at once, including on payments that are already held.
use super::*;

fn update(c: &mut Bridle, id: u64, per: u128, day: u128, th: u128, window: u64, ts: u64) {
    ctx("owner.testnet", 0, ts);
    c.update_limits(id, U128(per), U128(day), U128(th), window);
}

fn limits(c: &Bridle, id: u64) -> (u128, u128, u128, u64) {
    let m = c.get_mandate(id).unwrap();
    (m.per_tx_cap.0, m.daily_cap.0, m.cooling_threshold.0, m.challenge_window_s)
}

#[test]
fn mixed_update_lowers_caps_now_and_queues_the_shorter_window() {
    let (mut c, id) = setup(); // 25M, 50M, 20M, 600s
    update(&mut c, id, 10_000_000, 30_000_000, 5_000_000, 599, T0);
    assert_eq!(limits(&c, id), (10_000_000, 30_000_000, 5_000_000, 600));
    ctx("anyone.testnet", 0, T0 + 600 * SEC_NS);
    c.apply_pending_limits(id);
    assert_eq!(limits(&c, id), (10_000_000, 30_000_000, 5_000_000, 599));
}

#[test]
fn mixed_update_lengthens_window_now_and_queues_the_higher_cap() {
    let (mut c, id) = setup();
    update(&mut c, id, 40_000_000, 40_000_000, 20_000_000, 900, T0);
    assert_eq!(limits(&c, id), (25_000_000, 40_000_000, 20_000_000, 900));
    ctx("anyone.testnet", 0, T0 + 600 * SEC_NS);
    c.apply_pending_limits(id);
    assert_eq!(limits(&c, id), (40_000_000, 40_000_000, 20_000_000, 900));
}

#[test]
fn a_due_loosening_is_applied_before_the_next_change_is_compared() {
    let (mut c, id) = setup();
    update(&mut c, id, 40_000_000, 80_000_000, 20_000_000, 600, T0);
    // Due, but nobody called apply_pending_limits. 30M is a cut from 40M, not a raise from 25M.
    update(&mut c, id, 30_000_000, 80_000_000, 20_000_000, 600, T0 + 601 * SEC_NS);
    assert_eq!(limits(&c, id), (30_000_000, 80_000_000, 20_000_000, 600));
    assert!(c.get_mandate(id).unwrap().pending_limits.is_none());
}

#[test]
#[should_panic(expected = "payment is over the rule's current per-payment cap")]
fn held_payment_over_the_lowered_cap_does_not_clear() {
    let (mut c, id) = setup();
    let p = propose(&mut c, id, 24_000_000, ADDR, T0);
    update(&mut c, id, 10_000_000, 30_000_000, 5_000_000, 600, T0);
    ctx("anyone.testnet", 0, T0 + 600 * SEC_NS);
    c.execute(p.id);
}

#[test]
#[should_panic(expected = "payment is over the rule's current per-payment cap")]
fn ready_payment_over_the_lowered_cap_does_not_clear() {
    let (mut c, id) = setup();
    let p = propose(&mut c, id, 18_000_000, ADDR, T0);
    assert_eq!(p.status, ProposalStatus::Ready);
    update(&mut c, id, 10_000_000, 30_000_000, 5_000_000, 600, T0);
    ctx("anyone.testnet", 0, T0);
    c.execute(p.id);
}

#[test]
fn owner_can_still_approve_a_payment_over_the_lowered_cap() {
    let (mut c, id) = setup();
    let p = propose(&mut c, id, 24_000_000, ADDR, T0);
    update(&mut c, id, 10_000_000, 30_000_000, 5_000_000, 600, T0);
    ctx("owner.testnet", 0, T0);
    c.execute(p.id);
    assert_eq!(c.get_proposal(p.id).unwrap().status, ProposalStatus::Signing);
}

#[test]
fn held_payment_within_the_lowered_cap_still_clears() {
    let (mut c, id) = setup();
    let p = propose(&mut c, id, 24_000_000, ADDR, T0);
    update(&mut c, id, 24_000_000, 30_000_000, 5_000_000, 600, T0);
    ctx("anyone.testnet", 0, T0 + 600 * SEC_NS);
    c.execute(p.id);
    assert_eq!(c.get_proposal(p.id).unwrap().status, ProposalStatus::Signing);
}

#[test]
fn execute_uses_a_raised_cap_that_is_already_due() {
    let (mut c, id) = setup();
    let p = propose(&mut c, id, 24_000_000, ADDR, T0);
    update(&mut c, id, 10_000_000, 30_000_000, 5_000_000, 600, T0);
    update(&mut c, id, 25_000_000, 50_000_000, 20_000_000, 600, T0);
    ctx("anyone.testnet", 0, T0 + 600 * SEC_NS);
    c.execute(p.id);
    assert_eq!(c.get_proposal(p.id).unwrap().status, ProposalStatus::Signing);
}
