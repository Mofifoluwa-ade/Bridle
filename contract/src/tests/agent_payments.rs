//! Agent-to-agent routing remains subordinate to the payer's mandate.
use super::*;

const RECEIVER: &str = "receiver.testnet";
const DEST: &str = "0x2222222222222222222222222222222222222222";
const HOP: &str = "0x3333333333333333333333333333333333333333";

fn register_receiver(c: &mut Bridle, address: &str) -> u64 {
    ctx("owner.testnet", NEAR / 5, T0);
    let receiver_rule = c.create_mandate(
        acct(RECEIVER), vec![Chain::Base], vec!["USDC".into()],
        vec![Recipient { chain: Chain::Base, address: address.into() }],
        U128(25_000_000), U128(50_000_000), U128(20_000_000), 600, U128(NEAR), 30,
    );
    c.register_agent_recipient(receiver_rule.id, Chain::Base, address.into());
    receiver_rule.id
}

fn a2a(c: &mut Bridle, mandate: u64, receiver: &str, amount: u128, purpose: &str, ts: u64) -> Proposal {
    ctx("agent.testnet", 0, ts);
    c.propose_agent_payment(mandate, acct(receiver), Chain::Base, "USDC".into(), U128(amount), purpose.into())
}

#[test]
fn authorized_payment_is_attributed_and_purpose_is_recorded() {
    let (mut c, payer_rule) = setup();
    register_receiver(&mut c, ADDR);
    let p = a2a(&mut c, payer_rule, RECEIVER, 5_000_000, "completed data review", T0);
    assert_eq!(p.status, ProposalStatus::Ready);
    assert_eq!(p.recipient, ADDR);
    assert_eq!(c.get_agent_payment_details(p.id), Some(AgentPaymentDetails {
        originating_agent: acct("agent.testnet"), recipient_agent: acct(RECEIVER),
        purpose: "completed data review".into(),
    }));
}

#[test]
fn an_unregistered_agent_is_recorded_as_a_blocked_attempt() {
    let (mut c, id) = setup();
    let p = a2a(&mut c, id, RECEIVER, 5_000_000, "work", T0);
    assert_eq!(p.status, ProposalStatus::Rejected);
    assert_eq!(p.reason.as_deref(), Some("Recipient is not on the allowlist"));
}

#[test]
fn revoking_the_receiving_agents_registration_mandate_disables_resolution() {
    let (mut c, payer_rule) = setup();
    let receiver_rule = register_receiver(&mut c, ADDR);
    ctx("owner.testnet", 0, T0);
    c.revoke(receiver_rule);
    assert!(c.get_agent_recipient(acct(RECEIVER), Chain::Base).is_none());
    ctx("agent.testnet", 0, T0);
    let p = c.propose_agent_payment(payer_rule, acct(RECEIVER), Chain::Base, "USDC".into(), U128(1), "work".into());
    assert_eq!(p.status, ProposalStatus::Rejected);
    assert_eq!(p.reason.as_deref(), Some("Recipient is not on the allowlist"));
}

#[test]
#[should_panic(expected = "only the mandate owner can register")]
fn the_receiving_agent_cannot_change_its_owner_registered_destination() {
    let (mut c, _) = setup();
    ctx("owner.testnet", NEAR / 5, T0);
    let receiver_rule = c.create_mandate(
        acct(RECEIVER), vec![Chain::Base], vec!["USDC".into()],
        vec![Recipient { chain: Chain::Base, address: DEST.into() }],
        U128(25_000_000), U128(50_000_000), U128(20_000_000), 600, U128(NEAR), 30,
    );
    ctx(RECEIVER, 0, T0);
    c.register_agent_recipient(receiver_rule.id, Chain::Base, DEST.into());
}

#[test]
fn registered_address_still_has_to_be_on_payers_allowlist() {
    let (mut c, id) = setup();
    register_receiver(&mut c, DEST);
    let p = a2a(&mut c, id, RECEIVER, 5_000_000, "work", T0);
    assert_eq!(p.status, ProposalStatus::Rejected);
    assert_eq!(p.reason.as_deref(), Some("Recipient is not on the allowlist"));
}

#[test]
fn per_payment_and_daily_limits_still_block_agent_payments() {
    let (mut c, id) = setup();
    register_receiver(&mut c, ADDR);
    assert_eq!(a2a(&mut c, id, RECEIVER, 25_000_001, "over per tx", T0).reason.as_deref(), Some("Over the per-payment cap"));
    let _ = a2a(&mut c, id, RECEIVER, 20_000_000, "first", T0);
    let _ = a2a(&mut c, id, RECEIVER, 20_000_000, "second", T0);
    assert_eq!(a2a(&mut c, id, RECEIVER, 15_000_000, "over daily", T0).reason.as_deref(), Some("Over the daily cap"));
}

