// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "../contracts/Treasury.sol";

interface LifecycleVm {
    function prank(address) external;
    function warp(uint256) external;
    function expectRevert() external;
}

contract PaymentLifecycleTest {
    LifecycleVm constant vm = LifecycleVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    Treasury private treasury;
    address private constant REVIEWER = address(51);
    address private constant RECEIVER = address(52);
    uint256 private deadline;
    uint256 private id;

    function setUp() public {
        address[] memory team = new address[](2);
        team[0] = address(this);
        team[1] = REVIEWER;
        treasury = new Treasury(team, 2, 1 ether);
        payable(address(treasury)).transfer(1 ether);
        deadline = block.timestamp + 1 hours;
        id = treasury.proposePayment(RECEIVER, 0.2 ether, deadline, "Design", Treasury.Category.Design);
        vm.prank(REVIEWER);
        treasury.sign(id);
    }

    function testExecutionOneSecondBeforeDeadline() public {
        vm.warp(deadline - 1);
        treasury.execute(id);
        require(RECEIVER.balance == 0.2 ether && treasury.get(id).closed);
        require(treasury.spent(block.timestamp / 1 days) == 0.2 ether);
    }

    function testSecondSignatureExpiresAtBoundary() public {
        uint256 early = treasury.proposePayment(RECEIVER, 1, deadline, "A", Treasury.Category.Design);
        uint256 late = treasury.proposePayment(RECEIVER, 1, deadline, "B", Treasury.Category.Design);
        vm.warp(deadline - 1);
        vm.prank(REVIEWER);
        treasury.sign(early);
        vm.warp(deadline);
        vm.expectRevert();
        vm.prank(REVIEWER);
        treasury.sign(late);
        require(treasury.get(early).votes == 2 && treasury.get(late).votes == 1);
        require(!treasury.approved(late, REVIEWER));
    }

    function testRevocationIsLocalToOnePayment() public {
        uint256 other = treasury.proposePayment(RECEIVER, 1, deadline, "Other", Treasury.Category.Events);
        vm.prank(REVIEWER);
        treasury.sign(other);
        vm.prank(REVIEWER);
        treasury.revoke(id);
        require(!treasury.approved(id, REVIEWER) && treasury.approved(other, REVIEWER));
        vm.expectRevert();
        treasury.execute(id);
        treasury.execute(other);
        require(RECEIVER.balance == 1);
    }

    function testCancelledPaymentCannotBeReopened() public {
        treasury.cancel(id);
        vm.expectRevert();
        treasury.revoke(id);
        vm.expectRevert();
        treasury.cancel(id);
        require(treasury.get(id).votes == 2 && treasury.get(id).closed);
    }

    function testExpiredPaymentPreservesCategoryAndBalance() public {
        vm.warp(deadline);
        vm.expectRevert();
        treasury.execute(id);
        vm.expectRevert();
        treasury.revoke(id);
        require(treasury.categoryOf(id) == Treasury.Category.Design);
        require(treasury.get(id).votes == 2 && RECEIVER.balance == 0);
        require(treasury.spent(block.timestamp / 1 days) == 0);
    }

    function testCancelAfterQuorumDoesNotConsumeBudget() public {
        treasury.cancel(id);
        vm.expectRevert();
        treasury.execute(id);
        require(treasury.get(id).closed && address(treasury).balance == 1 ether);
        require(treasury.spent(block.timestamp / 1 days) == 0);
        uint256 next = treasury.proposePayment(RECEIVER, 1 ether, deadline, "Venue", Treasury.Category.Events);
        vm.prank(REVIEWER);
        treasury.sign(next);
        treasury.execute(next);
        require(RECEIVER.balance == 1 ether);
        require(treasury.categoryOf(id) == Treasury.Category.Design);
        require(treasury.categoryOf(next) == Treasury.Category.Events);
    }
}
