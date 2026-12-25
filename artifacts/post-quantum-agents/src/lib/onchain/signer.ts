import { BrowserProvider, type Eip1193Provider } from 'ethers';
import { TESTNET } from './account';

const HEX_CHAIN = '0x61';

type Injected = Eip1193Provider & { on?: (event: string, fn: () => void) => void; removeListener?: (event: string, fn: () => void) => void };
export const injected = (): Injected | undefined => {
  const w = window as unknown as { ethereum?: Injected; binancew3w?: { ethereum?: Injected } };
  return w.ethereum ?? w.binancew3w?.ethereum;
};

/** Asks the wallet to use BSC testnet, then returns a signer. Called before every transaction. */
export async function testnetSigner() {
  const wallet = injected();
  if (!wallet) throw new Error('NO_WALLET');
  await wallet.request({ method: 'eth_requestAccounts' });
  if ((await wallet.request({ method: 'eth_chainId' })) !== HEX_CHAIN) {
    try {
      await wallet.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: HEX_CHAIN }] });
    } catch (error) {
      if ((error as { code?: number }).code === 4001) throw error;
      await wallet.request({
        method: 'wallet_addEthereumChain',
        params: [{
          chainId: HEX_CHAIN, chainName: 'BNB Smart Chain Testnet',
          nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 },
          rpcUrls: [TESTNET.rpc], blockExplorerUrls: [TESTNET.explorer],
        }],
      });
    }
    if ((await wallet.request({ method: 'eth_chainId' })) !== HEX_CHAIN) throw new Error('WRONG_NETWORK');
  }
  return new BrowserProvider(wallet, TESTNET.chainId).getSigner();
}
