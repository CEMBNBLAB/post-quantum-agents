// The relayer's view of BNB Chain, signing with RELAYER_PRIVATE_KEY. Testnet (97) unless BSC_CHAIN_ID says 56.
import { Contract, Interface, JsonRpcProvider, Wallet, ZeroHash, decodeBytes32String, keccak256 } from "ethers";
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
  "function executeAsAgentChecked(bytes,bytes,address,uint256,uint256) returns (bool,bytes32)",
  "function agentTokenDigest(bytes32,address,address,uint256,uint256,uint256) view returns (bytes32)",
  "function agentCallDigest(bytes32,address,uint256,bytes,uint256,uint256,uint256) view returns (bytes32)",
  "function executeTokenAsAgentChecked(bytes,bytes,address,address,uint256,uint256) returns (bool,bytes32)",
  "function executeCallAsAgentChecked(bytes,bytes,address,uint256,bytes,uint256,uint256) returns (bool,bytes32)",
  "function vaultFrozen() view returns (bool)",
  "function recoveryNonce() view returns (uint256)",
  "function unfreezeRequestNonce() view returns (uint256)",
  "function strikeCount() view returns (uint256)",
  "function slhDsaPublicKey() view returns (bytes32)",
  "function unfreezeDigest(uint8,uint256) view returns (bytes32)",
  "function requestUnfreezeDigest(uint256) view returns (bytes32)",
  "function unfreezeVault(uint8,bytes,bytes,uint256)",
  "function requestUnfreeze(bytes,bytes,uint256)",
  "error ColdKeyRequired()", "error ColdKeyAlreadySet()", "error NoSlhKey()", "error AlreadyPending()", "error Reentrancy()",
  "error UnknownAgent()", "error AgentExpired()",
  "error Expired()", "error WrongKey()", "error OverLimit()", "error OverPeriodLimit()", "error TooManyPayments()",
  "error NotAllowed()", "error BadSignature()", "error CallFailed()", "error CalldataNotAllowed()", "error NotAToken()",
  "error NothingPending()", "error BadPolicy()", "error VaultFrozen()",
];

const NETWORKS = {
  97: { env: "BSC_TESTNET_RPC", rpc: "https://data-seed-prebsc-1-s1.bnbchain.org:8545", explorer: "https://testnet.bscscan.com" },
  56: { env: "BSC_MAINNET_RPC", rpc: "https://bsc-dataseed.bnbchain.org", explorer: "https://bscscan.com" },
} as const;

/** Throws on any other chain ID, so a typing mistake cannot pick a network. */
export function relayNetwork(env: Record<string, string | undefined> = process.env) {
  const id = env["BSC_CHAIN_ID"]?.trim() || "97";
  if (id !== "97" && id !== "56") throw new Error("BSC_CHAIN_ID must be 97 or 56");
  const n = NETWORKS[id];
  return { chainId: Number(id), rpc: env[n.env] ?? n.rpc, explorer: n.explorer };
}

export function relayerChain(privateKey: string): RelayChain & { address: string; balance(): Promise<bigint> } {
  const { rpc, chainId } = relayNetwork();
  const provider = new JsonRpcProvider(rpc, chainId, { staticNetwork: true });
  const wallet = new Wallet(privateKey, provider);
  const iface = new Interface(ABI);
  const method = (account: string, name: string) => new Contract(account, ABI, wallet).getFunction(name);
  return {
    address: wallet.address,
    balance: () => provider.getBalance(wallet.address),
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
    async violation(account, args, name) {
      const [executed, code] = (await method(account, name).staticCall(...args)) as [boolean, string];
      return executed || code === ZeroHash ? null : decodeBytes32String(code);
    },
    estimateGas: (account, name, args) => method(account, name).estimateGas(...args),
    gasPrice: async () => (await provider.getFeeData()).gasPrice ?? 0n,
    send: async (account, name, args, gasLimit, gasPrice) => (await method(account, name)(...args, { gasLimit, gasPrice })).hash as string,
  };
}
