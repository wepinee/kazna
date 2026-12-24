// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "../contracts/Treasury.sol";

interface PolicyOrderVm {
    function prank(address) external;
    function expectRevert() external;
}

contract PolicyOrderTest {
    PolicyOrderVm constant vm = PolicyOrderVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address constant SECOND = address(81);
    address constant PAYEE = address(83);
    Treasury private vault;
    uint256 private payment;
    uint256 private raiseCap;
    uint256 private day;

    function ready(Treasury.Kind kind, uint256 value) private returns (uint256 id) {
        address target = kind == Treasury.Kind.Payment ? PAYEE : address(0);
        id = vault.propose(kind, target, address(0), value, block.timestamp + 1 days, "Practice");
        vm.prank(SECOND);
        vault.sign(id);
    }

    function setUp() public {
        address[] memory team = new address[](2);
        team[0] = address(this);
        team[1] = SECOND;
        vault = new Treasury(team, 2, 100);
        payable(address(vault)).transfer(300);
        day = block.timestamp / 1 days;
        vault.execute(ready(Treasury.Kind.Payment, 16));
        payment = ready(Treasury.Kind.Payment, 20);
        raiseCap = ready(Treasury.Kind.Limit, 200);
    }

    function testPayThenRaiseCapPreservesBothDecisions() public {
        vault.execute(payment);
        vault.execute(raiseCap);
        require(vault.get(payment).closed && vault.get(raiseCap).closed);
        require(vault.limit() == 200 && vault.spent(day) == 36);
        require(address(vault).balance == 264);
    }

    function testRaiseFirstRequiresFreshVotes() public {
        vault.execute(raiseCap);
        vm.expectRevert();
        vault.execute(payment);
        require(vault.get(payment).epoch != vault.epoch() && vault.spent(day) == 16);
        uint256 fresh = vault.proposePayment(PAYEE, 20, block.timestamp + 1 days, "Design", Treasury.Category.Design);
        require(!vault.approved(fresh, SECOND));
        vm.expectRevert();
        vault.execute(fresh);
        vm.prank(SECOND);
        vault.sign(fresh);
        vault.execute(fresh);
        require(vault.spent(day) == 36 && address(vault).balance == 264);
    }

    function testSecondCompetingLimitCannotOverrideFirst() public {
        uint256 lowerCap = ready(Treasury.Kind.Limit, 50);
        vault.execute(lowerCap);
        vm.expectRevert();
        vault.execute(raiseCap);
        require(vault.limit() == 50 && vault.spent(day) == 16);
    }

    function testFuzzExactBudgetBeforePolicyChange(bool reverse, uint8 extra) public {
        uint256 stage = ready(Treasury.Kind.Payment, 64);
        // The extra request fits the new cap but would exceed the old one after the stage payment.
        uint256 equipment = ready(Treasury.Kind.Payment, 21 + uint256(extra) % 80);
        vault.execute(reverse ? payment : stage);
        if (!reverse) {
            vm.expectRevert();
            vault.execute(equipment);
        }
        vault.execute(reverse ? stage : payment);
        require(vault.spent(day) == 100 && address(vault).balance == 200);
        vm.expectRevert();
        vault.execute(equipment);
        vault.execute(raiseCap);
        vm.expectRevert();
        vault.execute(equipment);
        require(vault.limit() == 200 && vault.spent(day) == 100);
    }
}
