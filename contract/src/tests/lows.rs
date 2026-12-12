//! Regression tests for audit Lows L3, L6, L7, L8. Each asserts the SAFE behaviour.
use super::*;

// ── L3: failed payout transfers credit a claimable ledger ──

#[test]
fn l3_failed_payout_is_claimable_and_claim_zeroes_first() {
    let (mut c, _id) = setup();
    ctx("bridle.testnet", 0, T0);
    c.on_payout_done(acct("watcher.testnet"), U128(NEAR / 10), Err(PromiseError::Failed));
    assert_eq!(c.get_claimable(acct("watcher.testnet")).0, NEAR / 10);
    // A successful payout credits nothing.
    c.on_payout_done(acct("watcher.testnet"), U128(NEAR / 10), Ok(()));
    assert_eq!(c.get_claimable(acct("watcher.testnet")).0, NEAR / 10);
    ctx("watcher.testnet", 0, T0);
    let _ = c.claim_payout();
    assert_eq!(c.get_claimable(acct("watcher.testnet")).0, 0);
    // If that claim transfer also fails, the callback re-credits it.
    ctx("bridle.testnet", 0, T0);
    c.on_payout_done(acct("watcher.testnet"), U128(NEAR / 10), Err(PromiseError::Failed));
    assert_eq!(c.get_claimable(acct("watcher.testnet")).0, NEAR / 10);
}

#[test]
#[should_panic(expected = "nothing to claim")]
fn l3_claim_with_no_balance_refused() {
    let (mut c, _id) = setup();
    ctx("nobody.testnet", 0, T0);
    let _ = c.claim_payout();
}

// ── L6: indexes serve the list views; flag storage is charged saturating ──

#[test]
fn l6_list_views_use_indexes_and_stay_newest_first() {
    let (mut c, id) = setup();
    let a = propose(&mut c, id, 1_000_000, ADDR, T0);
    let b = propose(&mut c, id, 2_000_000, ADDR, T0);
    let by_mandate = c.list_proposals(Some(id), 0, 10);
    assert_eq!(by_mandate.iter().map(|p| p.id).collect::<Vec<_>>(), vec![b.id, a.id]);
    assert_eq!(c.list_proposals(Some(id), 1, 1)[0].id, a.id);
    assert_eq!(c.list_proposals(None, 0, 1)[0].id, b.id);
    assert!(c.list_proposals(Some(999), 0, 10).is_empty());
    assert_eq!(c.list_mandates_for(acct("owner.testnet"), 0, 10).len(), 1);
    assert_eq!(c.list_mandates_for(acct("agent.testnet"), 0, 10).len(), 1);
    assert!(c.list_mandates_for(acct("stranger.testnet"), 0, 10).is_empty());
}

#[test]
fn l6_flag_charges_reserve_but_never_blocks_on_empty_reserve() {
    let (mut c, id) = setup();
    let p = propose(&mut c, id, 24_000_000, ADDR, T0); // Waiting (over threshold)
    let before = c.get_storage_reserve(id).0;
    ctx("watcher.testnet", NEAR / 10, T0);
    c.flag(p.id, "looks wrong".into());
    assert!(c.get_storage_reserve(id).0 < before, "flag storage was not charged");
    // Drain the reserve; a second flag must still go through.
    let q = propose(&mut c, id, 24_000_000, ADDR, T0);
    c.reserve.insert(id, 0);
    ctx("watcher.testnet", NEAR / 10, T0);
    c.flag(q.id, "also wrong".into());
    assert_eq!(c.get_proposal(q.id).unwrap().status, ProposalStatus::Flagged);
}

// ── L7: expiry grace for proposals created before expiry ──

#[test]
fn l7_waiting_proposal_whose_window_ends_after_expiry_can_execute() {
    let (mut c, id) = setup(); // 7-day mandate, 600s window
    let expiry = T0 + 7 * DAY_NS;
    // Proposed 60s before expiry, over threshold: window ends 540s after expiry.
    let p = propose(&mut c, id, 24_000_000, ADDR, expiry - 60 * SEC_NS);
    assert_eq!(p.status, ProposalStatus::Waiting);
    ctx("anyone.testnet", 0, expiry + 600 * SEC_NS);
    c.execute(p.id);
    assert_eq!(c.get_proposal(p.id).unwrap().status, ProposalStatus::Signing);
    // And it can still be signed shortly after expiry.
    ctx("exec.testnet", 0, expiry + 900 * SEC_NS);
    let _ = c.request_signature(p.id, 0, U128(1_000_000_000), U128(1), 100_000);
}

#[test]
fn l7_grace_is_bounded_and_post_expiry_proposals_never_execute() {
    let (mut c, id) = setup();
    let expiry = T0 + 7 * DAY_NS;
    let p = propose(&mut c, id, 18_000_000, ADDR, T0); // Ready
    ctx("anyone.testnet", 0, expiry + EXECUTION_GRACE_NS + 7200 * SEC_NS);
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| c.execute(p.id)));
    assert!(r.is_err(), "execute long after expiry was allowed");
}

// ── L8: mandate shape bounds and duplicates ──

fn create(c: &mut Bridle, chains: Vec<Chain>, assets: Vec<String>, allow: Vec<Recipient>) -> Mandate {
    ctx("owner.testnet", NEAR / 5, T0);
    c.create_mandate(
        acct("agent.testnet"), chains, assets, allow,
        U128(25_000_000), U128(50_000_000), U128(20_000_000), 600, U128(NEAR), 7,
    )
}

#[test]
fn l8_duplicate_chain_asset_and_allowlist_rejected() {
    let (mut c, _id) = setup();
    let allow = vec![Recipient { chain: Chain::Base, address: ADDR.into() }];
    for (chains, assets, allow) in [
        (vec![Chain::Base, Chain::Base], vec!["USDC".into()], allow.clone()),
        (vec![Chain::Base], vec!["USDC".into(), "usdc".into()], allow.clone()),
        (vec![Chain::Base], vec!["USDC".into()], vec![allow[0].clone(), allow[0].clone()]),
    ] {
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| create(&mut c, chains, assets, allow)));
        assert!(r.is_err(), "duplicate mandate shape was accepted");
    }
}

#[test]
fn l8_asset_count_bounded() {
    let (mut c, _id) = setup();
    let many: Vec<String> = (0..9).map(|i| format!("A{}", i)).collect();
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        create(&mut c, vec![Chain::Base], many, vec![])
    }));
    assert!(r.is_err(), "9 assets were accepted");
}
