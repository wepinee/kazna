// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;
import "../contracts/Treasury.sol";

interface QuorumVm {
    function prank(address) external;
    function expectRevert() external;
}

contract QuorumScenariosTest {
    QuorumVm private constant vm = QuorumVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant recipient = address(200);
    Treasury private vault;
    address[] private owners;

    function start(uint256 count, uint256 required) private {
        owners.push(address(this));
        for (uint256 i = 1; i < count; i++) {
            owners.push(address(uint160(i + 100)));
        }
        vault = new Treasury(owners, required, 0);
        payable(address(vault)).transfer(50);
    }

    function request() private returns (uint256) {
        return vault.proposePayment(recipient, 10, block.timestamp + 1000, "Design", Treasury.Category.Design);
    }

    function vote(uint256 id, uint256 index) private {
        vm.prank(owners[index]);
        vault.sign(id);
    }

    function testFuzzQuorumBoundary(uint8 n, uint8 m) public {
        uint256 size = 2 + uint256(n) % 19;
        uint256 required = 2 + uint256(m) % (size - 1);
        start(size, required);
        uint256 id = request();
        for (uint256 i = 1; i < required - 1; i++) {
            vote(id, i);
        }
        require(vault.get(id).votes == required - 1);
        vm.expectRevert();
        vault.execute(id);
        require(recipient.balance == 0 && !vault.get(id).closed);
        vote(id, required - 1);
        vault.execute(id);
        require(vault.get(id).votes == required && recipient.balance == 10);
    }

    function testSurplusVoteCanBeWithdrawnWithoutLosingQuorum() public {
        start(3, 2);
        uint256 id = request();
        vote(id, 1);
        vote(id, 2);
        vault.revoke(id);
        require(!vault.approved(id, address(this)) && vault.get(id).votes == 2);
        vm.prank(owners[2]);
        vault.execute(id);
        require(recipient.balance == 10);
    }

    function testAuthorCanWithdrawAndAnotherOwnerCompletesQuorum() public {
        start(4, 3);
        uint256 id = request();
        vote(id, 1);
        vote(id, 2);
        vault.revoke(id);
        vm.expectRevert();
        vault.execute(id);
        vote(id, 3);
        vault.execute(id);
        require(!vault.approved(id, address(this)) && vault.get(id).votes == 3);
    }

    function testVotesDoNotMigrateWhenThresholdFalls() public {
        start(3, 3);
        uint256 oldId = request();
        vote(oldId, 1);
        uint256 change =
            vault.propose(Treasury.Kind.Threshold, address(0), address(0), 2, block.timestamp + 1000, "New quorum");
        vote(change, 1);
        vote(change, 2);
        vault.execute(change);
        require(vault.threshold() == 2 && vault.get(oldId).votes == 2);
        vm.expectRevert();
        vault.execute(oldId);
        uint256 fresh = request();
        require(!vault.approved(fresh, owners[1]) && vault.get(fresh).votes == 1);
        vote(fresh, 1);
        vault.execute(fresh);
        require(recipient.balance == 10);
    }
}
