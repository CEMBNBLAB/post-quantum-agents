
import { ethers } from 'ethers';

export const FLAP_PORTAL = '0x000042108465206185A077Edc3F3fd2b49060000';

/** Set after the Flap demo vault is deployed. */
export const FLAP_DEMO_VAULT = '0x4273bE6a3a7D81355fd68588E8D2C6d17393FDb3';

/** Example Flap Pool Launch token on BSC testnet (Pentaseal, PSEAL). */
export const FLAP_EXAMPLE_TOKEN = '0xA85Ff926c152383C344e5eD0Cf6b961da4437777';

const portalIface = new ethers.Interface([
  'function swapExactInput((address inputToken, address outputToken, uint256 inputAmount, uint256 minOutputAmount, bytes permitData) params) payable returns (uint256 outputAmount)',
]);

export function encodeFlapLaunchBuy(params: {
  token: string;
  inputAmountWei: string;
  minOutputAmountWei: string;
}): `0x${string}` {
  return portalIface.encodeFunctionData('swapExactInput', [
    {
      inputToken: ethers.ZeroAddress,
      outputToken: ethers.getAddress(params.token),
      inputAmount: BigInt(params.inputAmountWei),
      minOutputAmount: BigInt(params.minOutputAmountWei),
      permitData: '0x',
    },
  ]) as `0x${string}`;
}

export interface FlapLaunchBuyQuote {
  readonly chainId: number;
  readonly portal: string;
  readonly demoVault: string;
  readonly token: string;
  readonly symbol: string;
  readonly decimals: number;
  readonly amountIn: string;
  readonly amountInWei: string;
  readonly amountOutWei: string;
  readonly amountOutMinWei: string;
  readonly amountOut: string;
  readonly amountOutMin: string;
  readonly slippageBps: number;
  readonly calldata: `0x${string}`;
  readonly selector: string;
  readonly testnetNotice: string;
  readonly quotedAtMs: number;
}
