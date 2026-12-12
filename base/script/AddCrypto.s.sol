// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script} from "forge-std/Script.sol";
import {PaytienceBase} from "../src/PaytienceBase.sol";
import {TestToken, TestNavFeed} from "../src/Mocks.sol";

/// Lists test copies of Base's cbBTC and WETH on the deployed PaytienceBase, each with a
/// Chainlink-shaped feed seeded from Chainlink's cbBTC/USD and ETH/USD on Base mainnet.
contract AddCrypto is Script {
    function run() external {
        uint256 key = vm.envUint("OPERATOR_KEY");
        address op = vm.addr(key);
        PaytienceBase pay = PaytienceBase(vm.envAddress("PAYTIENCE"));
        vm.startBroadcast(key);
        TestToken btc = new TestToken("Coinbase Wrapped BTC (test)", "cbBTC", 8);
        TestNavFeed btcFeed = new TestNavFeed("cbBTC / USD", 47_929_12022197);
        TestToken eth = new TestToken("Wrapped Ether (test)", "WETH", 18);
        TestNavFeed ethFeed = new TestNavFeed("ETH / USD", 1_467_47577239);
        pay.listAsset(address(btc), address(btcFeed), 8);
        pay.listAsset(address(eth), address(ethFeed), 18);
        btc.mint(op, 1_000e8);
        eth.mint(op, 50_000e18);
        btc.approve(address(pay), type(uint256).max);
        eth.approve(address(pay), type(uint256).max);
        vm.stopBroadcast();

        string memory b = "cbBTC";
        vm.serializeAddress(b, "token", address(btc));
        string memory bOut = vm.serializeAddress(b, "feed", address(btcFeed));
        string memory e = "ETH";
        vm.serializeAddress(e, "token", address(eth));
        string memory eOut = vm.serializeAddress(e, "feed", address(ethFeed));
        string memory j = "crypto";
        vm.serializeString(j, "cbBTC", bOut);
        string memory out = vm.serializeString(j, "ETH", eOut);
        vm.writeJson(out, "./deployments/base-sepolia-crypto.json");
    }
}
