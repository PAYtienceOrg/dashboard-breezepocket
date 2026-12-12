// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// A test token for Base Sepolia, where Coinbase's tokenized stocks and USDC test balances are not
/// freely mintable. Anyone can mint: it has no value.
contract TestToken {
    string public name;
    string public symbol;
    uint8 public immutable decimals;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    constructor(string memory name_, string memory symbol_, uint8 decimals_) {
        name = name_;
        symbol = symbol_;
        decimals = decimals_;
    }

    function mint(address to, uint256 amount) external {
        totalSupply += amount;
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        return _move(msg.sender, to, amount);
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 a = allowance[from][msg.sender];
        if (a != type(uint256).max) {
            require(a >= amount, "allowance");
            allowance[from][msg.sender] = a - amount;
        }
        return _move(from, to, amount);
    }

    function _move(address from, address to, uint256 amount) private returns (bool) {
        require(balanceOf[from] >= amount, "balance");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
        return true;
    }
}

/// A Chainlink-shaped NAV feed for Base Sepolia, which has none for tokenized stocks. Its poster
/// copies Coinbase's published NAV in; on mainnet the contract reads Coinbase's Chainlink feeds.
contract TestNavFeed {
    uint8 public constant decimals = 8;
    string public description;
    address public poster;
    int256 public answer;
    uint256 public updatedAt;
    uint80 public roundId;

    constructor(string memory description_, int256 answer_) {
        description = description_;
        poster = msg.sender;
        _set(answer_);
    }

    function setAnswer(int256 answer_) external {
        require(msg.sender == poster, "poster only");
        _set(answer_);
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (roundId, answer, updatedAt, updatedAt, roundId);
    }

    function _set(int256 a) private {
        answer = a;
        updatedAt = block.timestamp;
        roundId += 1;
    }
}
