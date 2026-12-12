//! More than one EVM chain: the registry and Robinhood Chain testnet (USDG).
use super::*;

fn two_chain_mandate() -> (Bridle, u64) {
    ctx("owner.testnet", 0, T0);
    let mut c = Bridle::new(acct("exec.testnet"));
    ctx("owner.testnet", NEAR / 5, T0);
    let m = c.create_mandate(
        acct("agent.testnet"),
        vec![Chain::Base, Chain::Robinhood],
        vec!["usdc".into(), "usdg".into()],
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
fn registry_knows_base_and_robinhood() {
    let base = evm_chain(Chain::Base).unwrap();
    assert_eq!(base.chain_id, 84_532);
    assert_eq!(base.token, BASE_USDC);
    assert_eq!(base.asset, "USDC");
    assert!(evm_chain(Chain::Near).is_none());
    assert!(evm_chain(Chain::Solana).is_none());
    assert!(is_evm(Chain::Robinhood) && !is_evm(Chain::Near));
    let rh = evm_chain(Chain::Robinhood).unwrap();
    assert_eq!(rh.chain_id, 46_630);
    assert_eq!(rh.token, ROBINHOOD_TOKEN);
    assert_eq!(rh.asset, "USDG");
    assert!(evm::parse_address(rh.token).is_some());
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
fn robinhood_payments_use_usdg_and_reject_usdc() {
    let (mut c, id) = two_chain_mandate();
    ctx("agent.testnet", 0, T0);
    let bad = c.propose_payment(id, Chain::Robinhood, "USDC".into(), U128(5_000_000), ADDR.into());
    assert_eq!(bad.status, ProposalStatus::Rejected);
    assert_eq!(bad.reason.as_deref(), Some("Robinhood payments support USDG only"));

    let ok = c.propose_payment(id, Chain::Robinhood, "USDG".into(), U128(5_000_000), ADDR.into());
    assert_eq!(ok.status, ProposalStatus::Ready);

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
fn owner_withdraw_on_base_and_robinhood_work_through_the_generic_call() {
    let (mut c, id) = two_chain_mandate();
    ctx("owner.testnet", 0, T0);
    let base = c.owner_withdraw_evm(id, Chain::Base, U128(1_000_000), ADDR.into());
    assert_eq!(base.chain, Chain::Base);
    assert_eq!(base.asset, "USDC");
    assert_eq!(base.status, ProposalStatus::Signing);

    let rh = c.owner_withdraw_evm(id, Chain::Robinhood, U128(1_000_000), ADDR.into());
    assert_eq!(rh.chain, Chain::Robinhood);
    assert_eq!(rh.asset, "USDG");
    assert_eq!(rh.status, ProposalStatus::Signing);
}

// ── Audit L1: Robinhood recipients are normalised like Base ──

const CHECKSUMMED: &str = "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01";

#[test]
fn a_robinhood_allowlist_entry_is_stored_lowercase_and_matches_any_case() {
    ctx("owner.testnet", 0, T0);
    let mut c = Bridle::new(acct("exec.testnet"));
    ctx("owner.testnet", NEAR / 5, T0);
    let m = c.create_mandate(
        acct("agent.testnet"),
        vec![Chain::Robinhood],
        vec!["usdg".into()],
        vec![Recipient { chain: Chain::Robinhood, address: CHECKSUMMED.into() }],
        U128(25_000_000), U128(50_000_000), U128(20_000_000), 600, U128(NEAR), 7,
    );
    let stored = &c.get_mandate(m.id).unwrap().allowlist[0].address;
    assert_eq!(stored, &CHECKSUMMED.to_lowercase());
    ctx("agent.testnet", NEAR, T0);
    c.post_bond(m.id);
    ctx("agent.testnet", 0, T0);
    for to in [CHECKSUMMED.to_string(), CHECKSUMMED.to_lowercase(), CHECKSUMMED.to_uppercase().replace("0X", "0x")] {
        let p = c.propose_payment(m.id, Chain::Robinhood, "USDG".into(), U128(1_000_000), to);
        assert_eq!(p.status, ProposalStatus::Ready);
        assert_eq!(p.recipient, CHECKSUMMED.to_lowercase());
    }
}

#[test]
fn a_robinhood_rule_saved_with_a_mixed_case_address_still_matches() {
    // Rules created before this fix may hold the checksummed form; matching must ignore case.
    assert!(same_recipient(Chain::Robinhood, CHECKSUMMED, &CHECKSUMMED.to_lowercase()));
    assert!(same_recipient(Chain::Base, CHECKSUMMED, &CHECKSUMMED.to_lowercase()));
    assert!(!same_recipient(Chain::Near, "Vendor.testnet", "vendor.testnet"));
}
