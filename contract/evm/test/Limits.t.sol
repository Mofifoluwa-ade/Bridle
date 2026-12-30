// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "./BridlePolicyVault.t.sol";

/// Lower limits bind at once, including on payments that are already held.
contract LimitsTest is BridlePolicyVaultTest {
    bytes constant OVER = "over current per-payment cap";

    function _held() internal returns (uint256 id, uint256 p) {
        id = _createAndFund(100_000_000); // 25 per tx, 50 per day, hold above 10, 300s
        vm.prank(agent);
        p = vault.proposePayment(id, 25_000_000, recipient);
    }

    function _update(uint256 id, uint256 per, uint256 day, uint256 th, uint64 window) internal {
        vm.prank(owner);
        vault.updateLimits(id, per, day, th, window);
    }

    function _assertLimits(uint256 id, uint256 per, uint256 day, uint256 th, uint64 window) internal view {
        BridlePolicyVault.Mandate memory m = vault.getMandate(id);
        require(m.perTxCap == per && m.dailyCap == day, "caps");
        require(m.reviewThreshold == th && m.challengeWindowS == window, "threshold/window");
    }

    function testMixedUpdateLowersCapsNowAndQueuesShorterWindow() public {
        uint256 id = _createAndFund(100_000_000);
        _update(id, 10_000_000, 30_000_000, 5_000_000, 299);
        _assertLimits(id, 10_000_000, 30_000_000, 5_000_000, 300);
        vm.warp(block.timestamp + 300);
        vault.applyPendingLimits(id);
        _assertLimits(id, 10_000_000, 30_000_000, 5_000_000, 299);
    }

    function testMixedUpdateLengthensWindowNowAndQueuesHigherCap() public {
        uint256 id = _createAndFund(100_000_000);
        _update(id, 40_000_000, 40_000_000, 10_000_000, 900);
        _assertLimits(id, 25_000_000, 40_000_000, 10_000_000, 900);
        vm.warp(block.timestamp + 300);
        vault.applyPendingLimits(id);
        _assertLimits(id, 40_000_000, 40_000_000, 10_000_000, 900);
    }

    function testDueLooseningIsAppliedBeforeComparing() public {
        uint256 id = _createAndFund(100_000_000);
        _update(id, 40_000_000, 80_000_000, 10_000_000, 300);
        vm.warp(block.timestamp + 301);
        _update(id, 30_000_000, 80_000_000, 10_000_000, 300);
        _assertLimits(id, 30_000_000, 80_000_000, 10_000_000, 300);
        require(!vault.getMandate(id).pendingLimits.exists, "still pending");
    }

    function testHeldPaymentOverLoweredCapDoesNotExecute() public {
        (uint256 id, uint256 p) = _held();
        _update(id, 10_000_000, 30_000_000, 5_000_000, 300);
        vm.warp(block.timestamp + 300);
        vm.prank(outsider);
        vm.expectRevert(OVER);
        vault.execute(p);
    }

    function testAgentCannotExecuteOverLoweredCap() public {
        (uint256 id, uint256 p) = _held();
        _update(id, 10_000_000, 30_000_000, 5_000_000, 300);
        vm.warp(block.timestamp + 300);
        vm.prank(agent);
        vm.expectRevert(OVER);
        vault.execute(p);
    }

    function testOwnerCanStillApproveOverLoweredCap() public {
        (uint256 id, uint256 p) = _held();
        _update(id, 10_000_000, 30_000_000, 5_000_000, 300);
        vm.prank(owner);
        vault.execute(p);
        require(usdc.balanceOf(recipient) == 25_000_000, "not paid");
    }

    function testHeldPaymentWithinLoweredCapStillExecutes() public {
        (uint256 id, uint256 p) = _held();
        _update(id, 25_000_000, 30_000_000, 5_000_000, 300);
        vm.warp(block.timestamp + 300);
        vault.execute(p);
        require(usdc.balanceOf(recipient) == 25_000_000, "not paid");
    }

    function testExecuteUsesARaisedCapThatIsAlreadyDue() public {
        (uint256 id, uint256 p) = _held();
        _update(id, 10_000_000, 30_000_000, 5_000_000, 300);
        _update(id, 25_000_000, 50_000_000, 10_000_000, 300);
        vm.warp(block.timestamp + 300);
        vault.execute(p);
        require(usdc.balanceOf(recipient) == 25_000_000, "not paid");
    }
}
