// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;
import "../contracts/Treasury.sol";

interface QueueVm {
    function prank(address) external;
    function warp(uint256) external;
    function expectRevert() external;
}

contract PaymentQueueTest {
    QueueVm private constant vm = QueueVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant second = address(301);
    address private constant recipient = address(302);
    Treasury private vault;

    function setUp() public {
        vm.warp(86400 + 3600);
        address[] memory team = new address[](2);
        team[0] = address(this);
        team[1] = second;
        vault = new Treasury(team, 2, 100);
        payable(address(vault)).transfer(180);
    }

    function ready(uint256 amount) private returns (uint256 id) {
        id = vault.proposePayment(recipient, amount, block.timestamp + 2 days, "Venue", Treasury.Category.Events);
        vm.prank(second);
        vault.sign(id);
    }

    function testDayChangeKeepsApprovedPaymentAvailable() public {
        vault.execute(ready(16));
        uint256 first = ready(64);
        uint256 next = ready(44);
        vault.execute(first);
        vm.expectRevert();
        vault.execute(next);
        require(vault.spent(1) == 80 && !vault.get(next).closed && vault.get(next).votes == 2);
        vm.warp(2 days);
        vault.execute(next);
        require(vault.spent(1) == 80 && vault.spent(2) == 44 && recipient.balance == 124);
    }

    function testExactFitAfterEarlierExpense() public {
        vault.execute(ready(16));
        uint256 first = ready(64);
        uint256 secondId = ready(20);
        vault.execute(secondId);
        vault.execute(first);
        require(vault.spent(1) == 100 && recipient.balance == 100);
    }

    function testDepositDoesNotRestoreDailyLimit() public {
        uint256 next = ready(1);
        vault.execute(ready(100));
        payable(address(vault)).transfer(1000);
        vm.expectRevert();
        vault.execute(next);
        require(vault.spent(1) == 100 && address(vault).balance == 1080 && !vault.get(next).closed);
    }

    function testFuzzPaymentOrder(uint8 x, uint8 y, bool reverse) public {
        uint256 a = 1 + uint256(x) % 100;
        uint256 b = 1 + uint256(y) % 100;
        uint256 left = ready(a);
        uint256 right = ready(b);
        vault.execute(reverse ? right : left);
        uint256 pending = reverse ? left : right;
        if (a + b > 100) vm.expectRevert();
        vault.execute(pending);
        uint256 paid = a + b <= 100 ? a + b : (reverse ? b : a);
        require(vault.get(pending).closed == (a + b <= 100));
        require(vault.spent(1) == paid && recipient.balance == paid && address(vault).balance == 180 - paid);
    }
}
