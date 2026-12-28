# GIWA PUMP

A browser launchpad for GIWA Sepolia using the official Ammora TypeScript SDK deployment catalog.

## Pinned stack

- `@ammora-protocol/sdk`: **0.4.4** (exact pin)
- `viem`: 2.55.18 (exact pin)
- Chain ID: `91342`
- Deployment: `giwaSepoliaAutoRouteDeployment` from the SDK
- Launch protocol: V4

The project intentionally does not copy old contract addresses or the archive's `runtime-pins.giwa.json` (that snapshot identifies SDK 0.3.1). It selects the SDK's own pinned deployment catalog and calls `verifyAmmoraV4CoreAtBlock` before reads, previews and writes.

## Local setup

Use Node.js 24 (or the Node version required by the current SDK release):

```bash
npm install --save-exact @ammora-protocol/sdk@0.4.4
npm install --save-exact viem@2.55.18 react@19.1.0 react-dom@19.1.0
npm install --save-dev --save-exact typescript@5.9.2 vite@6.3.5 @vitejs/plugin-react@4.7.0 @types/react@19.1.8 @types/react-dom@19.1.7
npm run dev
```

Open the local Vite URL and connect an EIP-1193 wallet (MetaMask is supported). The app requests the GIWA Sepolia chain (91342). Fund the wallet with GIWA Sepolia test ETH for gas and obtain the quote-token/base-token assets required by the selected Config and curve.

Build for static hosting:

```bash
npm run build
npm run preview
```

## Testnet walkthrough

1. Connect the operator wallet. The app reads the SDK deployment catalog and verifies the V4 Registry, Factory, Graduation Adapter and fee policy against the selected finalized block.
2. In **Launch**, choose an enabled on-chain Config template. The app derives a new concentrated-graduation Config with the official SDK curve and deposit helpers. Fee schedule, Creator split, LP allocations, locks and vesting are inherited. The connected operator is set as Config owner and partner fee beneficiary.
3. Review the Config fee terms. `preferredOwnerFeePercent: 1.5` is treated as a preference, not as permission to invent a contract fee. No 1.5% owner-fee field is written. Only an enabled on-chain template's actual fee schedule is selectable.
4. Click **Preview new Config**. The app builds the SDK Config transaction, estimates gas and shows the recipients and inherited fee terms. Click **Review & confirm**, then **I confirm** to request the wallet signature. Save the confirmed Config ID.
5. Select the confirmed Config ID, enter token name, symbol and a hosted metadata URI. **Preview token creation** reads the Config at a finalized block, builds `buildCreateAmmoraV4Launch`, simulates and estimates gas. Confirm explicitly to sign. Token and curve addresses are decoded from the canonical receipt.
6. In **Trade**, enter the returned curve address and load it. Choose Buy or Sell and enter the exact input amount. The app uses `AmmoraV4LaunchCurveClient.inspectExactInputAtBlock`, checks factory/token/fee-policy binding and terminal-dust conditions, and previews output, minimum output, fee, allowance and gas.
7. If allowance is insufficient, the first confirmation submits only an exact ERC-20 approval. After its receipt, quote again at a fresh block; the swap is not automatically sent. Confirm the new swap preview separately.
8. In **Graduation**, read the curve state. Migration is available only at `ReadyToMigrate`. The app uses `planMigrateAtBlock`, simulates and estimates the separate migration transaction, then requests a signature only after explicit confirmation. The canonical pool is read from the migration receipt.

## Safety boundaries

- No private key is requested, stored or embedded in this browser app.
- All writes start as previews. No transaction is submitted on page load or after a quote refresh.
- Every write is simulated and gas-estimated before the confirmation button is shown; the app re-verifies the deployment and simulates again immediately before sending.
- Approval is exact-input only, never unlimited. The swap requires a fresh quote after approval.
- Curve trades reject terminal-dust and unexpected partial-fill cases.
- Final buy and migration are separate; this app does not automatically execute a final buy.
- This is testnet software. Do not use real funds. SDK release docs warn that the 0.x API and ABI may change and the protocol has not announced a mainnet deployment or independent security audit.

## Compatibility note

The uploaded official examples archive pins SDK 0.4.3. This project honors the requested exact 0.4.4 pin and uses the documented public V4 exports, but the environment used to assemble this archive did not have network access to install the npm package or run `tsc` against its 0.4.4 declarations. Run `npm install` and `npm run build` locally; if TypeScript reports a declaration mismatch, resolve it against the installed 0.4.4 declarations rather than substituting guessed methods or copying the 0.3.1 runtime pins.
