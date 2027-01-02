import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import worker from '../dist/server/index.js';

const manifest = JSON.parse(await readFile(new URL('../dist/.openai/hosting.json', import.meta.url), 'utf8'));
assert.ok(manifest.capabilities.includes('mcp'));
const response = await worker.fetch(new Request('https://example.test/mcp', {
  method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
}), {});
assert.equal(response.status, 200);
const names = (await response.json()).result.tools.map(({ name }) => name);
assert.deepEqual(names, [
  'lista_domenii', 'cauta_intrari', 'deschide_intrare', 'salveaza_intrari', 'planifica_activitate', 'modifica_intrare',
  'salveaza_idee_startup', 'lista_idei_startup', 'deschide_idee_startup', 'actualizeaza_meci',
]);
