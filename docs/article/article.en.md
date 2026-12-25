# Your agent can move money while you sleep. Will its signature still protect you tomorrow?

![Post-Quantum Agents](images/1-cover-en.png)

**Post-Quantum Agents** is a prototype where software agents approve every action with a signature designed to resist quantum computers. It covers Solana, BNB Chain and Robinhood Chain, and adds **QuantumHub**, a place to publish signed projects.

**In short**

- **Agent lab:** make an agent, sign a payment, then try to break it.
- **Wallet check:** see whether your wallet's public key is already visible.
- **QuantumHub:** publish files that anyone can trace back to your quantum wallet.
- No coins move. The project has a token, PQA (0x0dc7c94a5e0d912613682c10bb7183aecb137777 on BNB Smart Chain); the demo does not use it.

**Try it now: [pqagents.fun](https://pqagents.fun/)**

## Why should you care?

When you approve a crypto payment, your **private key** creates a digital signature, and your **public key** lets anyone check it. Keeping the private key secret is what keeps your money yours.

Solana uses Ed25519 signatures; BNB Chain and Robinhood Chain use ECDSA. A large enough quantum computer could work out a private key from a public key in either system. **No such computer is publicly known today.** But changing how signatures work takes time, so the work has to start early.

**ML-DSA** is a signature standard from the US standards agency NIST (FIPS 204), built to resist that kind of attack.

## Meet Courier, an agent with rules

An agent here is software that follows fixed rules. There is no AI model inside this demo.

Courier may pay one address, up to 0.25 tBNB (test coins) at a time. To pay 0.12, it goes through four steps.

![How it works](images/2-how-en.png)

It creates a key pair, writes down the request (who, how much, which chain, until when), signs it, and hands it to a verifier. The verifier does not trust the agent: it checks the signature **and** the rules.

![An accepted payment](images/lab-accepted.jpg)

## Now try to break it

![Six checks](images/3-checks-en.png)

- **Change the amount:** the signature no longer matches.
- **Redirect the money:** the signature breaks and the new address is not allowed.
- **Forge the key:** the signature does not belong to Courier.
- **Send it twice:** every action has a one-time number.
- **Use an old signature:** it has expired.
- **Overspend:** even Courier's own valid signature cannot pass the limit.

![An overspend being rejected](images/lab-rejected.jpg)

## Three chains, an honest picture

![Three chains](images/4-chains-en.png)

- **Solana:** post-quantum proposals are still drafts. One of them, SIMD-0772, inspired this project. It protects how the network confirms blocks; our agents protect their own actions. Here, signatures are checked in your browser.
- **BNB Chain:** its test network can already check ML-DSA signatures. Our sample agent account is deployed there and has executed a transfer signed with ML-DSA-65, verified on-chain. It is not audited, and there is no mainnet date. [See the transaction](https://testnet.bscscan.com/tx/0x35fcc5897b57afe1c6bbb363654b60f5df81c72473e1b166c68c95fbfc9ad306).
- **Robinhood Chain:** there is no built-in support yet, so signatures are checked outside the chain. Arbitrum, the technology it builds on, has a proposed post-quantum roadmap for 2027.

## The price of protection

![Signature sizes](images/6-size-en.png)

## Can a quantum computer see your key?

Paste a public address into **Wallet check**. On Solana, a normal wallet address *is* the public key. On BNB Chain, Robinhood Chain and Ethereum, the key usually becomes visible after you send a transaction.

![Wallet check result](images/wallet-check.jpg)

No wallet connection, no signature. Your browser sends the address to public network servers to read it. "Visible" does not mean "stolen", and "not seen" is not a guarantee. **Never share your seed phrase or private key.**

## QuantumHub: sign what you publish

![QuantumHub](images/5-hub-en.png)

1. Create a quantum wallet in your browser and lock it with a passphrase. **Download the backup.** If you lose it or forget the passphrase, nobody can recover the account.
2. Sign in by signing a one-time message, and pick a username.
3. Create a project and upload a release, up to 10 MB. Your wallet signs it.
4. Anyone can download the file and press **Verify**.

![The Hub](images/hub-screenshot.jpg)

It is an early version, not a GitHub replacement: no code history, issues or pull requests. A valid signature shows which wallet approved a file, **not** that the code is safe.

## For builders

The project includes a written proposal (PQA-0001) describing the signed message and the checks, a small TypeScript signing library with tests, and the BNB smart contract. The site is available in English and Turkish.

## Questions you might ask

**Is my money in danger today?** No quantum computer capable of this is publicly known. There is no reason to panic.

**Does this make my current wallet quantum-safe?** No. Only an account that requires an ML-DSA signature gets that protection.

**Can I use my usual wallet app?** Not in this project. It creates its own keys.

**Do my private keys leave my browser?** No. Lab keys disappear when you leave the page. The Hub wallet is stored encrypted in your browser.

**Can I use this with real funds?** No. It is a research prototype and has not been audited.

## What could come next

These are ideas, not promises: a real transaction on BNB testnet, on-chain checking on Solana, and a richer Hub with version history and discussions.

## Try it

Open the [Agent lab](https://pqagents.fun/lab) and attack your own agent, try the [Wallet check](https://pqagents.fun/check), or publish on [QuantumHub](https://pqagents.fun/hub). Tell us what you would build. Follow [@CemBNB](https://x.com/CemBNB) for updates.

---

Developed by [@CemBNB](https://x.com/CemBNB). Not affiliated with Solana, BNB Chain or Robinhood.

Sources: [SIMD-0772](https://github.com/solana-foundation/solana-improvement-documents/pull/772) · [BEP-736](https://github.com/bnb-chain/BEPs/blob/master/BEPs/BEP-736.md) · [Arbitrum roadmap](https://blog.arbitrum.io/post-quantum-roadmap-2027) · [FIPS 204](https://csrc.nist.gov/pubs/fips/204/final)
