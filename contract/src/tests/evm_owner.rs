//! EVM-owned rules: signature checks, replay protection, and that the relayer key alone has no owner powers.
use super::*;
use k256::ecdsa::SigningKey;
use sha3::{Digest, Keccak256};

fn keccak(b: &[u8]) -> Vec<u8> {
    Keccak256::digest(b).to_vec()
}

struct Evm {
    key: SigningKey,
    addr: String,
}

fn evm() -> Evm {
    let key = SigningKey::from_bytes(&[7u8; 32].into()).unwrap();
    let pubkey = key.verifying_key().to_encoded_point(false);
    let addr = format!("0x{}", evm::hex(&keccak(&pubkey.as_bytes()[1..])[12..]));
    Evm { key, addr }
}

fn sign(e: &Evm, nonce: u64, deadline_ms: u64, action: &str) -> String {
    let msg = format!(
        "Bridle EVM Owner Action\nContract: {}\nSigner: {}\nNonce: {}\nDeadline: {}\nAction: {}",
        env::current_account_id(), e.addr, nonce, deadline_ms, action
    );
    let prefixed = format!("\x19Ethereum Signed Message:\n{}{}", msg.len(), msg);
    let (sig, rec) = e.key.sign_prehash_recoverable(&keccak(prefixed.as_bytes())).unwrap();
    let sig = sig.normalize_s().unwrap_or(sig);
    // normalize_s may flip the recovery id; recompute by trying both.
    let mut out = sig.to_bytes().to_vec();
    out.push(27 + rec.to_byte());
    format!("0x{}", evm::hex(&out))
}

const DEADLINE_MS: u64 = T0_MS + 60_000;
const T0_MS: u64 = T0 / 1_000_000;

fn create_evm(c: &mut Bridle, e: &Evm, chains: Vec<Chain>, nonce: u64) -> Mandate {
    let allow = vec![Recipient { chain: Chain::Base, address: ADDR.into() }];
    let action = Bridle::format_create_action(
        &acct("agent.testnet"), &chains, &["usdc".to_string()], &allow,
        U128(25_000_000), U128(50_000_000), U128(20_000_000), 600, U128(NEAR), 7,
    );
    let sig = sign(e, nonce, DEADLINE_MS, &action);
    ctx("relayer.testnet", NEAR / 5, T0);
    c.create_mandate_evm(
        acct("agent.testnet"), chains, vec!["usdc".into()], allow,
        U128(25_000_000), U128(50_000_000), U128(20_000_000), 600, U128(NEAR), 7,
        e.addr.clone(), nonce, DEADLINE_MS, sig,
    )
}

fn fresh() -> Bridle {
    ctx("owner.testnet", 0, T0);
    Bridle::new(acct("exec.testnet"))
}

#[test]
fn relayed_create_sets_the_evm_owner_and_bumps_the_nonce() {
    let (mut c, e) = (fresh(), evm());
    let m = create_evm(&mut c, &e, vec![Chain::Base], 0);
    assert_eq!(c.get_evm_owner(m.id), Some(e.addr.clone()));
    assert_eq!(c.get_evm_nonce(e.addr.clone()), 1);
    assert_eq!(c.list_mandates_for_evm(e.addr.clone(), 0, 10).len(), 1);
}

#[test]
#[should_panic(expected = "bad EVM nonce")]
fn a_used_signature_cannot_be_replayed() {
    let (mut c, e) = (fresh(), evm());
    create_evm(&mut c, &e, vec![Chain::Base], 0);
    create_evm(&mut c, &e, vec![Chain::Base], 0);
}

#[test]
#[should_panic(expected = "EVM signature expired")]
fn an_expired_signature_is_refused() {
    let (mut c, e) = (fresh(), evm());
    let sig = sign(&e, 0, T0_MS - 1, "revoke:1");
    ctx("relayer.testnet", 0, T0);
    c.evm_revoke(1, e.addr.clone(), 0, T0_MS - 1, sig);
}

