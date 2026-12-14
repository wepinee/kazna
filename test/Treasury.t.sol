// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;
import "../contracts/Treasury.sol";

interface Vm {
    function prank(address) external;
    function warp(uint256) external;
    function expectRevert() external;
}

contract TreasuryTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    Treasury t;
    address b = address(42);
    address c = address(43);
    address d = address(44);
    address[] team;

    function setUp() public {
        team.push(address(this));
        team.push(b);
        team.push(c);
        t = new TreasuryFactory().create(team, 2, 10);
        payable(address(t)).transfer(100);
    }

    function pay(uint256 amount) internal returns (uint256) {
        return t.propose(Treasury.Kind.Payment, d, address(0), amount, block.timestamp + 2 days, "demo");
    }

    function second(uint256 id) internal {
        vm.prank(b);
        t.sign(id);
    }

    function testCategorySurvivesRevocationAndExecution() public {
        uint256 id = t.proposePayment(d, 5, block.timestamp + 60, "poster", Treasury.Category.Design);
        require(t.get(id).author == address(this) && t.get(id).votes == 1);
        second(id);
        t.revoke(id);
        vm.expectRevert();
        t.execute(id);
        t.sign(id);
        t.execute(id);
        require(t.categoryOf(id) == Treasury.Category.Design && d.balance == 5);
    }

    function testCategoriesIsolatedByRequest() public {
        uint256 first = pay(1);
        uint256 other = t.proposePayment(d, 2, block.timestamp + 60, "room", Treasury.Category.Events);
        t.cancel(other);
        require(t.categoryOf(first) == Treasury.Category.Other);
        require(t.categoryOf(other) == Treasury.Category.Events);
    }

    function testCategorizedPaymentStillHasDailyLimit() public {
        uint256 id = t.proposePayment(d, 11, block.timestamp + 60, "rent", Treasury.Category.Equipment);
        second(id);
        vm.expectRevert();
        t.execute(id);
        require(!t.get(id).closed && d.balance == 0);
    }

    function testOutsiderCannotCategorizePayment() public {
        vm.expectRevert();
        vm.prank(d);
        t.proposePayment(d, 1, block.timestamp + 60, "work", Treasury.Category.Development);
    }

    function testCreation() public {
        require(t.teamList().length == 3 && t.get(pay(1)).votes == 1 && t.approved(0, address(this)));
    }

    function testThresholdTooHigh() public {
        vm.expectRevert();
        new Treasury(team, 4, 0);
    }

    function testThresholdTooLow() public {
        vm.expectRevert();
        new Treasury(team, 1, 0);
    }

    function testDuplicateMember() public {
        team.push(b);
        vm.expectRevert();
        new Treasury(team, 2, 0);
    }

    function testDuplicateVote() public {
        pay(1);
        vm.expectRevert();
        t.sign(0);
    }

    function testMissingVote() public {
        pay(1);
        vm.expectRevert();
        t.execute(0);
    }

    function testOutsider() public {
        pay(1);
        vm.expectRevert();
        vm.prank(d);
        t.sign(0);
    }

    function testRevoke() public {
        pay(1);
        second(0);
        t.revoke(0);
        vm.expectRevert();
        t.execute(0);
    }

    function testResign() public {
        pay(1);
        t.revoke(0);
        t.sign(0);
        require(t.get(0).votes == 1);
    }

    function testCancel() public {
        pay(1);
        t.cancel(0);
        vm.expectRevert();
        second(0);
    }

    function testNotAuthor() public {
        pay(1);
        vm.expectRevert();
        vm.prank(b);
        t.cancel(0);
    }

    function testDeadline() public {
        pay(1);
        second(0);
        vm.warp(t.get(0).deadline);
        vm.expectRevert();
        t.execute(0);
    }

    function testPayment() public {
        pay(10);
        second(0);
        t.execute(0);
        require(d.balance == 10 && address(t).balance == 90);
    }

    function testOnce() public {
        pay(1);
        second(0);
        t.execute(0);
        vm.expectRevert();
        t.execute(0);
    }

    function testReset() public {
        pay(9);
        second(0);
        t.execute(0);
        pay(2);
        second(1);
        vm.expectRevert();
        t.execute(1);
        vm.warp(block.timestamp + 1 days);
        t.execute(1);
    }

    function change(Treasury.Kind kind, uint256 value) internal {
        uint256 id = t.propose(kind, d, b, value, block.timestamp + 1 days, "policy");
        second(id);
        t.execute(id);
    }

    function testReplace() public {
        pay(1);
        second(0);
        change(Treasury.Kind.Replace, 0);
        require(!t.member(b) && t.member(d));
        vm.expectRevert();
        t.execute(0);
    }

    function testNewOwnerNeedsQuorumAndCanVoteAfterwards() public {
        uint256 id = t.propose(Treasury.Kind.AddOwner, d, address(0), 0, block.timestamp + 1, "join");
        vm.expectRevert();
        t.execute(id);
        vm.expectRevert();
        vm.prank(d);
        t.sign(id);
        second(id);
        t.execute(id);
        require(t.teamList().length == 4 && t.owners(3) == d && t.member(d));
        uint256 payment = pay(1);
        vm.prank(d);
        t.sign(payment);
        t.execute(payment);
    }

    function testRemoveInvalidatesPendingVotes() public {
        pay(1);
        second(0);
        change(Treasury.Kind.RemoveOwner, 0);
        require(!t.member(b) && t.teamList().length == 2 && t.owners(1) == c);
        require(t.threshold() == 2 && t.member(c) && t.member(address(this)));
        vm.expectRevert();
        t.execute(0);
        uint256 id = pay(1);
        vm.expectRevert();
        second(id);
        vm.prank(c);
        t.sign(id);
        t.execute(id);
    }

    function testRemoveLastOwner() public {
        t.propose(Treasury.Kind.RemoveOwner, address(0), c, 0, block.timestamp + 1, "leave");
        second(0);
        t.execute(0);
        require(!t.member(c) && t.owners(1) == b && t.teamList().length == 2);
    }

    function testCannotRemoveBelowQuorum() public {
        change(Treasury.Kind.Threshold, 3);
        vm.expectRevert();
        t.propose(Treasury.Kind.RemoveOwner, address(0), b, 0, block.timestamp + 1, "leave");
    }

    function testCannotAddExistingOwner() public {
        vm.expectRevert();
        t.propose(Treasury.Kind.AddOwner, b, address(0), 0, block.timestamp + 1, "join");
    }

    function testCannotRemoveOutsider() public {
        vm.expectRevert();
        t.propose(Treasury.Kind.RemoveOwner, address(0), d, 0, block.timestamp + 1, "leave");
    }

    function testTeamSizeLimit() public {
        for (uint160 i = 100; i < 117; i++) {
            team.push(address(i));
        }
        t = new Treasury(team, 2, 0);
        vm.expectRevert();
        t.propose(Treasury.Kind.AddOwner, d, address(0), 0, block.timestamp + 1, "join");
    }

    function testNewThreshold() public {
        change(Treasury.Kind.Threshold, 3);
        require(t.threshold() == 3);
    }

    function testInvalidThreshold() public {
        vm.expectRevert();
        t.propose(Treasury.Kind.Threshold, d, b, 4, block.timestamp + 1, "bad");
    }

    function testTransferRollback() public {
        change(Treasury.Kind.Limit, 0);
        pay(101);
        second(1);
        vm.expectRevert();
        t.execute(1);
        require(!t.get(1).closed);
    }

    function testFuzzAmount(uint8 x) public {
        uint256 n = 1 + uint256(x) % 10;
        pay(n);
        second(0);
        t.execute(0);
        require(d.balance == n);
    }
}
