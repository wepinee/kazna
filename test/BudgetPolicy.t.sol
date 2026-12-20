// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "../contracts/Treasury.sol";

interface BudgetVm {
    function prank(address) external;
    function warp(uint256) external;
    function expectRevert() external;
}

contract BudgetPolicyTest {
    BudgetVm constant vm = BudgetVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address constant SECOND = address(81);
    address constant TARGET = address(82);
    Treasury private vault;
    TreasuryFactory private factory;
    address[] private members;

    function setUp() public {
        vm.warp(2 days - 1);
        members.push(address(this));
        members.push(SECOND);
        members.push(address(83));
        factory = new TreasuryFactory();
        vault = factory.create(members, 2, 100);
        payable(address(vault)).transfer(400);
    }

    function ready(Treasury t, Treasury.Kind kind, uint256 value) private returns (uint256 id) {
        id = t.propose(
            kind,
            kind == Treasury.Kind.Payment ? TARGET : address(0),
            address(0),
            value,
            block.timestamp + 1 days,
            "policy"
        );
        vm.prank(SECOND);
        t.sign(id);
    }

    function spend(uint256 value) private {
        vault.execute(ready(vault, Treasury.Kind.Payment, value));
    }

    function testMidnightResetsExactDay() public {
        spend(100);
        uint256 next = ready(vault, Treasury.Kind.Payment, 1);
        vm.expectRevert();
        vault.execute(next);
        require(vault.spent(1) == 100 && !vault.get(next).closed);
        vm.warp(2 days);
        vault.execute(next);
        require(vault.spent(2) == 1 && vault.spent(1) == 100);
    }

    function testLowerCapPreservesSpending() public {
        spend(60);
        vault.execute(ready(vault, Treasury.Kind.Limit, 50));
        uint256 next = ready(vault, Treasury.Kind.Payment, 1);
        vm.expectRevert();
        vault.execute(next);
        require(vault.spent(1) == 60 && vault.limit() == 50 && TARGET.balance == 60);
    }

    function testRaiseDoesNotResetDailyCounter() public {
        spend(90);
        vault.execute(ready(vault, Treasury.Kind.Limit, 120));
        spend(30);
        uint256 next = ready(vault, Treasury.Kind.Payment, 1);
        vm.expectRevert();
        vault.execute(next);
        require(vault.spent(1) == 120);
    }

    function testUnlimitedStillRequiresQuorum() public {
        vault.execute(ready(vault, Treasury.Kind.Limit, 0));
        uint256 id = vault.propose(Treasury.Kind.Payment, TARGET, address(0), 150, block.timestamp + 60, "rent");
        vm.expectRevert();
        vault.execute(id);
        vm.prank(SECOND);
        vault.sign(id);
        vault.execute(id);
        require(vault.spent(1) == 150);
    }

    function testFactoryKeepsBudgetsIndependent() public {
        Treasury other = factory.create(members, 2, 10);
        payable(address(other)).transfer(10);
        spend(100);
        other.execute(ready(other, Treasury.Kind.Payment, 10));
        require(other.spent(1) == 10 && vault.spent(1) == 100);
        require(address(vault).balance == 300 && address(other).balance == 0);
    }

    function testPolicyChangeInvalidatesReadyPayment() public {
        uint256 payment = ready(vault, Treasury.Kind.Payment, 20);
        vault.execute(ready(vault, Treasury.Kind.Limit, 200));
        vm.expectRevert();
        vault.execute(payment);
        require(vault.get(payment).epoch < vault.epoch() && TARGET.balance == 0);
    }
}
