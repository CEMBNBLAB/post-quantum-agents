// Who pays the gas for a signed action: the sponsored relayer, or the visitor's own wallet.
import { relayAction as postRelay, type RelayActionInput } from '@workspace/api-client-react';
import { toBase64 } from '@workspace/hub-protocol';
import { testnetSigner } from '@/lib/onchain/signer';
import type { Signer } from 'ethers';

export type RelayMode = 'relayer' | 'wallet';

type Signed = { publicKey: Uint8Array; signature: Uint8Array; deadline: number };
type Fields = Pick<RelayActionInput, 'account' | 'action' | 'target' | 'value' | 'data' | 'token' | 'to' | 'amount' | 'scheme'>;

/** Sends through the relayer, or through the browser wallet if chosen or if no relayer key is set. */
export async function submit(mode: RelayMode, fields: Fields, signed: Signed, self: (signer: Signer) => Promise<string>): Promise<string> {
  if (mode === 'relayer') {
    const result = await postRelay({
      ...fields, publicKey: toBase64(signed.publicKey), signature: toBase64(signed.signature), deadline: signed.deadline,
    });
    if (result.configured && result.txHash) return result.txHash;
  }
  return self(await testnetSigner());
}
