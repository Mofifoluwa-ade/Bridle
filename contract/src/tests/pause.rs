//! Emergency pause: who can pause and resume, what stops, and what owners can still do.
use super::*;

fn ctx_contract() {
    testing_env!(VMContextBuilder::new()
        .predecessor_account_id(acct("bridle.testnet"))
        .current_account_id(acct("bridle.testnet"))
        .block_timestamp(T0)
        .build());
}

fn paused_setup() -> (Bridle, u64) {
    let (mut c, id) = setup();
    ctx_contract();
    c.pause("incident".into());
    assert!(c.is_paused());
    (c, id)
}

#[test]
fn not_paused_by_default() {
    let (c, _id) = setup();
    assert!(!c.is_paused());
}

#[test]
fn executor_can_pause_but_not_resume() {
    let (mut c, _id) = setup();
    ctx("exec.testnet", 0, T0);
    c.pause("monitor tripped".into());
    assert!(c.is_paused());
}

#[test]
#[should_panic(expected = "only the contract account can resume")]
fn executor_cannot_resume() {
    let (mut c, _id) = setup();
    ctx("exec.testnet", 0, T0);
    c.pause("x".into());
    c.unpause();
}

#[test]
#[should_panic(expected = "only the contract account or the executor can pause")]
fn strangers_cannot_pause() {
    let (mut c, _id) = setup();
    ctx("owner.testnet", 0, T0);
    c.pause("x".into());
}

#[test]
fn contract_account_resumes_and_payments_flow_again() {
    let (mut c, id) = paused_setup();
    ctx_contract();
    c.unpause();
    assert!(!c.is_paused());
    let p = propose(&mut c, id, 18_000_000, ADDR, T0);
    assert_eq!(p.status, ProposalStatus::Ready);
}

#[test]
#[should_panic(expected = "Bridle is paused")]
fn paused_blocks_proposals() {
    let (mut c, id) = paused_setup();
    propose(&mut c, id, 18_000_000, ADDR, T0);
}

#[test]
#[should_panic(expected = "Bridle is paused")]
fn paused_blocks_execution_of_a_ready_payment() {
    let (mut c, id) = setup();
    let p = propose(&mut c, id, 18_000_000, ADDR, T0);
    ctx_contract();
    c.pause("x".into());
    ctx("anyone.testnet", 0, T0);
    c.execute(p.id);
}

#[test]
#[should_panic(expected = "Bridle is paused")]
fn paused_blocks_signing_an_agent_payment() {
    let (mut c, id) = setup();
    let p = propose(&mut c, id, 18_000_000, ADDR, T0);
    ctx("anyone.testnet", 0, T0);
    c.execute(p.id);
    ctx_contract();
    c.pause("x".into());
    ctx("exec.testnet", 1, T0);
    let _ = c.request_signature(p.id, 0, U128(2_000_000), U128(1_000_000), 100_000);
}

#[test]
#[should_panic(expected = "Bridle is paused")]
fn paused_blocks_new_rules() {
    let (mut c, _id) = paused_setup();
    ctx("owner.testnet", NEAR / 5, T0);
    c.create_mandate(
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
}

#[test]
#[should_panic(expected = "Bridle is paused")]
fn paused_blocks_funding() {
    let (mut c, id) = paused_setup();
    ctx("owner.testnet", NEAR, T0);
    c.fund_mandate(id);
}

#[test]
fn owner_can_still_revoke_and_withdraw_while_paused() {
    let (mut c, id) = paused_setup();
    ctx("owner.testnet", 0, T0);
    c.revoke(id);
    assert_eq!(c.get_mandate(id).unwrap().state, MandateState::Revoked);
    // Owner withdrawal from the rule's Base address is still signed while paused.
    ctx("owner.testnet", 0, T0);
    let w = c.owner_withdraw_base(id, U128(1_000_000), ADDR.into());
    ctx("exec.testnet", 1, T0);
    let _ = c.request_signature(w.id, 0, U128(2_000_000), U128(1_000_000), 100_000);
    assert_eq!(c.get_signing(w.id).unwrap().state, SigningState::Requested);
}

#[test]
#[should_panic(expected = "already paused")]
fn pausing_twice_is_refused() {
    let (mut c, _id) = paused_setup();
    ctx_contract();
    c.pause("again".into());
}