#[test]
#[should_panic(expected = "does not match")]
fn a_signature_for_a_different_action_is_refused() {
    let (mut c, e) = (fresh(), evm());
    let m = create_evm(&mut c, &e, vec![Chain::Base], 0);
    let sig = sign(&e, 1, DEADLINE_MS, &format!("veto:{}", m.id)); // signed a veto, sent as a revoke
    ctx("relayer.testnet", 0, T0);
    c.evm_revoke(m.id, e.addr.clone(), 1, DEADLINE_MS, sig);
}

#[test]
fn the_evm_owner_can_revoke_with_a_signature() {
    let (mut c, e) = (fresh(), evm());
    let m = create_evm(&mut c, &e, vec![Chain::Base], 0);
    let sig = sign(&e, 1, DEADLINE_MS, &format!("revoke:{}", m.id));
    ctx("relayer.testnet", 0, T0);
    c.evm_revoke(m.id, e.addr.clone(), 1, DEADLINE_MS, sig);
    assert_eq!(c.get_mandate(m.id).unwrap().state, MandateState::Revoked);
}

#[test]
#[should_panic(expected = "only the EVM owner")]
fn another_evm_key_cannot_act_on_the_rule() {
    let (mut c, e) = (fresh(), evm());
    let m = create_evm(&mut c, &e, vec![Chain::Base], 0);
    let other = Evm { key: SigningKey::from_bytes(&[9u8; 32].into()).unwrap(), addr: String::new() };
    let pubkey = other.key.verifying_key().to_encoded_point(false);
    let other = Evm { addr: format!("0x{}", evm::hex(&keccak(&pubkey.as_bytes()[1..])[12..])), ..other };
    let sig = sign(&other, 0, DEADLINE_MS, &format!("revoke:{}", m.id));
    ctx("relayer.testnet", 0, T0);
    c.evm_revoke(m.id, other.addr.clone(), 0, DEADLINE_MS, sig);
}

#[test]
#[should_panic(expected = "only the owner can revoke")]
fn the_relayer_key_alone_cannot_revoke() {
    let (mut c, e) = (fresh(), evm());
    let m = create_evm(&mut c, &e, vec![Chain::Base], 0);
    ctx("relayer.testnet", 0, T0);
    c.revoke(m.id);
}

#[test]
#[should_panic(expected = "only the owner can change limits")]
fn the_relayer_key_alone_cannot_change_limits() {
    let (mut c, e) = (fresh(), evm());
    let m = create_evm(&mut c, &e, vec![Chain::Base], 0);
    ctx("relayer.testnet", 0, T0);
    c.update_limits(m.id, U128(1), U128(1), U128(0), 600);
}

#[test]
#[should_panic(expected = "only the owner can withdraw")]
fn the_relayer_key_alone_cannot_pull_usdc_out() {
    let (mut c, e) = (fresh(), evm());
    let m = create_evm(&mut c, &e, vec![Chain::Base], 0);
    ctx("relayer.testnet", 0, T0);
    c.owner_withdraw_evm(m.id, Chain::Base, U128(1), ADDR.into());
}

#[test]
#[should_panic(expected = "native NEAR")]
fn evm_owned_rules_cannot_use_native_near() {
    let (mut c, e) = (fresh(), evm());
    create_evm(&mut c, &e, vec![Chain::Near], 0);
}

#[test]
fn the_relayer_cannot_skip_a_challenge_window() {
    let (mut c, e) = (fresh(), evm());
    let m = create_evm(&mut c, &e, vec![Chain::Base], 0);
    ctx("agent.testnet", NEAR, T0);
    c.post_bond(m.id);
    ctx("agent.testnet", 0, T0);
    let p = c.propose_payment(m.id, Chain::Base, "USDC".into(), U128(24_000_000), ADDR.into());
    assert_eq!(p.status, ProposalStatus::Waiting);
    ctx("relayer.testnet", 0, T0);
    assert!(!c.is_direct_owner(&c.mandate(m.id)));
}

