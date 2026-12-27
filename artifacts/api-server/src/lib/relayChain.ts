// The relayer's view of BSC testnet, signing with RELAYER_PRIVATE_KEY.
import { Contract, Interface, JsonRpcProvider, Wallet, keccak256 } from "ethers";
import type { RelayChain } from "./relay";

const ABI = [
  "function publicKeyHash() view returns (bytes32)",
  "function nonce() view returns (uint256)",
  "function actionDigest(address,uint256,bytes,uint256,uint256) view returns (bytes32)",
  "function tokenDigest(address,address,uint256,uint256,uint256) view returns (bytes32)",
  "function cancelDigest(uint256) view returns (bytes32)",
  "function execute(bytes,bytes,address,uint256,bytes,uint256)",
  "function executeTokenTransfer(bytes,bytes,address,address,uint256,uint256)",
  "function cancelRotate(bytes,bytes,uint256)",
  "function agentSession(bytes32) view returns (bool,uint256,uint256,uint64,uint256,uint256)",
  "function agentDigest(bytes32,address,uint256,uint256,uint256) view returns (bytes32)",
  "function executeAsAgent(bytes,bytes,address,uint256,uint256)",
  "error UnknownAgent()", "error AgentExpired()",
  "error Expired()", "error WrongKey()", "error OverLimit()", "error OverPeriodLimit()", "error TooManyPayments()",
  "error NotAllowed()", "error BadSignature()", "error CallFailed()", "error CalldataNotAllowed()", "error NotAToken()",
  "error NothingPending()", "error BadPolicy()",
];

export const TESTNET_EXPLORER = "https://testnet.bscscan.com";

export function relayerChain(privateKey: string): RelayChain & { address: string } {
  const provider = new JsonRpcProvider(process.env["BSC_TESTNET_RPC"] ?? "https://data-seed-prebsc-1-s1.bnbchain.org:8545", 97, { staticNetwork: true });
  const wallet = new Wallet(privateKey, provider);
  const iface = new Interface(ABI);
  const method = (account: string, name: string) => new Contract(account, ABI, wallet).getFunction(name);
  return {
    address: wallet.address,
    codeHash: async (account) => keccak256(await provider.getCode(account)),
    read: (account, name, args = []) => method(account, name)(...args),
    async simulate(account, name, args) {
      try {
        await method(account, name).staticCall(...args);
        return null;
      } catch (error) {
        const data = (error as { data?: string }).data;
        // A network failure is not a verdict on the action.
        if ((error as { code?: string }).code !== "CALL_EXCEPTION") throw error;
        return (data && iface.parseError(data)?.name) || "reverted";
      }
    },
    estimateGas: (account, name, args) => method(account, name).estimateGas(...args),
    gasPrice: async () => (await provider.getFeeData()).gasPrice ?? 0n,
    send: async (account, name, args, gasLimit) => (await method(account, name)(...args, { gasLimit })).hash as string,
  };
}
