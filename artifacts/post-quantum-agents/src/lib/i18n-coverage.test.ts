// Every piece of copy that exists in Turkish must also exist in Simplified Chinese.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const src = fileURLToPath(new URL('..', import.meta.url));
/** Han characters or full-width punctuation. */
const CJK = /[\u3400-\u9fff\uff00-\uffef]/;
/** Names that read the same in Chinese. */
const SAME = new Set(['PQ Safe Wallet', 'Agent Studio | Post-Quantum Agents', 'Agent Studio', 'Genesis 30', 'NFTs']);

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name);
  return entry.isDirectory() ? files(path) : /(?<!\.test)\.tsx?$/.test(path) ? [path] : [];
});

test('every translated string has Simplified Chinese', () => {
  const missing: string[] = [];
  let calls = 0;
  let objects = 0;
  for (const file of files(src)) {
    const tree = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true,
      file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const report = (node: ts.Node) =>
      missing.push(`${relative(src, file)}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${node.getText().slice(0, 80)}`);
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && node.expression.getText() === 't') {
        calls++;
        const [en, , zh] = node.arguments;
        const name = en && ts.isStringLiteralLike(en) ? en.text : '';
        if (!zh || (!CJK.test(zh.getText()) && !SAME.has(name))) report(node);
      }
      if (ts.isObjectLiteralExpression(node)) {
        const value = (key: string) => node.properties.find((p) => p.name?.getText() === key)?.getText();
        if (value('en') && value('tr')) {
          objects++;
          if (!CJK.test(value('zh') ?? '')) report(node);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
  }
  assert.deepEqual(missing, []);
  assert.ok(calls > 1800 && objects >= 27, `scanned ${calls} calls and ${objects} objects`);
});
