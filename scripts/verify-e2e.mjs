import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const serverPath = path.join(rootDir, 'dist', 'server.mjs');

const samplePrg =
  process.argv[2] || path.join(rootDir, 'examples', 'welcome-playground.prg');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-pane-e2e-'));
const dataDir = path.join(tmpDir, 'data');

let testPrg = '';
if (samplePrg && fs.existsSync(samplePrg)) {
  testPrg = path.join(tmpDir, path.basename(samplePrg));
  fs.copyFileSync(samplePrg, testPrg);
  console.log(`[e2e] Using copied fixture: ${testPrg} (source: ${samplePrg})`);
} else {
  throw new Error(`Sample .prg file not found: ${samplePrg}`);
}

const transport = new StdioClientTransport({
  command: 'node',
  args: [serverPath, `--data_dir=${dataDir}`],
  env: {
    ...process.env,
    PROJECT_GRAPH_DEFAULT_PRG: testPrg,
  },
});

const client = new Client({ name: 'pg-e2e-client', version: '0.1.0' });

try {
  await client.connect(transport);

  // 1. Verify UI resource
  const resList = await client.listResources();
  const uiRes = resList.resources.find((r) => r.uri === 'ui://project-graph/app.html');
  assert.ok(uiRes, 'ui://project-graph/app.html resource missing');
  assert.equal(uiRes.mimeType, 'text/html;profile=mcp-app');

  const resRead = await client.readResource({ uri: 'ui://project-graph/app.html' });
  const htmlContent = resRead.contents[0];
  assert.ok('text' in htmlContent && htmlContent.text.length > 1000, 'HTML bundle is empty');
  assert.ok(htmlContent.text.length < 10 * 1024 * 1024, 'HTML bundle exceeds 10 MiB');
  console.log(`[e2e] UI resource OK (${(htmlContent.text.length / 1024).toFixed(1)} KiB)`);

  // 2. Verify tool metadata & entrypoints
  const toolList = await client.listTools();
  const openTool = toolList.tools.find((t) => t.name === 'open_graph');
  assert.ok(openTool, 'open_graph tool missing');
  const openMeta = openTool._meta;
  assert.equal(openMeta?.ui?.resourceUri, 'ui://project-graph/app.html');
  const agyUi = openMeta?.['com.google.antigravity/ui'];
  assert.ok(agyUi?.entrypoints?.some((e) => e.type === 'aux_pane'), 'aux_pane entrypoint missing');
  assert.ok(agyUi?.entrypoints?.some((e) => e.type === 'global'), 'global entrypoint missing');

  const appOnly = toolList.tools.find((t) => t.name === 'app_update_node');
  assert.ok(appOnly, 'app_update_node missing');
  const appOnlyMeta = appOnly._meta;
  assert.deepEqual(appOnlyMeta?.ui?.visibility, ['app']);
  console.log(`[e2e] Tool metadata & entrypoints OK (${toolList.tools.length} tools)`);

  // 3. Call open_graph with empty args {} (entrypoint default)
  const openRes = await client.callTool({ name: 'open_graph', arguments: {} });
  assert.ok(!openRes.isError, 'open_graph({}) returned error');
  const openStruct = openRes.structuredContent;
  assert.equal(openStruct.kind, 'graph');
  assert.ok(openStruct.graph.nodeCount > 0, 'Expected at least 1 node');
  console.log(
    `[e2e] open_graph({}) OK -> ${openStruct.graph.nodeCount} nodes, ${openStruct.graph.edgeCount} edges`,
  );

  // 4. Test update_node_status
  const firstNode = openStruct.graph.nodes[0];
  const updRes = await client.callTool({
    name: 'update_node_status',
    arguments: {
      prg_path: testPrg,
      node_text_or_id: firstNode.id,
      status: 'active',
    },
  });
  assert.ok(!updRes.isError, 'update_node_status failed');
  assert.ok(fs.existsSync(`${testPrg}.bak`), '.bak backup was not created');
  console.log(`[e2e] update_node_status OK on "${firstNode.text}" + .bak created`);

  // 5. Test add_child_node (writes & auto-layouts)
  const addRes = await client.callTool({
    name: 'add_child_node',
    arguments: {
      prg_path: testPrg,
      parent: firstNode.id,
      text: 'E2E 验证子节点',
      status: 'done',
      details: '由端到端自检脚本自动添加并验证回写',
    },
  });
  assert.ok(!addRes.isError, 'add_child_node failed');
  const addStruct = addRes.structuredContent;
  assert.equal(addStruct.graph.nodeCount, openStruct.graph.nodeCount + 1);
  assert.equal(addStruct.graph.edgeCount, openStruct.graph.edgeCount + 1);
  console.log(`[e2e] add_child_node OK -> now ${addStruct.graph.nodeCount} nodes`);

  // 6. Test app_update_node (app-only persistence)
  const created = addStruct.graph.nodes.find((n) => n.text === 'E2E 验证子节点');
  assert.ok(created, 'Created child node not found in graph');
  const appUpd = await client.callTool({
    name: 'app_update_node',
    arguments: {
      prg_path: testPrg,
      node_id: created.id,
      status: 'urgent',
      details_text: '已通过 app_update_node 更新备注',
    },
  });
  assert.ok(!appUpd.isError, 'app_update_node failed');
  console.log(`[e2e] app_update_node OK`);

  // 7. Test app_move_node (V0.2 drag coordinate persistence)
  const moveRes = await client.callTool({
    name: 'app_move_node',
    arguments: {
      prg_path: testPrg,
      node_id: created.id,
      x: 420.5,
      y: -128.25,
    },
  });
  assert.ok(!moveRes.isError, 'app_move_node failed');
  const movedNode = moveRes.structuredContent.graph.nodes.find((n) => n.id === created.id);
  assert.equal(movedNode.x, 420.5);
  assert.equal(movedNode.y, -128.25);
  console.log(`[e2e] app_move_node OK`);

  // 8. Test app_delete_node + app_undo
  const delRes = await client.callTool({
    name: 'app_delete_node',
    arguments: {
      prg_path: testPrg,
      node_id: created.id,
    },
  });
  assert.ok(!delRes.isError, 'app_delete_node failed');
  assert.equal(delRes.structuredContent.graph.nodeCount, openStruct.graph.nodeCount);
  const undoRes = await client.callTool({
    name: 'app_undo',
    arguments: { prg_path: testPrg },
  });
  assert.ok(!undoRes.isError, 'app_undo failed');
  assert.equal(undoRes.structuredContent.graph.nodeCount, openStruct.graph.nodeCount + 1);
  console.log(`[e2e] app_delete_node + app_undo OK`);

  // 9. Test app_create_graph + last-node protection
  const freshPrg = path.join(tmpDir, 'fresh_created.prg');
  const createRes = await client.callTool({
    name: 'app_create_graph',
    arguments: { prg_path: freshPrg, root_text: '独立新建图谱' },
  });
  assert.ok(!createRes.isError, 'app_create_graph failed');
  const freshNodes = createRes.structuredContent.graph.nodes;
  assert.ok(freshNodes.length >= 4, 'Expected starter template nodes');
  const protectRes = await client.callTool({
    name: 'app_delete_node',
    arguments: { prg_path: freshPrg, node_id: freshNodes[0].id, delete_subtree: true },
  });
  assert.ok(protectRes.isError, 'Deleting all nodes should be blocked (PROTECTED_LAST_NODE)');
  console.log(`[e2e] app_create_graph + last-node protection OK`);

  // 10. Test V0.2.1 batch update + add_edge + delete_edges
  const batchRes = await client.callTool({
    name: 'app_batch_update_nodes',
    arguments: {
      prg_path: freshPrg,
      node_ids: [freshNodes[1].id, freshNodes[2].id],
      status: 'done',
    },
  });
  assert.ok(!batchRes.isError, 'app_batch_update_nodes failed');
  const addEdgeRes = await client.callTool({
    name: 'app_add_edge',
    arguments: {
      prg_path: freshPrg,
      source_id: freshNodes[1].id,
      target_id: freshNodes[2].id,
    },
  });
  assert.ok(!addEdgeRes.isError, 'app_add_edge failed');
  const newEdge = addEdgeRes.structuredContent.graph.edges.find(
    (e) => e.sourceId === freshNodes[1].id && e.targetId === freshNodes[2].id,
  );
  assert.ok(newEdge, 'Added edge missing');
  const cutEdgeRes = await client.callTool({
    name: 'app_delete_edges',
    arguments: {
      prg_path: freshPrg,
      edge_ids: [newEdge.id],
    },
  });
  assert.ok(!cutEdgeRes.isError, 'app_delete_edges failed');
  assert.equal(cutEdgeRes.structuredContent.graph.edgeCount, addEdgeRes.structuredContent.graph.edgeCount - 1);
  console.log(`[e2e] app_batch_update_nodes + app_add_edge + app_delete_edges OK`);

  // 11. Test built-in onboarding playground open & reset
  const pgRes = await client.callTool({
    name: 'app_open_playground',
    arguments: { reset: true },
  });
  assert.ok(!pgRes.isError, 'app_open_playground failed');
  assert.ok(pgRes.structuredContent.graph.nodeCount >= 18, 'Expected onboarding playground nodes');
  console.log(`[e2e] app_open_playground(reset=true) OK (${pgRes.structuredContent.graph.nodeCount} nodes)`);

  // 12. Test batch update_node_status + batch add_child_node (single canvas render!)
  const pgNodes = pgRes.structuredContent.graph.nodes;
  const batchStatusRes = await client.callTool({
    name: 'update_node_status',
    arguments: {
      prg_path: testPrg,
      updates: [
        { node_text_or_id: openStruct.graph.nodes[0].id, status: 'done' },
        { node_text_or_id: openStruct.graph.nodes[1].id, status: 'done' },
      ],
    },
  });
  assert.ok(!batchStatusRes.isError, 'batch update_node_status failed');
  assert.equal(batchStatusRes.structuredContent.highlightNodeIds.length, 2);
  const batchAddRes = await client.callTool({
    name: 'add_child_node',
    arguments: {
      prg_path: testPrg,
      parent: openStruct.graph.nodes[0].id,
      texts: ['批量子节点 A', '批量子节点 B'],
      status: 'active',
    },
  });
  assert.ok(!batchAddRes.isError, 'batch add_child_node failed');
  assert.equal(batchAddRes.structuredContent.highlightNodeIds.length, 2);
  console.log(`[e2e] batch update_node_status + batch add_child_node OK (single call)`);

  // 13. Test superseded inline view auto-sleep detection via viewEpoch
  const oldEpoch = openStruct.viewEpoch;
  assert.ok(typeof oldEpoch === 'number' && oldEpoch >= 1, 'viewEpoch missing on open_graph');
  const sleepPollRes = await client.callTool({
    name: 'app_poll_changes',
    arguments: {
      prg_path: testPrg,
      last_mtime_ms: 0,
      view_epoch: oldEpoch,
    },
  });
  assert.ok(!sleepPollRes.isError, 'app_poll_changes failed');
  assert.equal(sleepPollRes.structuredContent.superseded, true, 'Expected older viewEpoch to be superseded');
  console.log(`[e2e] superseded inline view auto-sleep detection OK (epoch ${oldEpoch} < ${sleepPollRes.structuredContent.latestViewEpoch})`);

  // 14. Test export_markdown + import_markdown round-trip
  const expMd = await client.callTool({
    name: 'export_markdown',
    arguments: { prg_path: testPrg },
  });
  assert.ok(!expMd.isError, 'export_markdown failed');
  assert.ok(expMd.structuredContent.markdown.includes('# '), 'Expected Markdown headings');
  const impMd = await client.callTool({
    name: 'import_markdown',
    arguments: {
      prg_path: testPrg,
      parent: openStruct.graph.nodes[0].id,
      markdown: '- [x] 导入已完成项\n  > 含公式 $E=mc^2$\n- [ ] 导入进行中项',
    },
  });
  assert.ok(!impMd.isError, 'import_markdown failed');
  assert.equal(impMd.structuredContent.highlightNodeIds.length, 2);
  console.log(`[e2e] export_markdown + import_markdown OK`);

  // Emit testPrg path so caller can also run prg_helper.py inspect on it
  console.log(`E2E_OUTPUT_PRG=${testPrg}`);
} finally {
  await client.close();
}
