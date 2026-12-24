// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;
import "../contracts/Treasury.sol";

interface WithdrawalVm {
    function prank(address) external;
    function expectRevert() external;
}

contract WithdrawalRulesTest {
    WithdrawalVm constant vm = WithdrawalVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address constant SECOND = address(81);
    Treasury private vault;
    uint256 private payment;

    function setUp() public {
        address[] memory owners = new address[](2);
        owners[0] = address(this);
        owners[1] = SECOND;
        vault = new Treasury(owners, 2, 100);
        payment = vault.proposePayment(address(83), 20, block.timestamp + 1 days, "Design", Treasury.Category.Design);
    }

    function testCannotWithdrawBeforeSigning() public {
        vm.expectRevert();
        vm.prank(SECOND);
        vault.revoke(payment);
        require(vault.get(payment).votes == 1 && vault.approved(payment, address(this)));
        require(!vault.approved(payment, SECOND));
    }

    function testDoubleWithdrawalLeavesOtherVoteIntact() public {
        vm.prank(SECOND);
        vault.sign(payment);
        vault.revoke(payment);
        vm.expectRevert();
        vault.revoke(payment);
        require(vault.get(payment).votes == 1 && vault.approved(payment, SECOND));
        require(!vault.approved(payment, address(this)));
    }

    function testCannotWithdrawFromCancelledPayment() public {
        vm.prank(SECOND);
        vault.sign(payment);
        vault.cancel(payment);
        vm.expectRevert();
        vm.prank(SECOND);
        vault.revoke(payment);
        require(vault.get(payment).votes == 2 && vault.get(payment).closed);
        require(vault.approved(payment, SECOND));
    }
}