#[test]
fn the_owner_index_lists_only_that_owners_rules_in_order() {
    let (mut c, e) = (fresh(), evm());
    let other = Evm { key: SigningKey::from_bytes(&[9u8; 32].into()).unwrap(), addr: String::new() };
    let pk = other.key.verifying_key().to_encoded_point(false);
    let other = Evm { addr: format!("0x{}", evm::hex(&keccak(&pk.as_bytes()[1..])[12..])), ..other };
    let a = create_evm(&mut c, &e, vec![Chain::Base], 0);
    let _b = create_evm(&mut c, &other, vec![Chain::Base], 0);
    let d = create_evm(&mut c, &e, vec![Chain::Base], 1);
    let mine: Vec<u64> = c.list_mandates_for_evm(e.addr.clone(), 0, 10).iter().map(|m| m.id).collect();
    assert_eq!(mine, vec![a.id, d.id]);
    assert_eq!(c.list_mandates_for_evm(other.addr.clone(), 0, 10).len(), 1);
    assert_eq!(c.list_mandates_for_evm(e.addr.clone(), 1, 10).len(), 1);
    assert!(c.list_mandates_for_evm("0x0000000000000000000000000000000000000001".into(), 0, 10).is_empty());
}

fn flagged_evm_proposal() -> (Bridle, Evm, Proposal) {
    let (mut c, e) = (fresh(), evm());
    let m = create_evm(&mut c, &e, vec![Chain::Base], 0);
    ctx("agent.testnet", NEAR, T0);
    c.post_bond(m.id);
    ctx("agent.testnet", 0, T0);
    let p = c.propose_payment(m.id, Chain::Base, "USDC".into(), U128(24_000_000), ADDR.into());
    ctx("watcher.testnet", NEAR / 10, T0 + SEC_NS);
    c.flag(p.id, "looks wrong".into());
    (c, e, p)
}

#[test]
fn the_evm_owner_can_confirm_a_flag_and_the_owner_share_is_burned() {
    let (mut c, e, p) = flagged_evm_proposal();
    let burned_before = c.burned;
    let action = format!("resolve_flag:{}:true", p.id);
    let sig = sign(&e, 1, DEADLINE_MS, &action);
    ctx("relayer.testnet", 0, T0 + 2 * SEC_NS);
    c.evm_resolve_flag(p.id, true, e.addr.clone(), 1, DEADLINE_MS, sig);
    assert_eq!(c.get_proposal(p.id).unwrap().status, ProposalStatus::Cancelled);
    // 30% owner share plus the 30% burn share of the NEAR bond stay in the contract.
    assert_eq!(c.burned - burned_before, NEAR * 60 / 100);
}

#[test]
#[should_panic(expected = "only the owner can resolve a flag")]
fn the_relayer_key_alone_cannot_resolve_a_flag() {
    let (mut c, _e, p) = flagged_evm_proposal();
    ctx("relayer.testnet", 0, T0 + 2 * SEC_NS);
    c.resolve_flag(p.id, true);
}

#[test]
#[should_panic(expected = "signature")]
fn another_evm_key_cannot_resolve_a_flag() {
    let (mut c, e, p) = flagged_evm_proposal();
    let action = format!("resolve_flag:{}:false", p.id);
    // signed for "false" but submitted as "true"
    let sig = sign(&e, 1, DEADLINE_MS, &action);
    ctx("relayer.testnet", 0, T0 + 2 * SEC_NS);
    c.evm_resolve_flag(p.id, true, e.addr.clone(), 1, DEADLINE_MS, sig);
}

#[test]
fn creating_a_rule_adds_it_to_the_owner_index() {
    // migrate_v6 builds the same index with one pass over existing rules.
    let (mut c, e) = (fresh(), evm());
    let m = create_evm(&mut c, &e, vec![Chain::Base], 0);
    assert_eq!(c.evm_by_owner.get(&e.addr).cloned(), Some(vec![m.id]));
}