#[test]
fn review_threshold_and_challenge_window_still_apply() {
    let (mut c, id) = setup();
    register_receiver(&mut c, ADDR);
    let p = a2a(&mut c, id, RECEIVER, 21_000_000, "large delivery", T0);
    assert_eq!(p.status, ProposalStatus::Waiting);
    assert_eq!(p.executable_at.0, T0 + 600 * SEC_NS);
}

#[test]
fn revoked_and_expired_payer_mandates_reject_a2a_proposals() {
    let (mut c, id) = setup();
    register_receiver(&mut c, ADDR);
    ctx("owner.testnet", 0, T0);
    c.revoke(id);
    assert_eq!(a2a(&mut c, id, RECEIVER, 5_000_000, "revoked", T0).reason.as_deref(), Some("The mandate is revoked"));
    let (mut c, id) = setup();
    register_receiver(&mut c, ADDR);
    let now = T0 + 8 * DAY_NS;
    assert_eq!(a2a(&mut c, id, RECEIVER, 5_000_000, "expired", now).reason.as_deref(), Some("The mandate has expired"));
}

#[test]
fn identity_resolution_does_not_route_through_an_intermediary() {
    let (mut c, id) = setup();
    register_receiver(&mut c, HOP);
    let p = a2a(&mut c, id, RECEIVER, 5_000_000, "work", T0);
    assert_eq!(p.status, ProposalStatus::Rejected);
    assert_eq!(p.recipient, HOP);
    assert_eq!(p.reason.as_deref(), Some("Recipient is not on the allowlist"));
}

#[test]
#[should_panic(expected = "only the mandate's agent can propose")]
fn receiving_identity_does_not_inherit_payer_authority() {
    let (mut c, id) = setup();
    register_receiver(&mut c, ADDR);
    ctx(RECEIVER, 0, T0);
    let _ = c.propose_agent_payment(id, acct(RECEIVER), Chain::Base, "USDC".into(), U128(1), "try spending".into());
}

#[test]
#[should_panic(expected = "current per-payment cap")]
fn a_lowered_limit_also_binds_to_an_accepted_agent_payment() {
    let (mut c, id) = setup();
    register_receiver(&mut c, ADDR);
    let p = a2a(&mut c, id, RECEIVER, 21_000_000, "accepted before limit change", T0);
    ctx("owner.testnet", 0, T0);
    c.update_limits(id, U128(20_000_000), U128(50_000_000), U128(20_000_000), 600);
    ctx("anyone.testnet", 0, T0 + 600 * SEC_NS);
    c.execute(p.id);
}

#[test]
fn an_due_limit_change_is_applied_before_an_agent_payment_executes() {
    let (mut c, id) = setup();
    register_receiver(&mut c, ADDR);
    let p = a2a(&mut c, id, RECEIVER, 21_000_000, "accepted before limit change", T0);
    ctx("owner.testnet", 0, T0);
    c.update_limits(id, U128(20_000_000), U128(50_000_000), U128(20_000_000), 600);
    c.update_limits(id, U128(25_000_000), U128(50_000_000), U128(20_000_000), 600);
    ctx("anyone.testnet", 0, T0 + 600 * SEC_NS);
    c.execute(p.id);
    assert_eq!(c.get_proposal(p.id).unwrap().status, ProposalStatus::Signing);
}

#[test]
#[should_panic(expected = "current daily cap")]
fn a_lowered_daily_limit_blocks_already_accepted_agent_payments_for_non_owners() {
    let (mut c, id) = setup();
    register_receiver(&mut c, ADDR);
    let p = a2a(&mut c, id, RECEIVER, 15_000_000, "first", T0);
    let _ = a2a(&mut c, id, RECEIVER, 15_000_000, "second", T0);
    ctx("owner.testnet", 0, T0);
    c.update_limits(id, U128(25_000_000), U128(25_000_000), U128(20_000_000), 600);
    ctx("anyone.testnet", 0, T0);
    c.execute(p.id);
}

#[test]
fn owner_can_approve_a_previously_accepted_payment_after_daily_limit_tightens() {
    let (mut c, id) = setup();
    register_receiver(&mut c, ADDR);
    let p = a2a(&mut c, id, RECEIVER, 15_000_000, "first", T0);
    let _ = a2a(&mut c, id, RECEIVER, 15_000_000, "second", T0);
    ctx("owner.testnet", 0, T0);
    c.update_limits(id, U128(25_000_000), U128(25_000_000), U128(20_000_000), 600);
    c.execute(p.id);
    assert_eq!(c.get_proposal(p.id).unwrap().status, ProposalStatus::Signing);
}
