// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script} from "forge-std/Script.sol";
import {PaytienceBase} from "../src/PaytienceBase.sol";
import {TestToken, TestNavFeed} from "../src/Mocks.sol";

/// Deploys PAYtience on Base Sepolia with test copies of Coinbase's tokenized stocks, each with a
/// Chainlink-shaped NAV feed seeded from Coinbase's published NAV. The operator key deploys, makes
/// markets and posts NAVs (testnet only).
contract Deploy is Script {
    struct Stock {
        string symbol;
        string name;
        int256 nav; // 8 dp
    }

    function run() external {
        uint256 key = vm.envUint("OPERATOR_KEY");
        address op = vm.addr(key);
        Stock[8] memory stocks = [
            Stock("TSLAc", "Tesla (test)", 350_40999999),
            Stock("NVDAc", "NVIDIA (test)", 127_97880785),
            Stock("AAPLc", "Apple (test)", 339_64321883),
            Stock("MSFTc", "Microsoft (test)", 441_79749638),
            Stock("AMZNc", "Amazon (test)", 253_01999999),
            Stock("GOOGLc", "Alphabet (test)", 269_58662782),
            Stock("METAc", "Meta Platforms (test)", 688_18587968),
            Stock("MSTRc", "Strategy (test)", 61_51500000)
        ];

        vm.startBroadcast(key);
        TestToken usdc = new TestToken("Test USDC", "mUSDC", 6);
        PaytienceBase pay = new PaytienceBase(address(usdc));
        pay.setMaker(op, true);
        usdc.mint(op, 50_000_000e6);
        usdc.approve(address(pay), type(uint256).max);

        string memory json = "deploy";
        vm.serializeUint(json, "chainId", block.chainid);
        vm.serializeAddress(json, "paytience", address(pay));
        vm.serializeAddress(json, "usdc", address(usdc));
        vm.serializeAddress(json, "operator", op);
        string memory list = "stocks";
        string memory listOut;
        for (uint256 i; i < stocks.length; i++) {
            TestToken t = new TestToken(stocks[i].name, stocks[i].symbol, 8);
            TestNavFeed f = new TestNavFeed(string.concat(stocks[i].symbol, " / USD NAV"), stocks[i].nav);
            pay.listAsset(address(t), address(f), 8);
            t.mint(op, 100_000e8);
            t.approve(address(pay), type(uint256).max);
            string memory row = stocks[i].symbol;
            vm.serializeAddress(row, "token", address(t));
            string memory rowOut = vm.serializeAddress(row, "feed", address(f));
            listOut = vm.serializeString(list, stocks[i].symbol, rowOut);
        }
        vm.stopBroadcast();
        string memory out = vm.serializeString(json, "stocks", listOut);
        vm.writeJson(out, "./deployments/base-sepolia.json");
    }
}