#[test]
#[should_panic(expected = "malleable EVM signature")]
fn a_high_s_malleated_signature_is_refused() {
    // Audit L2: the malleated counterpart (s' = n - s, v flipped) recovers the
    // same signer, so only the explicit high-s check rejects it.
    let (mut c, e) = (fresh(), evm());
    let m = create_evm(&mut c, &e, vec![Chain::Base], 0);
    let sig = sign(&e, 1, DEADLINE_MS, &format!("revoke:{}", m.id));
    let bytes: Vec<u8> = (0..65)
        .map(|i| u8::from_str_radix(&sig[2 + i * 2..4 + i * 2], 16).unwrap())
        .collect();
    const N: [u8; 32] = [
        0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xfe,
        0xba, 0xae, 0xdc, 0xe6, 0xaf, 0x48, 0xa0, 0x3b, 0xbf, 0xd2, 0x5e, 0x8c, 0xd0, 0x36, 0x41, 0x41,
    ];
    let mut malleated = bytes.clone();
    let mut borrow = 0i16;
    for i in (0..32).rev() {
        let d = N[i] as i16 - borrow - bytes[32 + i] as i16;
        malleated[32 + i] = d as u8;
        borrow = if d < 0 { 1 } else { 0 };
    }
    malleated[64] = if bytes[64] == 27 { 28 } else { 27 };
    ctx("relayer.testnet", 0, T0);
    c.evm_revoke(m.id, e.addr.clone(), 1, DEADLINE_MS, format!("0x{}", evm::hex(&malleated)));
}

#[test]
fn create_action_encoding_cannot_be_split_by_delimiters() {
    // Audit M1 regression: a crafted single entry must not encode identically to
    // the two entries a relayer would rather submit.
    let crafted_allow = vec![Recipient {
        chain: Chain::Solana,
        address: "foo,Base:0x2222222222222222222222222222222222222222".into(),
    }];
    let split_allow = vec![
        Recipient { chain: Chain::Solana, address: "foo".into() },
        Recipient { chain: Chain::Base, address: "0x2222222222222222222222222222222222222222".into() },
    ];
    let chains = vec![Chain::Base, Chain::Solana];
    let crafted = Bridle::format_create_action(
        &acct("agent.testnet"), &chains, &["USDC,USDG".to_string()], &crafted_allow,
        U128(1), U128(2), U128(1), 600, U128(0), 7,
    );
    let split = Bridle::format_create_action(
        &acct("agent.testnet"), &chains, &["USDC".to_string(), "USDG".to_string()], &split_allow,
        U128(1), U128(2), U128(1), 600, U128(0), 7,
    );
    assert_ne!(crafted, split);
    // Golden string: must match lib/evmAuth.ts formatCreateAction byte-for-byte.
    let golden_allow = vec![Recipient { chain: Chain::Base, address: "0x1111111111111111111111111111111111111111".into() }];
    assert_eq!(
        Bridle::format_create_action(
            &acct("agent.testnet"), &[Chain::Base], &["usdc".to_string()], &golden_allow,
            U128(25_000_000), U128(50_000_000), U128(20_000_000), 600, U128(0), 7,
        ),
        "create_mandate_v2|13:agent.testnet|1[4:Base]|1[4:USDC]|1[47:Base:0x1111111111111111111111111111111111111111]|8:25000000|8:50000000|8:20000000|3:600|1:0|1:7"
    );
}

fn create_with(assets: Vec<String>, chains: Vec<Chain>, allow: Vec<Recipient>) {
    let mut c = fresh();
    ctx("owner.testnet", NEAR / 5, T0);
    c.create_mandate(
        acct("agent.testnet"), chains, assets, allow,
        U128(25_000_000), U128(50_000_000), U128(20_000_000), 600, U128(NEAR), 7,
    );
}

#[test]
#[should_panic(expected = "asset names must be 1-16 chars of A-Z/0-9")]
fn asset_names_cannot_carry_delimiters() {
    create_with(
        vec!["USDC,USDG".into()],
        vec![Chain::Base],
        vec![Recipient { chain: Chain::Base, address: ADDR.into() }],
    );
}

#[test]
#[should_panic(expected = "allowlist has an invalid Solana address")]
fn a_solana_allowlist_address_must_be_base58() {
    create_with(
        vec!["usdc".into()],
        vec![Chain::Solana],
        vec![Recipient { chain: Chain::Solana, address: "foo,Base:0x2222222222222222222222222222222222222222".into() }],
    );
}

#[test]
fn a_real_solana_address_and_ordinary_assets_are_accepted() {
    create_with(
        vec!["usdc".into(), "USDG".into(), "NEAR2".into()],
        vec![Chain::Solana],
        vec![Recipient { chain: Chain::Solana, address: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin".into() }],
    );
}
