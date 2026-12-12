// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// Chainlink's AggregatorV3Interface, the shape of Coinbase's tokenized-stock NAV feeds on Base.
interface IPriceFeed {
    function decimals() external view returns (uint8);
    function latestRoundData()
        external
        view
        returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound);
}

/**
 * PAYtience on Base: upfront yield for committing to sell a tokenized stock higher (a covered
 * call) or buy it lower (a cash-secured put).
 *
 * The market maker signs a quote off chain (EIP-712). The user opens it in one transaction: both
 * sides lock in this contract, in a position of their own, and the yield (premium) moves from the
 * maker to the user at once. After expiry anyone can settle, at the asset's NAV feed price.
 *
 * Prices and strikes are in USDC units (6 decimals) per whole token of the asset.
 */
contract PaytienceBase {
    enum Product { SellHigh, BuyLow }
    enum State { None, Open, Settled }

    struct Quote {
        address user;
        address maker;
        address asset;
        uint8 product;
        uint256 amount; // asset base units
        uint256 strike; // USDC (6 dp) per whole asset token
        uint256 premium; // USDC (6 dp) paid to the user on open
        uint64 expiry;
        uint64 validUntil;
        uint256 nonce;
    }

    struct Position {
        address user;
        address maker;
        address asset;
        uint8 product;
        uint8 state;
        bool exercised; // set on settle: true when the swap happened at the strike
        uint64 expiry;
        uint64 openedAt;
        uint256 amount;
        uint256 strike;
        uint256 premium;
        uint256 notional; // USDC locked: amount x strike
        uint256 settlePrice; // USDC (6 dp) per whole token, set on settle
    }

    struct AssetConfig {
        address feed;
        uint8 decimals;
        bool listed;
    }

    bytes32 public constant QUOTE_TYPEHASH = keccak256(
        "Quote(address user,address maker,address asset,uint8 product,uint256 amount,uint256 strike,uint256 premium,uint64 expiry,uint64 validUntil,uint256 nonce)"
    );
    bytes32 public immutable DOMAIN_SEPARATOR;
    IERC20 public immutable usdc;

    address public owner;
    mapping(address => bool) public isMaker;
    mapping(address => AssetConfig) public assets;
    mapping(address => mapping(uint256 => bool)) public nonceUsed;
    /// Governance override for an asset's settlement price at an expiry, for when its feed is frozen.
    mapping(address => mapping(uint64 => uint256)) public overridePrice;

    Position[] internal _positions;
    mapping(address => uint256[]) internal _byAccount;

    event AssetListed(address indexed asset, address feed, uint8 decimals);
    event MakerSet(address indexed maker, bool allowed);
    event Opened(uint256 indexed id, address indexed user, address indexed maker, address asset, uint8 product, uint256 amount, uint256 strike, uint256 premium, uint64 expiry);
    event Settled(uint256 indexed id, uint256 price, bool exercised, address caller);
    event PriceOverridden(address indexed asset, uint64 indexed expiry, uint256 price);

    error NotOwner();
    error UnknownAsset();
    error BadQuote(string why);
    error NotSettleable(string why);

    constructor(address usdc_) {
        usdc = IERC20(usdc_);
        owner = msg.sender;
        DOMAIN_SEPARATOR = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("PAYtience"),
                keccak256("1"),
                block.chainid,
                address(this)
            )
        );
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    // ---------------------------------------------------------------- admin

    function setMaker(address maker, bool allowed) external onlyOwner {
        isMaker[maker] = allowed;
        emit MakerSet(maker, allowed);
    }

    function listAsset(address asset, address feed, uint8 decimals) external onlyOwner {
        assets[asset] = AssetConfig(feed, decimals, true);
        emit AssetListed(asset, feed, decimals);
    }

    /// Stand-in for the 3/5 governance override on Solana: sets the price a frozen feed cannot.
    function setOverridePrice(address asset, uint64 expiry, uint256 price) external onlyOwner {
        overridePrice[asset][expiry] = price;
        emit PriceOverridden(asset, expiry, price);
    }

    function transferOwnership(address next) external onlyOwner {
        owner = next;
    }

    // ---------------------------------------------------------------- trading

    function hashQuote(Quote calldata q) public view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(
                QUOTE_TYPEHASH, q.user, q.maker, q.asset, q.product, q.amount, q.strike, q.premium, q.expiry, q.validUntil, q.nonce
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR, structHash));
    }

    /// Opens a signed quote: locks both sides and pays the yield to the user, all at once.
    function open(Quote calldata q, bytes calldata makerSig) external returns (uint256 id) {
        AssetConfig memory cfg = assets[q.asset];
        if (!cfg.listed) revert UnknownAsset();
        if (msg.sender != q.user) revert BadQuote("not your quote");
        if (!isMaker[q.maker]) revert BadQuote("unknown maker");
        if (block.timestamp > q.validUntil) revert BadQuote("quote expired");
        if (q.expiry <= block.timestamp) revert BadQuote("expiry passed");
        if (q.product > uint8(Product.BuyLow)) revert BadQuote("product");
        if (q.amount == 0 || q.strike == 0) revert BadQuote("size");
        if (nonceUsed[q.maker][q.nonce]) revert BadQuote("nonce used");
        if (_recover(hashQuote(q), makerSig) != q.maker) revert BadQuote("bad signature");
        nonceUsed[q.maker][q.nonce] = true;

        uint256 notional = (q.amount * q.strike) / (10 ** cfg.decimals);
        if (notional == 0) revert BadQuote("size");

        if (q.product == uint8(Product.SellHigh)) {
            _pull(IERC20(q.asset), q.user, q.amount);
            _pull(usdc, q.maker, notional);
        } else {
            _pull(usdc, q.user, notional);
            _pull(IERC20(q.asset), q.maker, q.amount);
        }
        // The yield, upfront.
        if (q.premium > 0) _require(usdc.transferFrom(q.maker, q.user, q.premium));

        id = _positions.length;
        _positions.push(
            Position({
                user: q.user,
                maker: q.maker,
                asset: q.asset,
                product: q.product,
                state: uint8(State.Open),
                exercised: false,
                expiry: q.expiry,
                openedAt: uint64(block.timestamp),
                amount: q.amount,
                strike: q.strike,
                premium: q.premium,
                notional: notional,
                settlePrice: 0
            })
        );
        _byAccount[q.user].push(id);
        _byAccount[q.maker].push(id);
        emit Opened(id, q.user, q.maker, q.asset, q.product, q.amount, q.strike, q.premium, q.expiry);
    }

    /// Anyone can settle once the position has expired and its asset has a price at or after expiry.
    function settle(uint256 id) external {
        if (id >= _positions.length) revert NotSettleable("no such position");
        Position storage p = _positions[id];
        if (p.state != uint8(State.Open)) revert NotSettleable("not open");
        if (block.timestamp < p.expiry) revert NotSettleable("not expired");
        uint256 price = settlementPrice(p.asset, p.expiry);

        bool exercised = p.product == uint8(Product.SellHigh) ? price >= p.strike : price <= p.strike;
        p.state = uint8(State.Settled);
        p.exercised = exercised;
        p.settlePrice = price;

        IERC20 asset = IERC20(p.asset);
        if (p.product == uint8(Product.SellHigh)) {
            // Exercised: the user sold at the strike. Otherwise each side takes its own back.
            _require(usdc.transfer(exercised ? p.user : p.maker, p.notional));
            _require(asset.transfer(exercised ? p.maker : p.user, p.amount));
        } else {
            // Exercised: the user bought at the strike. Otherwise each side takes its own back.
            _require(asset.transfer(exercised ? p.user : p.maker, p.amount));
            _require(usdc.transfer(exercised ? p.maker : p.user, p.notional));
        }
        emit Settled(id, price, exercised, msg.sender);
    }

    /// The price an expiry settles at: the governance override if set, else the feed's, which must
    /// have been updated at or after expiry.
    function settlementPrice(address asset, uint64 expiry) public view returns (uint256) {
        uint256 o = overridePrice[asset][expiry];
        if (o != 0) return o;
        AssetConfig memory cfg = assets[asset];
        if (!cfg.listed) revert UnknownAsset();
        IPriceFeed feed = IPriceFeed(cfg.feed);
        (, int256 answer,, uint256 updatedAt,) = feed.latestRoundData();
        if (answer <= 0) revert NotSettleable("no price");
        if (updatedAt < expiry) revert NotSettleable("no price since expiry");
        uint8 fd = feed.decimals();
        return fd >= 6 ? uint256(answer) / (10 ** (fd - 6)) : uint256(answer) * (10 ** (6 - fd));
    }

    // ---------------------------------------------------------------- views

    function positionCount() external view returns (uint256) {
        return _positions.length;
    }

    function getPosition(uint256 id) external view returns (Position memory) {
        return _positions[id];
    }

    /// Every position an account is the user or maker of, with their ids.
    function positionsOf(address account) external view returns (uint256[] memory ids, Position[] memory list) {
        ids = _byAccount[account];
        list = new Position[](ids.length);
        for (uint256 i; i < ids.length; i++) list[i] = _positions[ids[i]];
    }

    // ---------------------------------------------------------------- internal

    function _pull(IERC20 token, address from, uint256 amount) private {
        _require(token.transferFrom(from, address(this), amount));
    }

    function _require(bool ok) private pure {
        require(ok, "transfer failed");
    }

    function _recover(bytes32 digest, bytes calldata sig) private pure returns (address) {
        if (sig.length != 65) return address(0);
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(sig.offset)
            s := calldataload(add(sig.offset, 32))
            v := byte(0, calldataload(add(sig.offset, 64)))
        }
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) return address(0);
        if (v < 27) v += 27;
        return ecrecover(digest, v, r, s);
    }
}
