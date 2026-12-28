// Everything /profile reads from chain. Each read can fail on its own without losing the rest.
import { Contract, type Provider } from 'ethers';
import { ABI } from '@/lib/onchain/bonding-curve-contract';
import { readBoard, readRewards, tokenBalance, type Rewards, type Token } from '@/lib/onchain/curve';

export interface Position {
  token: Token; balance: bigint; rewards: Rewards | null; launched: boolean;
  /** The quote symbol of a bStock-paired token; absent for BNB. */
  quote?: string;
}
export interface Profile {
  positions: Position[];
  /** Creator fees from curve trades, for all of this address's tax tokens together. Null if unread. */
  curveFees: bigint | null;
  /** How many reads did not answer. */
  missing: number;
}

export async function readProfile(provider: Provider, curve: string, address: string): Promise<Profile> {
  const { tokens } = await readBoard(provider, curve);
  const me = address.toLowerCase();
  let missing = 0;
  const attempt = async <T,>(read: () => Promise<T>): Promise<T | null> => {
    try {
      return await read();
    } catch {
      missing++;
      return null;
    }
  };
  const positions: (Position | null)[] = [];
  // A few at a time, so a public RPC is not flooded.
  for (let i = 0; i < tokens.length; i += 8) {
    positions.push(...await Promise.all(tokens.slice(i, i + 8).map(async (token) => {
      const launched = token.creator.toLowerCase() === me;
      const balance = (await attempt(() => tokenBalance(provider, token.address, address))) ?? 0n;
      const related = launched || balance > 0n || token.tax?.creatorRecipient.toLowerCase() === me;
      if (!related) return null;
      const tax = token.tax;
      const rewards = tax ? await attempt(() => readRewards(provider, curve, token.address, tax.tracker, address)) : null;
      return { token, balance, rewards, launched };
    })));
  }
  const curveFees = await attempt(() => new Contract(curve, ABI, provider).getFunction('creatorAccruedFees')(address) as Promise<bigint>);
  return { positions: positions.filter((p): p is Position => !!p), curveFees, missing };
}
