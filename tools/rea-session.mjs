// Optional native-analysis workbench; never required to run the game.
// REA_MODULES points to an existing rea-agents installation's node_modules.
import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
const modules = process.env.REA_MODULES;
if (!modules)
  throw new Error(
    'Set REA_MODULES to an existing node_modules containing rea-agents and @modelcontextprotocol/client',
  );
const { Client } = await import(
  pathToFileURL(path.join(modules, '@modelcontextprotocol/client/dist/index.mjs'))
);
const { StdioClientTransport } = await import(
  pathToFileURL(path.join(modules, '@modelcontextprotocol/client/dist/stdio.mjs'))
);
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(modules, 'rea-agents/dist/main.js')],
  env: { ...process.env },
  stderr: 'pipe',
});
const client = new Client({ name: 'outlive-local-investigation', version: '1.0.0' });
await client.connect(transport);
const catalog = await client.listTools();
await fs.mkdir('artifacts/native', { recursive: true });
await fs.writeFile('artifacts/native/tools.json', JSON.stringify(catalog, null, 2));
console.log(
  JSON.stringify({
    ready: true,
    tools: catalog.tools
      .filter(t => /binary|pseudo|xref|search|function/.test(t.name))
      .map(t => ({ name: t.name, inputSchema: t.inputSchema })),
  }),
);
const input = readline.createInterface({ input: process.stdin });
try {
  for await (const line of input) {
    if (!line.trim()) continue;
    try {
      const q = JSON.parse(line);
      if (q.tool === 'exit') break;
      if (!catalog.tools.some(t => t.name === q.tool)) throw new Error('Tool not advertised');
      const result = await client.callTool({ name: q.tool, arguments: q.args || {} }, undefined, {
        timeout: 600000,
      });
      const label = (q.label || q.tool).replace(/[^a-zA-Z0-9_-]/g, '_');
      await fs.writeFile(`artifacts/native/${label}.json`, JSON.stringify(result, null, 2));
      console.log(JSON.stringify({ label, result }));
    } catch (e) {
      console.log(JSON.stringify({ error: e.message }));
    }
  }
} finally {
  try {
    await client.callTool({ name: 'close_binary', arguments: {} }, undefined, { timeout: 60000 });
  } catch {}
  await client.close();
}
