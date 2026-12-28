// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

contract Treasury {
    enum Category {
        Other,
        Design,
        Development,
        Events,
        Equipment
    }
    mapping(uint256 => Category) public categoryOf;

    enum Kind {
        Payment,
        Replace,
        Threshold,
        Limit,
        AddOwner,
        RemoveOwner
    }

    struct Request {
        Kind kind;
        address author;
        address target;
        address previous;
        uint256 value;
        uint256 deadline;
        uint256 epoch;
        uint256 votes;
        bool closed;
        string memo;
    }

    address[] public owners;
    mapping(address => bool) public member;
    uint256 public threshold;
    uint256 public limit;
    uint256 public epoch;
    mapping(uint256 => uint256) public spent;
    Request[] private requests;
    mapping(uint256 => mapping(address => bool)) public approved;

    event Deposit(address indexed actor, uint256 amount);
    event Created(address indexed actor, uint256 id);
    event Signed(address indexed actor, uint256 id);
    event Revoked(address indexed actor, uint256 id);
    event Cancelled(address indexed actor, uint256 id);
    event Executed(address indexed actor, uint256 id);

    constructor(address[] memory team, uint256 required, uint256 cap) {
        require(required >= 2 && required <= team.length && team.length <= 20);
        for (uint256 i; i < team.length; i++) {
            address who = team[i];
            require(who != address(0) && !member[who] && who != address(this));
            member[who] = true;
        }
        owners = team;
        threshold = required;
        limit = cap;
    }

    receive() external payable {
        emit Deposit(msg.sender, msg.value);
    }

    function teamList() external view returns (address[] memory) {
        return owners;
    }

    function get(uint256 id) external view returns (Request memory) {
        return requests[id];
    }

    modifier active(uint256 id) {
        Request storage r = requests[id];
        require(member[msg.sender] && !r.closed && r.epoch == epoch && block.timestamp < r.deadline);
        _;
    }

    function proposePayment(address target, uint256 value, uint256 deadline, string calldata memo, Category category)
        external
        returns (uint256 id)
    {
        id = propose(Kind.Payment, target, address(0), value, deadline, memo);
        categoryOf[id] = category;
    }

    function propose(Kind kind, address target, address previous, uint256 value, uint256 deadline, string calldata memo)
        public
        returns (uint256 id)
    {
        require(member[msg.sender] && deadline > block.timestamp && bytes(memo).length > 0 && bytes(memo).length <= 256);
        if (kind == Kind.Payment) require(value > 0 && target != address(0) && target != address(this));

        if (kind == Kind.Replace || kind == Kind.AddOwner) {
            require(!member[target] && target != address(0) && target != address(this));
        }

        if (kind == Kind.Replace || kind == Kind.RemoveOwner) require(member[previous]);

        if (kind == Kind.AddOwner) require(owners.length < 20);

        if (kind == Kind.RemoveOwner) require(owners.length > threshold);

        if (kind == Kind.Threshold) require(value >= 2 && value <= owners.length);

        id = requests.length;
        requests.push(Request(kind, msg.sender, target, previous, value, deadline, epoch, 1, false, memo));
        approved[id][msg.sender] = true;
        emit Created(msg.sender, id);
        emit Signed(msg.sender, id);
    }

    function sign(uint256 id) external active(id) {
        require(!approved[id][msg.sender]);
        approved[id][msg.sender] = true;
        requests[id].votes++;
        emit Signed(msg.sender, id);
    }

    function revoke(uint256 id) external active(id) {
        require(approved[id][msg.sender]);
        approved[id][msg.sender] = false;
        requests[id].votes--;
        emit Revoked(msg.sender, id);
    }

    function cancel(uint256 id) external active(id) {
        require(requests[id].author == msg.sender);
        requests[id].closed = true;
        emit Cancelled(msg.sender, id);
    }

    function execute(uint256 id) external active(id) {
        Request storage r = requests[id];
        require(r.votes >= threshold);
        r.closed = true;
        if (r.kind == Kind.Payment) {
            uint256 day = block.timestamp / 1 days;
            spent[day] += r.value;
            require(limit == 0 || spent[day] <= limit);
            emit Executed(msg.sender, id);
            (bool ok,) = payable(r.target).call{value: r.value}("");
            require(ok);
            return;
        }

        // A new policy invalidates every outstanding vote under the old one.
        epoch++;
        if (r.kind == Kind.AddOwner) {
            owners.push(r.target);
            member[r.target] = true;
        } else if (r.kind == Kind.Replace || r.kind == Kind.RemoveOwner) {
            member[r.previous] = false;
            for (uint256 i; i < owners.length; i++) {
                if (owners[i] != r.previous) continue;
                if (r.kind == Kind.Replace) {
                    owners[i] = r.target;
                    member[r.target] = true;
                } else {
                    owners[i] = owners[owners.length - 1];
                    owners.pop();
                }
                break;
            }
        } else if (r.kind == Kind.Threshold) {
            threshold = r.value;
        } else {
            limit = r.value;
        }

        emit Executed(msg.sender, id);
    }
}

contract TreasuryFactory {
    event Launched(address indexed actor, address treasury);

    function create(address[] calldata team, uint256 required, uint256 cap) external returns (Treasury treasury) {
        treasury = new Treasury(team, required, cap);
        emit Launched(msg.sender, address(treasury));
    }
}
