// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script} from "forge-std/Script.sol";
import {PaytienceBase} from "../src/PaytienceBase.sol";
import {TestToken, TestNavFeed} from "../src/Mocks.sol";

/// Lists test copies of SPCXc (SpaceX) and SNDKc (Sandisk) on the deployed PaytienceBase, with
/// feeds seeded from Coinbase's Chainlink NAV feeds on Base mainnet.
contract AddStocks is Script {
    function run() external {
        uint256 key = vm.envUint("OPERATOR_KEY");
        address op = vm.addr(key);
        PaytienceBase pay = PaytienceBase(vm.envAddress("PAYTIENCE"));
        vm.startBroadcast(key);
        TestToken spcx = new TestToken("SpaceX (test)", "SPCXc", 8);
        TestNavFeed spcxFeed = new TestNavFeed("SPCXc / USD NAV", 144_33800000);
        TestToken sndk = new TestToken("Sandisk (test)", "SNDKc", 8);
        TestNavFeed sndkFeed = new TestNavFeed("SNDKc / USD NAV", 689_83999992);
        pay.listAsset(address(spcx), address(spcxFeed), 8);
        pay.listAsset(address(sndk), address(sndkFeed), 8);
        spcx.mint(op, 100_000e8);
        sndk.mint(op, 100_000e8);
        spcx.approve(address(pay), type(uint256).max);
        sndk.approve(address(pay), type(uint256).max);
        vm.stopBroadcast();

        string memory a = "SPCXc";
        vm.serializeAddress(a, "token", address(spcx));
        string memory aOut = vm.serializeAddress(a, "feed", address(spcxFeed));
        string memory b = "SNDKc";
        vm.serializeAddress(b, "token", address(sndk));
        string memory bOut = vm.serializeAddress(b, "feed", address(sndkFeed));
        string memory j = "more";
        vm.serializeString(j, "SPCXc", aOut);
        string memory out = vm.serializeString(j, "SNDKc", bOut);
        vm.writeJson(out, "./deployments/base-sepolia-more.json");
    }
}
