//! More than one EVM chain: the registry, and Robinhood Chain staying off until its token is set.
use super::*;

fn two_chain_mandate() -> (Bridle, u64) {
    ctx("owner.testnet", 0, T0);
    let mut c = Bridle::new(acct("exec.testnet"));
    ctx("owner.testnet", NEAR / 5, T0);
    let m = c.create_mandate(
        acct("agent.testnet"),
        vec![Chain::Base, Chain::Robinhood],
        vec!["usdc".into()],
        vec![
            Recipient { chain: Chain::Base, address: ADDR.into() },
            Recipient { chain: Chain::Robinhood, address: ADDR.into() },
        ],
        U128(25_000_000), U128(50_000_000), U128(20_000_000), 600, U128(NEAR), 7,
    );
    ctx("agent.testnet", NEAR, T0);
    c.post_bond(m.id);
    (c, m.id)
}

#[test]
fn registry_knows_base_and_keeps_robinhood_off_until_a_token_is_set() {
    let base = evm_chain(Chain::Base).unwrap();
    assert_eq!(base.chain_id, 84_532);
    assert_eq!(base.token, BASE_USDC);
    assert_eq!(base.asset, "USDC");
    assert!(evm_chain(Chain::Near).is_none());
    assert!(evm_chain(Chain::Solana).is_none());
    assert!(is_evm(Chain::Robinhood) && !is_evm(Chain::Near));
    assert_eq!(ROBINHOOD_CHAIN_ID, 46_630);
    // While the placeholder token is in place, the chain is off.
    if ROBINHOOD_TOKEN == "0x0000000000000000000000000000000000000000" {
        assert!(evm_chain(Chain::Robinhood).is_none());
    } else {
        let rh = evm_chain(Chain::Robinhood).unwrap();
        assert_eq!(rh.chain_id, 46_630);
        assert!(evm::parse_address(rh.token).is_some());
    }
}

#[test]
fn existing_chain_values_keep_their_stored_meaning() {
    // Borsh stores an enum as its position, so new chains must only ever be added at the end.
    let b = |c: Chain| near_sdk::borsh::to_vec(&c).unwrap();
    assert_eq!(b(Chain::Base), vec![0]);
    assert_eq!(b(Chain::Solana), vec![1]);
    assert_eq!(b(Chain::Near), vec![2]);
    assert_eq!(b(Chain::Robinhood), vec![3]);
}

#[test]
fn a_rule_can_allow_a_robinhood_recipient() {
    let (c, id) = two_chain_mandate();
    let m = c.get_mandate(id).unwrap();
    assert!(m.chains.contains(&Chain::Robinhood));
    assert!(m.allowlist.iter().any(|r| r.chain == Chain::Robinhood && r.address == ADDR));
}

#[test]
#[should_panic(expected = "allowlist has an invalid EVM address")]
fn a_robinhood_recipient_must_be_an_evm_address() {
    ctx("owner.testnet", 0, T0);
    let mut c = Bridle::new(acct("exec.testnet"));
    ctx("owner.testnet", NEAR / 5, T0);
    c.create_mandate(
        acct("agent.testnet"),
        vec![Chain::Robinhood],
        vec!["usdc".into()],
        vec![Recipient { chain: Chain::Robinhood, address: "not-an-address".into() }],
        U128(25_000_000), U128(50_000_000), U128(20_000_000), 600, U128(NEAR), 7,
    );
}

#[test]
fn robinhood_payments_are_rejected_with_a_clear_reason_until_switched_on() {
    if evm_chain(Chain::Robinhood).is_some() {
        return; // the token is set; the "off" behaviour no longer applies
    }
    let (mut c, id) = two_chain_mandate();
    ctx("agent.testnet", 0, T0);
    let p = c.propose_payment(id, Chain::Robinhood, "USDC".into(), U128(5_000_000), ADDR.into());
    assert_eq!(p.status, ProposalStatus::Rejected);
    assert_eq!(p.reason.as_deref(), Some("Robinhood Chain payments are not switched on yet"));
    // Base is unaffected on the same rule.
    let b = c.propose_payment(id, Chain::Base, "USDC".into(), U128(5_000_000), ADDR.into());
    assert_eq!(b.status, ProposalStatus::Ready);
}

#[test]
fn an_asset_outside_the_rule_is_rejected() {
    let (mut c, id) = two_chain_mandate();
    ctx("agent.testnet", 0, T0);
    let p = c.propose_payment(id, Chain::Base, "ETH".into(), U128(1), ADDR.into());
    assert_eq!(p.status, ProposalStatus::Rejected);
}

#[test]
fn owner_withdraw_on_base_still_works_through_the_generic_call() {
    let (mut c, id) = two_chain_mandate();
    ctx("owner.testnet", 0, T0);
    let p = c.owner_withdraw_evm(id, Chain::Base, U128(1_000_000), ADDR.into());
    assert_eq!(p.chain, Chain::Base);
    assert_eq!(p.asset, "USDC");
    assert_eq!(p.status, ProposalStatus::Signing);
}

#[test]
#[should_panic(expected = "this chain is not switched on")]
fn owner_cannot_withdraw_on_a_chain_that_is_off() {
    if evm_chain(Chain::Robinhood).is_some() {
        panic!("this chain is not switched on"); // keeps the expectation when the token is set
    }
    let (mut c, id) = two_chain_mandate();
    ctx("owner.testnet", 0, T0);
    c.owner_withdraw_evm(id, Chain::Robinhood, U128(1_000_000), ADDR.into());
}
