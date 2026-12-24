// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;
import "../contracts/Treasury.sol";

interface PaymentInputVm {
    function expectRevert() external;
}

contract PaymentInputTest {
    PaymentInputVm constant vm = PaymentInputVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    Treasury private vault;

    function setUp() public {
        address[] memory owners = new address[](2);
        owners[0] = address(this);
        owners[1] = address(81);
        vault = new Treasury(owners, 2, 100);
        payable(address(vault)).transfer(100);
    }

    function checkRejected(address target, uint256 value) private {
        vm.expectRevert();
        vault.proposePayment(target, value, block.timestamp + 1 days, "Design", Treasury.Category.Design);
        require(address(vault).balance == 100 && vault.spent(block.timestamp / 1 days) == 0);
        uint256 id = vault.proposePayment(address(83), 1, block.timestamp + 1 days, "Stage", Treasury.Category.Events);
        require(id == 0 && vault.categoryOf(id) == Treasury.Category.Events);
    }

    function testZeroAmountDoesNotCreateRequest() public {
        checkRejected(address(83), 0);
    }

    function testZeroAddressDoesNotCreateRequest() public {
        checkRejected(address(0), 20);
    }

    function testSelfPaymentDoesNotCreateRequest() public {
        checkRejected(address(vault), 20);
    }
}
