// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "../contracts/Treasury.sol";

interface RecoveryVm {
    function prank(address) external;
    function expectRevert() external;
}

contract VoteRecoveryTest {
    RecoveryVm constant vm = RecoveryVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address constant SECOND = address(81);
    address constant THIRD = address(82);
    address constant PAYEE = address(83);
    Treasury private vault;
    uint256 private payment;

    function setUp() public {
        address[] memory team = new address[](3);
        team[0] = address(this);
        team[1] = SECOND;
        team[2] = THIRD;
        vault = new Treasury(team, 2, 100);
        payable(address(vault)).transfer(100);
        payment = vault.proposePayment(PAYEE, 20, block.timestamp + 1 days, "Design", Treasury.Category.Design);
        vm.prank(SECOND);
        vault.sign(payment);
        vm.prank(SECOND);
        vault.revoke(payment);
    }

    function testThirdOwnerRestoresVoteAfterFailedExecution() public {
        vm.expectRevert();
        vault.execute(payment);
        require(!vault.get(payment).closed && vault.get(payment).votes == 1);
        require(vault.spent(block.timestamp / 1 days) == 0 && address(vault).balance == 100);
        vm.prank(THIRD);
        vault.sign(payment);
        require(!vault.approved(payment, SECOND) && vault.approved(payment, THIRD));
        uint256 beforePayment = PAYEE.balance;
        vault.execute(payment);
        require(PAYEE.balance == beforePayment + 20 && vault.get(payment).closed);
    }

    function testRevokedOwnerMayExecuteAfterReplacementVote() public {
        vm.prank(THIRD);
        vault.sign(payment);
        vm.prank(SECOND);
        vault.execute(payment);
        require(vault.get(payment).closed && !vault.approved(payment, SECOND));
        require(vault.get(payment).votes == 2 && address(vault).balance == 80);
    }

    function testCancelledPaymentCannotRecoverVotes() public {
        vault.cancel(payment);
        vm.expectRevert();
        vm.prank(THIRD);
        vault.sign(payment);
        vm.expectRevert();
        vm.prank(SECOND);
        vault.sign(payment);
        require(vault.get(payment).votes == 1 && address(vault).balance == 100);
    }

    function testFuzzRepeatedWithdrawalNeverAccumulatesVotes(uint8 rounds) public {
        for (uint256 i = 0; i < 1 + uint256(rounds) % 8; ++i) {
            vm.prank(SECOND);
            vault.sign(payment);
            require(vault.get(payment).votes == 2);
            vm.prank(SECOND);
            vault.revoke(payment);
            require(vault.get(payment).votes == 1 && !vault.approved(payment, SECOND));
        }
        vm.expectRevert();
        vault.execute(payment);
        require(address(vault).balance == 100);
    }
}
