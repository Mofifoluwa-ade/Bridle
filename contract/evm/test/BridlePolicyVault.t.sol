// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../src/BridlePolicyVault.sol";

interface Vm {
    function prank(address) external;
    function startPrank(address) external;
    function stopPrank() external;
    function warp(uint256) external;
    function expectRevert(bytes calldata) external;
}

contract MockERC20 {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        require(balanceOf[msg.sender] >= amount, "bal");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        require(balanceOf[from] >= amount, "bal");
        require(allowance[from][msg.sender] >= amount, "allow");
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

contract BridlePolicyVaultTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    BridlePolicyVault vault;
    MockERC20 usdc;

    address admin = address(0xA11CE);
    address owner = address(0xB0B);
    address agent = address(0xA9E7);
    address recipient = address(0xBEEF);
    address outsider = address(0xDEAD);

    function setUp() public {
        vm.warp(1_700_000_000);
        vault = new BridlePolicyVault(admin);
        usdc = new MockERC20();
        usdc.mint(owner, 1_000_000_000); // 1,000 USDC (6 dec)
    }

    function _createAndFund(uint256 fundAmt) internal returns (uint256 id) {
        address[] memory allow = new address[](1);
        allow[0] = recipient;
        vm.startPrank(owner);
        id = vault.createMandate(agent, address(usdc), allow, 25_000_000, 50_000_000, 10_000_000, 300, 7);
        usdc.approve(address(vault), fundAmt);
        vault.fund(id, fundAmt);
        vm.stopPrank();
    }

    function testSmallPaymentExecutesImmediately() public {
        uint256 id = _createAndFund(100_000_000);
        vm.prank(agent);
        uint256 pid = vault.proposePayment(id, 5_000_000, recipient);

        BridlePolicyVault.Proposal memory p = vault.getProposal(pid);
        require(p.status == BridlePolicyVault.ProposalStatus.Executed, "should execute");
        require(usdc.balanceOf(recipient) == 5_000_000, "recipient paid");
        require(vault.getMandate(id).balance == 95_000_000, "balance reduced");
    }

    function testLargePaymentHoldsAndExecutesAfterWindow() public {
        uint256 id = _createAndFund(100_000_000);
        vm.prank(agent);
        uint256 pid = vault.proposePayment(id, 20_000_000, recipient);

        require(vault.getProposal(pid).status == BridlePolicyVault.ProposalStatus.Waiting, "waiting");
        require(vault.getMandate(id).held == 20_000_000, "held");

        // Cannot withdraw held funds
        vm.prank(owner);
        vm.expectRevert("exceeds available balance");
        vault.withdraw(id, 90_000_000);

        // Anyone cannot execute early
        vm.prank(outsider);
        vm.expectRevert("in challenge window");
        vault.execute(pid);

        // After challenge window, anyone can execute
        vm.warp(block.timestamp + 301);
        vm.prank(outsider);
        vault.execute(pid);

        require(vault.getProposal(pid).status == BridlePolicyVault.ProposalStatus.Executed, "executed");
        require(usdc.balanceOf(recipient) == 20_000_000, "paid");
        require(vault.getMandate(id).held == 0, "held cleared");
    }

    function testVetoRefundsBudgetAndUnlocksHeldFunds() public {
        uint256 id = _createAndFund(100_000_000);
        vm.prank(agent);
        uint256 pid = vault.proposePayment(id, 20_000_000, recipient);

        vm.prank(owner);
        vault.veto(pid);

        BridlePolicyVault.Mandate memory m = vault.getMandate(id);
        require(m.held == 0, "held cleared");
        require(m.spentToday == 0, "budget refunded");
        require(vault.getProposal(pid).status == BridlePolicyVault.ProposalStatus.Vetoed, "vetoed");
    }

    function testOwnerCanApproveEarly() public {
        uint256 id = _createAndFund(100_000_000);
        vm.prank(agent);
        uint256 pid = vault.proposePayment(id, 20_000_000, recipient);

        vm.prank(owner);
        vault.execute(pid);
        require(usdc.balanceOf(recipient) == 20_000_000, "paid early");
    }

    function testRejectsUnapprovedRecipientAndDailyCapAndRollover() public {
        uint256 id = _createAndFund(200_000_000);

        vm.prank(agent);
        vm.expectRevert("recipient not allowed");
        vault.proposePayment(id, 5_000_000, outsider);

        vm.startPrank(agent);
        vault.proposePayment(id, 25_000_000, recipient);
        vault.proposePayment(id, 25_000_000, recipient);
        vm.expectRevert("over daily cap");
        vault.proposePayment(id, 1_000_000, recipient);
        vm.stopPrank();

        // Next UTC day resets daily spent
        vm.warp(block.timestamp + 1 days);
        vm.prank(agent);
        vault.proposePayment(id, 10_000_000, recipient);
    }

    function testLooseningWaitsForChallengeWindowWhileTighteningIsInstant() public {
        uint256 id = _createAndFund(100_000_000);

        // Tightening applies immediately
        vm.prank(owner);
        vault.updateLimits(id, 15_000_000, 30_000_000, 5_000_000, 300);
        require(vault.getMandate(id).perTxCap == 15_000_000, "tightened now");

        // Loosening queues pending limits
        vm.prank(owner);
        vault.updateLimits(id, 30_000_000, 60_000_000, 10_000_000, 300);
        require(vault.getMandate(id).perTxCap == 15_000_000, "still old cap");
        require(vault.getMandate(id).pendingLimits.exists, "pending exists");

        vm.warp(block.timestamp + 301);
        vault.applyPendingLimits(id);
        require(vault.getMandate(id).perTxCap == 30_000_000, "loosened after delay");
    }

    function testRevokeBlocksPaymentsAndCloseDeadProposalUnlocksHeld() public {
        uint256 id = _createAndFund(100_000_000);
        vm.prank(agent);
        uint256 pid = vault.proposePayment(id, 20_000_000, recipient);

        vm.prank(owner);
        vault.revoke(id);

        vm.prank(agent);
        vm.expectRevert("mandate revoked");
        vault.proposePayment(id, 1_000_000, recipient);

        vault.closeDeadProposal(pid);
        require(vault.getProposal(pid).status == BridlePolicyVault.ProposalStatus.Cancelled, "cancelled");

        vm.prank(owner);
        vault.withdraw(id, 100_000_000);
        require(usdc.balanceOf(owner) == 1_000_000_000, "owner recovered all");
    }

    function testPauseBlocksProposeButAllowsWithdraw() public {
        uint256 id = _createAndFund(50_000_000);

        vm.prank(admin);
        vault.pause();

        vm.prank(agent);
        vm.expectRevert("vault is paused");
        vault.proposePayment(id, 1_000_000, recipient);

        // Owner can still withdraw while paused
        vm.prank(owner);
        vault.withdraw(id, 50_000_000);
        require(vault.getMandate(id).balance == 0, "withdrawn while paused");
    }
}
