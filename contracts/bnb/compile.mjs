// Compiles one contract in this folder, resolving npm imports.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import solc from 'solc';

const require = createRequire(import.meta.url);

export function compile(name, as) {
  const source = `${name}.sol`;
  const contract = as ?? name.split('/').at(-1);
  const out = JSON.parse(solc.compile(JSON.stringify({
    language: 'Solidity',
    sources: { [source]: { content: readFileSync(new URL(source, import.meta.url), 'utf8') } },
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'cancun', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } } },
  }), { import: (path) => {
    try {
      return { contents: readFileSync(require.resolve(path), 'utf8') };
    } catch {
      try {
        return { contents: readFileSync(new URL(path, import.meta.url), 'utf8') };
      } catch {
        return { contents: readFileSync(new URL(`node_modules/${path}`, import.meta.url), 'utf8') };
      }
    }
  } }));
  const errors = (out.errors ?? []).filter((e) => e.severity === 'error');
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join('\n'));
  const { abi, evm } = out.contracts[source][contract];
  return { abi, bytecode: '0x' + evm.bytecode.object, runtime: '0x' + evm.deployedBytecode.object };
}
