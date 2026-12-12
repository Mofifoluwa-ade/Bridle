//! Audit M5: executor rotation, and the MPC signing fee paid by the executor.
use super::*;

/// Call as the contract account itself (predecessor == current account).
fn ctx_contract() {
    testing_env!(VMContextBuilder::new()
        .predecessor_account_id(acct("bridle.testnet"))
        .current_account_id(acct("bridle.testnet"))
        .block_timestamp(T0)
        .build());
}

// ── set_executor: contract account only, takes effect immediately ──

#[test]
fn contract_account_can_rotate_the_executor() {
    let (mut c, id) = setup();
    let p = propose(&mut c, id, 18_000_000, ADDR, T0);
    ctx("anyone.testnet", 0, T0);
    c.execute(p.id);
    ctx_contract();
    c.set_executor(acct("exec2.testnet"));
    assert_eq!(c.get_config().executor, acct("exec2.testnet"));
    // The new executor can sign the proposal that was already waiting.
    ctx("exec2.testnet", 1, T0);
    let _ = c.request_signature(p.id, 0, U128(2_000_000), U128(1_000_000), 100_000);
    assert_eq!(c.get_signing(p.id).unwrap().state, SigningState::Requested);
    // And report on it.
    ctx("exec2.testnet", 0, T0);
    c.report_execution(p.id, "0xabc".into());
    assert_eq!(c.get_proposal(p.id).unwrap().status, ProposalStatus::Executed);
}

#[test]
#[should_panic(expected = "only the executor")]
fn old_executor_is_rejected_after_rotation() {
    let (mut c, id) = setup();
    let p = propose(&mut c, id, 18_000_000, ADDR, T0);
    ctx("anyone.testnet", 0, T0);
    c.execute(p.id);
    ctx_contract();
    c.set_executor(acct("exec2.testnet"));
    ctx("exec.testnet", 1, T0);
    let _ = c.request_signature(p.id, 0, U128(2_000_000), U128(1_000_000), 100_000);
}

#[test]
#[should_panic(expected = "only the contract account can set the executor")]
fn only_the_contract_account_can_rotate_the_executor() {
    let (mut c, _id) = setup();
    // Not even the current executor can replace itself.
    ctx("exec.testnet", 0, T0);
    c.set_executor(acct("exec2.testnet"));
}

// ── request_signature: the executor funds the MPC fee ──

#[test]
#[should_panic(expected = "attach the MPC signing fee")]
fn signing_without_a_deposit_is_refused() {
    let (mut c, id) = setup();
    let p = propose(&mut c, id, 18_000_000, ADDR, T0);
    ctx("anyone.testnet", 0, T0);
    c.execute(p.id);
    ctx("exec.testnet", 0, T0);
    let _ = c.request_signature(p.id, 0, U128(2_000_000), U128(1_000_000), 100_000);
}

#[test]
fn attached_fee_is_forwarded_to_the_signer() {
    let (mut c, id) = setup();
    let p = propose(&mut c, id, 18_000_000, ADDR, T0);
    ctx("anyone.testnet", 0, T0);
    c.execute(p.id);
    let fee = NEAR / 100; // 0.01 NEAR, standing in for a mainnet per-signature fee
    ctx("exec.testnet", fee, T0);
    let _ = c.request_signature(p.id, 0, U128(2_000_000), U128(1_000_000), 100_000);
    // The signer call carries exactly what the executor attached — nothing is taken
    // from the contract balance that holds bonds, reserves and mandate funds.
    let receipts = near_sdk::test_utils::get_created_receipts();
    let sign_call = receipts
        .iter()
        .flat_map(|r| &r.actions)
        .find_map(|a| match a {
            near_sdk::mock::MockAction::FunctionCallWeight { method_name, attached_deposit, .. }
                if method_name == b"sign" =>
            {
                Some(*attached_deposit)
            }
            _ => None,
        })
        .expect("a sign call to the MPC signer");
    assert_eq!(sign_call.as_yoctonear(), fee);
}
