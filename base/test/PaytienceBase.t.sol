// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PaytienceBase} from "../src/PaytienceBase.sol";
import {TestToken, TestNavFeed} from "../src/Mocks.sol";

contract PaytienceBaseTest is Test {
    PaytienceBase pay;
    TestToken usdc;
    TestToken tsla;
    TestNavFeed feed;
    uint256 makerKey = 0xA11CE;
    address maker;
    address user = address(0xB0B);

    function setUp() public {
        maker = vm.addr(makerKey);
        usdc = new TestToken("Test USDC", "mUSDC", 6);
        tsla = new TestToken("Tesla (test)", "TSLAc", 8);
        feed = new TestNavFeed("TSLAc / USD", 350e8);
        pay = new PaytienceBase(address(usdc));
        pay.setMaker(maker, true);
        pay.listAsset(address(tsla), address(feed), 8);

        usdc.mint(maker, 1_000_000e6);
        tsla.mint(maker, 1_000e8);
        usdc.mint(user, 100_000e6);
        tsla.mint(user, 10e8);
        vm.prank(maker);
        usdc.approve(address(pay), type(uint256).max);
        vm.prank(maker);
        tsla.approve(address(pay), type(uint256).max);
        vm.prank(user);
        usdc.approve(address(pay), type(uint256).max);
        vm.prank(user);
        tsla.approve(address(pay), type(uint256).max);
    }

    function _quote(uint8 product, uint256 strike, uint256 nonce) internal view returns (PaytienceBase.Quote memory q) {
        q = PaytienceBase.Quote({
            user: user,
            maker: maker,
            asset: address(tsla),
            product: product,
            amount: 2e8,
            strike: strike,
            premium: 5e6,
            expiry: uint64(block.timestamp + 300),
            validUntil: uint64(block.timestamp + 30),
            nonce: nonce
        });
    }

    function _sign(PaytienceBase.Quote memory q, uint256 key) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, pay.hashQuote(q));
        return abi.encodePacked(r, s, v);
    }

    function _open(PaytienceBase.Quote memory q) internal returns (uint256) {
        bytes memory sig = _sign(q, makerKey);
        vm.prank(user);
        return pay.open(q, sig);
    }

    function test_sellHigh_paysYieldUpfront_andSellsWhenAboveStrike() public {
        uint256 id = _open(_quote(0, 360e6, 1));
        assertEq(usdc.balanceOf(user), 100_005e6, "yield upfront");
        assertEq(tsla.balanceOf(user), 8e8);
        vm.warp(block.timestamp + 301);
        feed.setAnswer(370e8);
        pay.settle(id);
        assertEq(usdc.balanceOf(user), 100_005e6 + 720e6, "sold 2 at 360");
        assertEq(tsla.balanceOf(maker), 1_002e8);
        assertTrue(pay.getPosition(id).exercised);
    }

    function test_sellHigh_keepsAssetBelowStrike() public {
        uint256 id = _open(_quote(0, 360e6, 1));
        vm.warp(block.timestamp + 301);
        feed.setAnswer(355e8);
        pay.settle(id);
        assertEq(tsla.balanceOf(user), 10e8);
        assertEq(usdc.balanceOf(user), 100_005e6);
        assertFalse(pay.getPosition(id).exercised);
    }

    function test_buyLow_buysWhenBelowStrike() public {
        uint256 id = _open(_quote(1, 340e6, 1));
        assertEq(usdc.balanceOf(user), 100_000e6 - 680e6 + 5e6);
        vm.warp(block.timestamp + 301);
        feed.setAnswer(330e8);
        pay.settle(id);
        assertEq(tsla.balanceOf(user), 12e8);
        assertEq(usdc.balanceOf(maker), 1_000_000e6 - 5e6 + 680e6);
    }

    function test_buyLow_refundsAboveStrike() public {
        uint256 id = _open(_quote(1, 340e6, 1));
        vm.warp(block.timestamp + 301);
        feed.setAnswer(345e8);
        pay.settle(id);
        assertEq(usdc.balanceOf(user), 100_005e6);
        assertEq(tsla.balanceOf(maker), 1_000e8);
    }

    function test_revert_replayedNonce() public {
        PaytienceBase.Quote memory q = _quote(0, 360e6, 7);
        _open(q);
        bytes memory sig = _sign(q, makerKey);
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(PaytienceBase.BadQuote.selector, "nonce used"));
        pay.open(q, sig);
    }

    function test_revert_expiredQuote() public {
        PaytienceBase.Quote memory q = _quote(0, 360e6, 1);
        bytes memory sig = _sign(q, makerKey);
        vm.warp(block.timestamp + 31);
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(PaytienceBase.BadQuote.selector, "quote expired"));
        pay.open(q, sig);
    }

    function test_revert_badSignature() public {
        PaytienceBase.Quote memory q = _quote(0, 360e6, 1);
        bytes memory sig = _sign(q, 0xBAD);
        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(PaytienceBase.BadQuote.selector, "bad signature"));
        pay.open(q, sig);
    }

    function test_revert_someoneElseOpens() public {
        PaytienceBase.Quote memory q = _quote(0, 360e6, 1);
        bytes memory sig = _sign(q, makerKey);
        vm.expectRevert(abi.encodeWithSelector(PaytienceBase.BadQuote.selector, "not your quote"));
        pay.open(q, sig);
    }

    function test_revert_settleEarly_andStalePrice() public {
        uint256 id = _open(_quote(0, 360e6, 1));
        vm.expectRevert(abi.encodeWithSelector(PaytienceBase.NotSettleable.selector, "not expired"));
        pay.settle(id);
        vm.warp(block.timestamp + 301);
        vm.expectRevert(abi.encodeWithSelector(PaytienceBase.NotSettleable.selector, "no price since expiry"));
        pay.settle(id);
    }

    function test_overridePrice_settlesFrozenFeed() public {
        PaytienceBase.Quote memory q = _quote(0, 360e6, 1);
        uint256 id = _open(q);
        vm.warp(block.timestamp + 301);
        pay.setOverridePrice(address(tsla), q.expiry, 400e6);
        pay.settle(id);
        assertEq(pay.getPosition(id).settlePrice, 400e6);
        vm.expectRevert(abi.encodeWithSelector(PaytienceBase.NotSettleable.selector, "not open"));
        pay.settle(id);
    }

    function test_positionsOf() public {
        _open(_quote(0, 360e6, 1));
        _open(_quote(1, 340e6, 2));
        (uint256[] memory ids,) = pay.positionsOf(user);
        assertEq(ids.length, 2);
        (ids,) = pay.positionsOf(maker);
        assertEq(ids.length, 2);
    }
}
