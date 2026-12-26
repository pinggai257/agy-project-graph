import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import {
  addChildNodeInPrg,
  addEdgeInPrg,
  autoLayoutPrg,
  batchAddChildNodesInPrg,
  batchDeleteNodesInPrg,
  batchUpdateNodesInPrg,
  batchUpdateNodeStatusesInPrg,
  bladeCutInPrg,
  createNewPrg,
  deleteEdgesInPrg,
  deleteNodeInPrg,
  exportGraphToMarkdown,
  importMarkdownIntoPrg,
  loadGraphDocument,
  moveNodeInPrg,
  summarizeGraphForModel,
  undoPrgFromBackup,
  updateNodeInPrg,
  type GraphDocument,
  type StatusPreset,
} from './prg.js';

const APP_URI = 'ui://project-graph/app.html';
const APP_MIME = 'text/html;profile=mcp-app';
const VALID_STATUSES: StatusPreset[] = ['default', 'root', 'urgent', 'active', 'done', 'frozen'];
const MAX_INLINE_JSON_BYTES = 700_000;

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseArg(flag: string): string | undefined {
  for (let i = 0; i < process.argv.length; i++) {
    const a = process.argv[i];
    if (a.startsWith(`${flag}=`)) return a.slice(flag.length + 1);
    if (a === flag && process.argv[i + 1]) return process.argv[i + 1];
  }
  return undefined;
}

const DATA_DIR =
  parseArg('--data_dir') ||
  process.env.PROJECT_GRAPH_DATA_DIR ||
  path.join(os.homedir(), '.gemini', 'config', 'plugins', 'project-graph-pane', '.data');

const STATE_FILE = path.join(DATA_DIR, 'state.json');
const PLAYGROUND_FILE = path.join(DATA_DIR, 'welcome-playground.prg');

// Monotonic counter bumped whenever a new canvas view is rendered so older inline cards can auto-sleep
let latestViewEpoch = 0;

function findPlaygroundTemplate(): string | null {
  const candidates = [
    path.resolve(__dirname, '..', 'assets', 'welcome-playground.prg'),
    path.resolve(__dirname, '..', 'plugin', 'assets', 'welcome-playground.prg'),
    path.resolve(__dirname, '..', 'examples', 'welcome-playground.prg'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function ensureWritablePlayground(reset = false): string | null {
  const tpl = findPlaygroundTemplate();
  if (!tpl) return fs.existsSync(PLAYGROUND_FILE) ? PLAYGROUND_FILE : null;
  if (reset || !fs.existsSync(PLAYGROUND_FILE)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.copyFileSync(tpl, PLAYGROUND_FILE);
    const bak = `${PLAYGROUND_FILE}.bak`;
    if (reset && fs.existsSync(bak)) {
      try {
        fs.unlinkSync(bak);
      } catch {
        // Ignore
      }
    }
  }
  return PLAYGROUND_FILE;
}

interface PluginState {
  lastPrgPath?: string;
  recentFiles: string[];
}

function readState(): PluginState {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8')) as Partial<PluginState>;
      return {
        lastPrgPath: typeof raw.lastPrgPath === 'string' ? raw.lastPrgPath : undefined,
        recentFiles: Array.isArray(raw.recentFiles)
          ? raw.recentFiles.filter((x): x is string => typeof x === 'string')
          : [],
      };
    }
  } catch {
    // Ignore corrupted state file and rebuild cleanly
  }
  return { recentFiles: [] };
}

function saveState(state: PluginState): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
  } catch {
    // Best-effort state persistence
  }
}

function rememberPrgPath(filePath: string): PluginState {
  const resolved = path.resolve(filePath);
  const state = readState();
  state.lastPrgPath = resolved;
  const deduped = [resolved, ...state.recentFiles.filter((p) => p.toLowerCase() !== resolved.toLowerCase())];
  state.recentFiles = deduped.slice(0, 12);
  saveState(state);
  return state;
}

function discoverPrgFiles(): { path: string; name: string; mtimeMs: number }[] {
  const candidates = new Set<string>();
  const envDefault = process.env.PROJECT_GRAPH_DEFAULT_PRG;
  if (envDefault && fs.existsSync(envDefault)) {
    candidates.add(path.resolve(envDefault));
  }

  const state = readState();
  if (state.lastPrgPath && fs.existsSync(state.lastPrgPath)) {
    candidates.add(path.resolve(state.lastPrgPath));
  }
  for (const r of state.recentFiles) {
    if (fs.existsSync(r)) candidates.add(path.resolve(r));
  }
  const pg = ensureWritablePlayground(false);
  if (pg && fs.existsSync(pg)) {
    candidates.add(path.resolve(pg));
  }

  const dirsToScan = [
    process.cwd(),
    path.join(os.homedir(), 'ProjectGraph'),
    path.join(os.homedir(), 'Desktop'),
    path.join(os.homedir(), 'Documents'),
    'D:\\ProjectGraph',
    'C:\\ProjectGraph',
  ];

  for (const dir of dirsToScan) {
    try {
      if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const e of entries) {
        if (e.isFile() && e.name.toLowerCase().endsWith('.prg')) {
          candidates.add(path.resolve(dir, e.name));
        }
      }
    } catch {
      // Ignore unreadable directories
    }
  }

  const found: { path: string; name: string; mtimeMs: number }[] = [];
  for (const p of candidates) {
    try {
      const st = fs.statSync(p);
      if (st.isFile()) {
        found.push({ path: p, name: path.basename(p), mtimeMs: st.mtimeMs });
      }
    } catch {
      // Skip vanished file
    }
  }
  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return found.slice(0, 20);
}

function resolvePrgPath(explicitPath?: string): string | null {
  if (explicitPath && explicitPath.trim()) {
    const resolved = path.resolve(explicitPath.trim());
    if (!fs.existsSync(resolved)) {
      throw new Error(`PRG file not found: ${resolved}`);
    }
    return resolved;
  }

  const state = readState();
  if (state.lastPrgPath && fs.existsSync(state.lastPrgPath)) {
    return path.resolve(state.lastPrgPath);
  }

  const envDefault = process.env.PROJECT_GRAPH_DEFAULT_PRG;
  if (envDefault && fs.existsSync(envDefault)) {
    return path.resolve(envDefault);
  }

  // Built-in interactive onboarding & dev playground as default for first-time users!
  const playground = ensureWritablePlayground(false);
  if (playground && fs.existsSync(playground)) {
    return path.resolve(playground);
  }

  const discovered = discoverPrgFiles();
  if (discovered.length > 0) {
    return discovered[0].path;
  }

  return null;
}

function loadAppHtml(): string {
  const candidates = [
    process.env.PROJECT_GRAPH_APP_HTML,
    path.join(__dirname, 'app.html'),
    path.join(__dirname, 'index.html'),
    path.resolve(__dirname, '..', 'dist', 'app.html'),
  ].filter((p): p is string => Boolean(p));

  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return fs.readFileSync(p, 'utf-8');
    }
  }
  return `<!doctype html><html><body><p>Project Graph UI bundle not found. Run <code>npm run build</code>.</p></body></html>`;
}

function buildGraphStructuredPayload(
  doc: GraphDocument,
  extra?: Record<string, unknown>,
  allowLarge = false,
): Record<string, unknown> {
  const discovered = discoverPrgFiles();
  const fullPayload: Record<string, unknown> = {
    kind: 'graph',
    graph: doc,
    files: discovered,
    ...extra,
  };
  if (allowLarge) return fullPayload;

  const byteLen = Buffer.byteLength(JSON.stringify(fullPayload), 'utf-8');
  if (byteLen <= MAX_INLINE_JSON_BYTES) {
    return fullPayload;
  }
  return {
    kind: 'graph_ref',
    filePath: doc.filePath,
    fileName: doc.fileName,
    nodeCount: doc.nodeCount,
    edgeCount: doc.edgeCount,
    files: discovered,
    ...extra,
  };
}

function assertStatus(status: unknown): StatusPreset {
  if (typeof status === 'string' && VALID_STATUSES.includes(status as StatusPreset)) {
    return status as StatusPreset;
  }
  throw new Error(`Invalid status "${String(status)}". Expected one of: ${VALID_STATUSES.join(', ')}`);
}

const server = new Server(
  {
    name: 'project-graph-pane',
    version: '0.3.0',
  },
  {
    capabilities: {
      tools: {},
      resources: {},
    },
  },
);

server.setRequestHandler(ListResourcesRequestSchema, async () => {
  return {
    resources: [
      {
        uri: APP_URI,
        name: 'Project Graph Interactive Canvas',
        description: 'Interactive infinite-canvas viewer and editor for Project Graph (.prg) files.',
        mimeType: APP_MIME,
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  };
});

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  if (request.params.uri !== APP_URI) {
    throw new Error(`Unknown resource URI: ${request.params.uri}`);
  }
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: APP_MIME,
        text: loadAppHtml(),
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  };
});

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'open_graph',
        title: 'Project Graph',
        description:
          'Open and visualize a Project Graph (.prg) file in the interactive side pane or global canvas. Leave prg_path empty to open the most recent or discovered .prg file.',
        inputSchema: {
          type: 'object',
          properties: {
            prg_path: {
              type: 'string',
              description: 'Optional absolute path to a .prg file. Defaults to the last opened or auto-discovered .prg file.',
            },
          },
        },
        _meta: {
          ui: {
            resourceUri: APP_URI,
            visibility: ['model', 'app'],
          },
          'com.google.antigravity/ui': {
            entrypoints: [
              { type: 'aux_pane', title: 'Project Graph' },
              { type: 'global', title: 'Project Graph' },
            ],
          },
        },
      },
      {
        name: 'update_node_status',
        title: 'Update Project Graph Node Status',
        description:
          'Update the semantic status color of ONE or MULTIPLE nodes in a .prg file (with automatic .bak backup) and refresh the canvas ONCE. Whenever updating multiple nodes in the same turn, ALWAYS batch them into a SINGLE call using `node_text_or_ids` (same status) or `updates` (per-node statuses) instead of calling this tool repeatedly.',
        inputSchema: {
          type: 'object',
          properties: {
            prg_path: {
              type: 'string',
              description: 'Path to the .prg file. Optional if a file was already opened.',
            },
            node_text_or_id: {
              type: 'string',
              description: 'Single mode: exact node UUID, exact text, or unique substring.',
            },
            node_text_or_ids: {
              type: 'array',
              items: { type: 'string' },
              description: 'Batch mode (same status): list of node UUIDs, exact texts, or unique substrings to update together in one call.',
            },
            status: {
              type: 'string',
              enum: VALID_STATUSES,
              description: 'Semantic status color preset (used with node_text_or_id or node_text_or_ids).',
            },
            updates: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  node_text_or_id: { type: 'string' },
                  status: { type: 'string', enum: VALID_STATUSES },
                },
                required: ['node_text_or_id', 'status'],
              },
              description: 'Batch mode (mixed statuses): list of { node_text_or_id, status } pairs to apply in one atomic call.',
            },
            auto_layout: {
              type: 'boolean',
              description: 'Optional: re-layout the graph after updating. Default false (preserves existing node coordinates).',
            },
          },
        },
        _meta: {
          ui: {
            resourceUri: APP_URI,
            visibility: ['model', 'app'],
          },
        },
      },
      {
        name: 'add_child_node',
        title: 'Add Project Graph Child Node',
        description:
          'Add ONE or MULTIPLE child nodes in a .prg file, auto-layout cleanly without overlaps (with .bak backup), and refresh the canvas ONCE. When adding multiple children in one turn, ALWAYS batch them into a SINGLE call via `texts` (same parent) or `items` (per-child parent/status).',
        inputSchema: {
          type: 'object',
          properties: {
            prg_path: {
              type: 'string',
              description: 'Path to the .prg file. Optional if a file was already opened.',
            },
            parent: {
              type: 'string',
              description: 'Parent node UUID, exact text, or unique substring (used with `text` or `texts`).',
            },
            text: {
              type: 'string',
              description: 'Single mode: text label of the new child node.',
            },
            texts: {
              type: 'array',
              items: { type: 'string' },
              description: 'Batch mode (same parent): list of child node labels to create in one call.',
            },
            status: {
              type: 'string',
              enum: VALID_STATUSES,
              description: 'Optional initial status preset (default: "default").',
            },
            details: {
              type: 'string',
              description: 'Optional multi-line note/details attached to the new node.',
            },
            edge_text: {
              type: 'string',
              description: 'Optional label on the connecting edge.',
            },
            items: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  parent: { type: 'string' },
                  text: { type: 'string' },
                  status: { type: 'string', enum: VALID_STATUSES },
                  details: { type: 'string' },
                  edge_text: { type: 'string' },
                },
                required: ['parent', 'text'],
              },
              description: 'Batch mode (mixed parents/statuses): list of child nodes to add in one atomic call.',
            },
          },
        },
        _meta: {
          ui: {
            resourceUri: APP_URI,
            visibility: ['model', 'app'],
          },
        },
      },
      // App-only tools (hidden from the model, callable only by the MCP App UI)
      {
        name: 'app_load_graph',
        description: 'App-only: load full graph document and discovered .prg files list.',
        inputSchema: {
          type: 'object',
          properties: {
            prg_path: { type: 'string' },
          },
        },
        _meta: {
          ui: {
            visibility: ['app'],
          },
        },
      },
      {
        name: 'app_update_node',
        description: 'App-only: persist node status/text/details changes directly to the .prg file.',
        inputSchema: {
          type: 'object',
          properties: {
            prg_path: { type: 'string' },
            node_id: { type: 'string' },
            status: { type: 'string', enum: VALID_STATUSES },
            text: { type: 'string' },
            details_text: { type: 'string' },
            auto_layout: { type: 'boolean' },
          },
          required: ['prg_path', 'node_id'],
        },
        _meta: {
          ui: {
            visibility: ['app'],
          },
        },
      },
      {
        name: 'app_add_child',
        description: 'App-only: create a child node from the interactive canvas and persist to .prg.',
        inputSchema: {
          type: 'object',
          properties: {
            prg_path: { type: 'string' },
            parent_id: { type: 'string' },
            text: { type: 'string' },
            status: { type: 'string', enum: VALID_STATUSES },
            details_text: { type: 'string' },
          },
          required: ['prg_path', 'parent_id', 'text'],
        },
        _meta: {
          ui: {
            visibility: ['app'],
          },
        },
      },
      {
        name: 'app_auto_layout',
        description: 'App-only: cleanly re-layout all nodes in the .prg file without overlaps.',
        inputSchema: {
          type: 'object',
          properties: {
            prg_path: { type: 'string' },
          },
          required: ['prg_path'],
        },
        _meta: {
          ui: {
            visibility: ['app'],
          },
        },
      },
      {
        name: 'app_poll_changes',
        description: 'App-only: check if the .prg file changed on disk or if a newer canvas view superseded this one.',
        inputSchema: {
          type: 'object',
          properties: {
            prg_path: { type: 'string' },
            last_mtime_ms: { type: 'number' },
            view_epoch: { type: 'number' },
          },
          required: ['prg_path', 'last_mtime_ms'],
        },
        _meta: {
          ui: {
            visibility: ['app'],
          },
        },
      },
      {
        name: 'app_move_node',
        description: 'App-only: persist dragged node coordinates back into the .prg file.',
        inputSchema: {
          type: 'object',
          properties: {
            prg_path: { type: 'string' },
            node_id: { type: 'string' },
            x: { type: 'number' },
            y: { type: 'number' },
          },
          required: ['prg_path', 'node_id', 'x', 'y'],
        },
        _meta: {
          ui: {
            visibility: ['app'],
          },
        },
      },
      {
        name: 'app_delete_node',
        description: 'App-only: delete a node (and optionally its subtree) from the .prg file.',
        inputSchema: {
          type: 'object',
          properties: {
            prg_path: { type: 'string' },
            node_id: { type: 'string' },
            delete_subtree: { type: 'boolean' },
          },
          required: ['prg_path', 'node_id'],
        },
        _meta: {
          ui: {
            visibility: ['app'],
          },
        },
      },
      {
        name: 'app_undo',
        description: 'App-only: undo/redo the last mutation by swapping with the .bak backup.',
        inputSchema: {
          type: 'object',
          properties: {
            prg_path: { type: 'string' },
          },
          required: ['prg_path'],
        },
        _meta: {
          ui: {
            visibility: ['app'],
          },
        },
      },
      {
        name: 'app_create_graph',
        description: 'App-only: create a brand-new .prg v2.2.0 file without needing Project Graph desktop.',
        inputSchema: {
          type: 'object',
          properties: {
            prg_path: { type: 'string' },
            root_text: { type: 'string' },
          },
          required: ['prg_path'],
        },
        _meta: {
          ui: {
            visibility: ['app'],
          },
        },
      },
      {
        name: 'app_batch_update_nodes',
        description: 'App-only: batch update status or positions of multiple selected nodes.',
        inputSchema: {
          type: 'object',
          properties: {
            prg_path: { type: 'string' },
            node_ids: { type: 'array', items: { type: 'string' } },
            status: { type: 'string', enum: VALID_STATUSES },
            positions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  x: { type: 'number' },
                  y: { type: 'number' },
                },
                required: ['id', 'x', 'y'],
              },
            },
          },
          required: ['prg_path'],
        },
        _meta: { ui: { visibility: ['app'] } },
      },
      {
        name: 'app_batch_delete_nodes',
        description: 'App-only: batch delete multiple selected nodes.',
        inputSchema: {
          type: 'object',
          properties: {
            prg_path: { type: 'string' },
            node_ids: { type: 'array', items: { type: 'string' } },
          },
          required: ['prg_path', 'node_ids'],
        },
        _meta: { ui: { visibility: ['app'] } },
      },
      {
        name: 'app_add_edge',
        description: 'App-only: connect two nodes with a directed edge.',
        inputSchema: {
          type: 'object',
          properties: {
            prg_path: { type: 'string' },
            source_id: { type: 'string' },
            target_id: { type: 'string' },
            edge_text: { type: 'string' },
          },
          required: ['prg_path', 'source_id', 'target_id'],
        },
        _meta: { ui: { visibility: ['app'] } },
      },
      {
        name: 'app_delete_edges',
        description: 'App-only: sever one or more edges by ID.',
        inputSchema: {
          type: 'object',
          properties: {
            prg_path: { type: 'string' },
            edge_ids: { type: 'array', items: { type: 'string' } },
          },
          required: ['prg_path', 'edge_ids'],
        },
        _meta: { ui: { visibility: ['app'] } },
      },
      {
        name: 'app_open_playground',
        description: 'App-only: open or reset the built-in interactive onboarding playground .prg file.',
        inputSchema: {
          type: 'object',
          properties: {
            reset: { type: 'boolean' },
          },
        },
        _meta: { ui: { visibility: ['app'] } },
      },
      {
        name: 'app_blade_cut',
        description: 'App-only: atomically cut any combination of nodes and edges crossed by right-drag blade.',
        inputSchema: {
          type: 'object',
          properties: {
            prg_path: { type: 'string' },
            node_ids: { type: 'array', items: { type: 'string' } },
            edge_ids: { type: 'array', items: { type: 'string' } },
          },
          required: ['prg_path'],
        },
        _meta: { ui: { visibility: ['app'] } },
      },
      {
        name: 'export_markdown',
        title: 'Export Project Graph as Markdown Outline',
        description:
          'Export a .prg graph (including node hierarchy, status markers, and Markdown/LaTeX notes) into a clean indented Markdown outline.',
        inputSchema: {
          type: 'object',
          properties: {
            prg_path: {
              type: 'string',
              description: 'Path to the .prg file. Optional if a file was already opened.',
            },
          },
        },
        _meta: { ui: { visibility: ['model', 'app'] } },
      },
      {
        name: 'import_markdown',
        title: 'Import Markdown Outline into Project Graph',
        description:
          'Parse a Markdown outline (headings `#`/`##` and indented bullet/task lists `- [x]`) and import it as nodes into a .prg file (auto-layouts with .bak backup) and refresh the canvas.',
        inputSchema: {
          type: 'object',
          properties: {
            prg_path: {
              type: 'string',
              description: 'Path to the .prg file. Optional if a file was already opened.',
            },
            markdown: {
              type: 'string',
              description: 'Markdown outline text to import.',
            },
            parent: {
              type: 'string',
              description: 'Optional parent node UUID, exact text, or unique substring to attach under. Omit to add as root tree(s).',
            },
          },
          required: ['markdown'],
        },
        _meta: {
          ui: {
            resourceUri: APP_URI,
            visibility: ['model', 'app'],
          },
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const name = request.params.name;
  const args = (request.params.arguments ?? {}) as Record<string, unknown>;

  try {
    if (name === 'open_graph') {
      const explicit = typeof args.prg_path === 'string' ? args.prg_path : undefined;
      const resolved = resolvePrgPath(explicit);
      if (!resolved) {
        const files = discoverPrgFiles();
        return {
          content: [
            {
              type: 'text',
              text: 'No .prg file found automatically. Please specify prg_path (e.g. D:\\ProjectGraph\\your_graph.prg) or enter a path in the Project Graph pane.',
            },
          ],
          structuredContent: {
            kind: 'empty',
            files,
            message: '未自动找到 .prg 文件，请在上方输入文件路径或让 Agent 调用 open_graph(prg_path) 打开。',
          },
        };
      }
      rememberPrgPath(resolved);
      const doc = loadGraphDocument(resolved);
      latestViewEpoch++;
      return {
        content: [{ type: 'text', text: summarizeGraphForModel(doc) }],
        structuredContent: buildGraphStructuredPayload(doc, { viewEpoch: latestViewEpoch }),
      };
    }

    if (name === 'update_node_status') {
      const resolved = resolvePrgPath(typeof args.prg_path === 'string' ? args.prg_path : undefined);
      if (!resolved) throw new Error('No .prg file specified or previously opened.');
      const autoLayout = Boolean(args.auto_layout);

      const batchItems: { nodeTextOrId: string; status: StatusPreset }[] = [];
      if (Array.isArray(args.updates) && args.updates.length > 0) {
        for (const u of args.updates as Record<string, unknown>[]) {
          const target = String(u?.node_text_or_id ?? '').trim();
          if (!target) throw new Error('Each item in updates requires node_text_or_id.');
          batchItems.push({ nodeTextOrId: target, status: assertStatus(u?.status) });
        }
      } else if (Array.isArray(args.node_text_or_ids) && args.node_text_or_ids.length > 0) {
        const status = assertStatus(args.status);
        for (const rawTarget of args.node_text_or_ids) {
          const target = String(rawTarget ?? '').trim();
          if (target) batchItems.push({ nodeTextOrId: target, status });
        }
      } else {
        const target = String(args.node_text_or_id ?? '').trim();
        if (!target) throw new Error('Provide node_text_or_id, node_text_or_ids, or updates.');
        batchItems.push({ nodeTextOrId: target, status: assertStatus(args.status) });
      }

      rememberPrgPath(resolved);
      latestViewEpoch++;
      if (batchItems.length === 1) {
        const { doc, updatedNode } = updateNodeInPrg(resolved, batchItems[0].nodeTextOrId, {
          status: batchItems[0].status,
          autoLayout,
        });
        return {
          content: [
            {
              type: 'text',
              text: `Updated node "${updatedNode.text}" (${updatedNode.id}) to status [${batchItems[0].status}] in ${doc.fileName} (backup saved to ${doc.fileName}.bak).`,
            },
          ],
          structuredContent: buildGraphStructuredPayload(doc, {
            viewEpoch: latestViewEpoch,
            highlightNodeId: updatedNode.id,
            toast: `已将「${updatedNode.text}」状态更新为 ${batchItems[0].status}`,
          }),
        };
      }

      const { doc, updatedNodes } = batchUpdateNodeStatusesInPrg(resolved, batchItems, autoLayout);
      const summary = updatedNodes.map((n) => `"${n.text}" [${n.status}]`).join(', ');
      return {
        content: [
          {
            type: 'text',
            text: `Batch updated ${updatedNodes.length} nodes in ${doc.fileName}: ${summary} (backup saved to ${doc.fileName}.bak).`,
          },
        ],
        structuredContent: buildGraphStructuredPayload(doc, {
          viewEpoch: latestViewEpoch,
          highlightNodeIds: updatedNodes.map((n) => n.id),
          toast: `已一次批量更新 ${updatedNodes.length} 个节点状态`,
        }),
      };
    }

    if (name === 'add_child_node') {
      const resolved = resolvePrgPath(typeof args.prg_path === 'string' ? args.prg_path : undefined);
      if (!resolved) throw new Error('No .prg file specified or previously opened.');

      const batchItems: {
        parent: string;
        text: string;
        status?: StatusPreset;
        detailsText?: string;
        edgeText?: string;
      }[] = [];

      if (Array.isArray(args.items) && args.items.length > 0) {
        for (const it of args.items as Record<string, unknown>[]) {
          const parent = String(it?.parent ?? '').trim();
          const text = String(it?.text ?? '').trim();
          if (!parent || !text) throw new Error('Each item in items requires parent and text.');
          batchItems.push({
            parent,
            text,
            status: it.status !== undefined ? assertStatus(it.status) : 'default',
            detailsText: typeof it.details === 'string' ? it.details : undefined,
            edgeText: typeof it.edge_text === 'string' ? it.edge_text : '',
          });
        }
      } else if (Array.isArray(args.texts) && args.texts.length > 0) {
        const parent = String(args.parent ?? '').trim();
        if (!parent) throw new Error('parent is required when using texts.');
        const status: StatusPreset = args.status !== undefined ? assertStatus(args.status) : 'default';
        for (const rawText of args.texts) {
          const text = String(rawText ?? '').trim();
          if (text) batchItems.push({ parent, text, status });
        }
      } else {
        const parent = String(args.parent ?? '').trim();
        const text = String(args.text ?? '').trim();
        if (!parent) throw new Error('parent is required.');
        if (!text) throw new Error('text is required.');
        const status: StatusPreset = args.status !== undefined ? assertStatus(args.status) : 'default';
        batchItems.push({
          parent,
          text,
          status,
          detailsText: typeof args.details === 'string' ? args.details : undefined,
          edgeText: typeof args.edge_text === 'string' ? args.edge_text : '',
        });
      }

      rememberPrgPath(resolved);
      latestViewEpoch++;
      if (batchItems.length === 1) {
        const it = batchItems[0];
        const { doc, createdNode, parentNode } = addChildNodeInPrg(
          resolved,
          it.parent,
          it.text,
          it.status ?? 'default',
          it.detailsText,
          it.edgeText ?? '',
        );
        return {
          content: [
            {
              type: 'text',
              text: `Added child node "${createdNode.text}" [${it.status ?? 'default'}] under "${parentNode.text}" in ${doc.fileName} and auto-laid out ${doc.nodeCount} nodes (backup saved to ${doc.fileName}.bak).`,
            },
          ],
          structuredContent: buildGraphStructuredPayload(doc, {
            viewEpoch: latestViewEpoch,
            highlightNodeId: createdNode.id,
            toast: `已新增子节点「${createdNode.text}」并自动重排`,
          }),
        };
      }

      const { doc, createdNodes } = batchAddChildNodesInPrg(resolved, batchItems);
      return {
        content: [
          {
            type: 'text',
            text: `Batch added ${createdNodes.length} child nodes in ${doc.fileName} and auto-laid out ${doc.nodeCount} nodes (backup saved to ${doc.fileName}.bak).`,
          },
        ],
        structuredContent: buildGraphStructuredPayload(doc, {
          viewEpoch: latestViewEpoch,
          highlightNodeIds: createdNodes.map((n) => n.id),
          toast: `已一次新增 ${createdNodes.length} 个子节点并自动重排`,
        }),
      };
    }

    if (name === 'app_load_graph') {
      const explicit = typeof args.prg_path === 'string' ? args.prg_path : undefined;
      const resolved = resolvePrgPath(explicit);
      if (!resolved) {
        return {
          content: [{ type: 'text', text: 'No .prg file found.' }],
          structuredContent: { kind: 'empty', files: discoverPrgFiles() },
        };
      }
      rememberPrgPath(resolved);
      const doc = loadGraphDocument(resolved);
      return {
        content: [{ type: 'text', text: `Loaded ${doc.fileName}` }],
        structuredContent: buildGraphStructuredPayload(doc, undefined, true),
      };
    }

    if (name === 'app_update_node') {
      const prgPath = resolvePrgPath(typeof args.prg_path === 'string' ? args.prg_path : undefined);
      if (!prgPath) throw new Error('prg_path is required.');
      const nodeId = String(args.node_id ?? '').trim();
      if (!nodeId) throw new Error('node_id is required.');
      const status = args.status !== undefined ? assertStatus(args.status) : undefined;
      const text = typeof args.text === 'string' ? args.text : undefined;
      const detailsText = typeof args.details_text === 'string' ? args.details_text : undefined;
      const autoLayout = Boolean(args.auto_layout);

      const { doc, updatedNode } = updateNodeInPrg(prgPath, nodeId, {
        status,
        text,
        detailsText,
        autoLayout,
      });
      return {
        content: [{ type: 'text', text: `Saved node ${updatedNode.id}` }],
        structuredContent: buildGraphStructuredPayload(
          doc,
          { highlightNodeId: updatedNode.id },
          true,
        ),
      };
    }

    if (name === 'app_add_child') {
      const prgPath = resolvePrgPath(typeof args.prg_path === 'string' ? args.prg_path : undefined);
      if (!prgPath) throw new Error('prg_path is required.');
      const parentId = String(args.parent_id ?? '').trim();
      const text = String(args.text ?? '').trim();
      const status: StatusPreset = args.status !== undefined ? assertStatus(args.status) : 'default';
      const detailsText = typeof args.details_text === 'string' ? args.details_text : undefined;

      const { doc, createdNode } = addChildNodeInPrg(prgPath, parentId, text, status, detailsText);
      return {
        content: [{ type: 'text', text: `Created child ${createdNode.id}` }],
        structuredContent: buildGraphStructuredPayload(
          doc,
          { highlightNodeId: createdNode.id },
          true,
        ),
      };
    }

    if (name === 'app_auto_layout') {
      const prgPath = resolvePrgPath(typeof args.prg_path === 'string' ? args.prg_path : undefined);
      if (!prgPath) throw new Error('prg_path is required.');
      const doc = autoLayoutPrg(prgPath);
      return {
        content: [{ type: 'text', text: `Auto-laid out ${doc.fileName}` }],
        structuredContent: buildGraphStructuredPayload(doc, undefined, true),
      };
    }

    if (name === 'app_poll_changes') {
      const prgPath = typeof args.prg_path === 'string' ? path.resolve(args.prg_path) : '';
      const lastMtime = typeof args.last_mtime_ms === 'number' ? args.last_mtime_ms : 0;
      const viewEpoch = typeof args.view_epoch === 'number' ? args.view_epoch : undefined;
      const superseded = viewEpoch !== undefined && viewEpoch < latestViewEpoch;

      if (superseded) {
        return {
          content: [{ type: 'text', text: 'superseded' }],
          structuredContent: { changed: false, superseded: true, latestViewEpoch },
        };
      }
      if (!prgPath || !fs.existsSync(prgPath)) {
        return {
          content: [{ type: 'text', text: 'unchanged' }],
          structuredContent: { changed: false, superseded: false, latestViewEpoch },
        };
      }
      const st = fs.statSync(prgPath);
      if (Math.abs(st.mtimeMs - lastMtime) < 1) {
        return {
          content: [{ type: 'text', text: 'unchanged' }],
          structuredContent: { changed: false, superseded: false, latestViewEpoch },
        };
      }
      const doc = loadGraphDocument(prgPath);
      return {
        content: [{ type: 'text', text: 'changed' }],
        structuredContent: {
          changed: true,
          superseded: false,
          latestViewEpoch,
          ...buildGraphStructuredPayload(doc, undefined, true),
        },
      };
    }

    if (name === 'app_move_node') {
      const prgPath = resolvePrgPath(typeof args.prg_path === 'string' ? args.prg_path : undefined);
      if (!prgPath) throw new Error('prg_path is required.');
      const nodeId = String(args.node_id ?? '').trim();
      const x = Number(args.x);
      const y = Number(args.y);
      if (!nodeId || !Number.isFinite(x) || !Number.isFinite(y)) {
        throw new Error('node_id, x, and y are required.');
      }
      const { doc, movedNode } = moveNodeInPrg(prgPath, nodeId, x, y);
      return {
        content: [{ type: 'text', text: `Moved node ${movedNode.id}` }],
        structuredContent: buildGraphStructuredPayload(doc, undefined, true),
      };
    }

    if (name === 'app_delete_node') {
      const prgPath = resolvePrgPath(typeof args.prg_path === 'string' ? args.prg_path : undefined);
      if (!prgPath) throw new Error('prg_path is required.');
      const nodeId = String(args.node_id ?? '').trim();
      if (!nodeId) throw new Error('node_id is required.');
      const deleteSubtree = Boolean(args.delete_subtree);
      const { doc, deletedCount, deletedText } = deleteNodeInPrg(prgPath, nodeId, deleteSubtree);
      return {
        content: [{ type: 'text', text: `Deleted ${deletedCount} node(s): ${deletedText}` }],
        structuredContent: buildGraphStructuredPayload(
          doc,
          { toast: `已删除「${deletedText}」${deletedCount > 1 ? `及 ${deletedCount - 1} 个子节点` : ''}（可点 ↩️ 撤销）` },
          true,
        ),
      };
    }

    if (name === 'app_undo') {
      const prgPath = resolvePrgPath(typeof args.prg_path === 'string' ? args.prg_path : undefined);
      if (!prgPath) throw new Error('prg_path is required.');
      const doc = undoPrgFromBackup(prgPath);
      return {
        content: [{ type: 'text', text: `Restored ${doc.fileName} from backup` }],
        structuredContent: buildGraphStructuredPayload(doc, { toast: '已撤销上一步更改（再点一次可重做）' }, true),
      };
    }

    if (name === 'app_create_graph') {
      const rawPath = typeof args.prg_path === 'string' ? args.prg_path.trim() : '';
      if (!rawPath) throw new Error('prg_path is required.');
      const finalPath = rawPath.toLowerCase().endsWith('.prg') ? rawPath : `${rawPath}.prg`;
      const resolved = path.resolve(finalPath);
      const rootText =
        typeof args.root_text === 'string' && args.root_text.trim()
          ? args.root_text.trim()
          : path.basename(resolved, '.prg');
      const doc = createNewPrg(resolved, rootText);
      rememberPrgPath(resolved);
      return {
        content: [{ type: 'text', text: `Created new graph at ${resolved}` }],
        structuredContent: buildGraphStructuredPayload(
          doc,
          { toast: `已创建新图谱「${doc.fileName}」` },
          true,
        ),
      };
    }

    if (name === 'app_batch_update_nodes') {
      const prgPath = resolvePrgPath(typeof args.prg_path === 'string' ? args.prg_path : undefined);
      if (!prgPath) throw new Error('prg_path is required.');
      const nodeIds = Array.isArray(args.node_ids)
        ? args.node_ids.filter((x): x is string => typeof x === 'string')
        : undefined;
      const status = args.status !== undefined ? assertStatus(args.status) : undefined;
      const positions = Array.isArray(args.positions)
        ? (args.positions as { id: string; x: number; y: number }[])
        : undefined;
      const { doc, updatedCount } = batchUpdateNodesInPrg(prgPath, { nodeIds, status, positions });
      return {
        content: [{ type: 'text', text: `Batch updated ${updatedCount} node(s)` }],
        structuredContent: buildGraphStructuredPayload(doc, undefined, true),
      };
    }

    if (name === 'app_batch_delete_nodes') {
      const prgPath = resolvePrgPath(typeof args.prg_path === 'string' ? args.prg_path : undefined);
      if (!prgPath) throw new Error('prg_path is required.');
      const nodeIds = Array.isArray(args.node_ids)
        ? args.node_ids.filter((x): x is string => typeof x === 'string')
        : [];
      const { doc, deletedCount } = batchDeleteNodesInPrg(prgPath, nodeIds);
      return {
        content: [{ type: 'text', text: `Deleted ${deletedCount} node(s)` }],
        structuredContent: buildGraphStructuredPayload(
          doc,
          { toast: `已批量删除 ${deletedCount} 个节点（可 Ctrl+Z 撤销）` },
          true,
        ),
      };
    }

    if (name === 'app_add_edge') {
      const prgPath = resolvePrgPath(typeof args.prg_path === 'string' ? args.prg_path : undefined);
      if (!prgPath) throw new Error('prg_path is required.');
      const sourceId = String(args.source_id ?? '').trim();
      const targetId = String(args.target_id ?? '').trim();
      const edgeText = typeof args.edge_text === 'string' ? args.edge_text : '';
      const { doc, edgeId } = addEdgeInPrg(prgPath, sourceId, targetId, edgeText);
      return {
        content: [{ type: 'text', text: `Connected edge ${edgeId}` }],
        structuredContent: buildGraphStructuredPayload(doc, { toast: '已连接新连线' }, true),
      };
    }

    if (name === 'app_delete_edges') {
      const prgPath = resolvePrgPath(typeof args.prg_path === 'string' ? args.prg_path : undefined);
      if (!prgPath) throw new Error('prg_path is required.');
      const edgeIds = Array.isArray(args.edge_ids)
        ? args.edge_ids.filter((x): x is string => typeof x === 'string')
        : [];
      const { doc, deletedCount } = deleteEdgesInPrg(prgPath, edgeIds);
      return {
        content: [{ type: 'text', text: `Deleted ${deletedCount} edge(s)` }],
        structuredContent: buildGraphStructuredPayload(
          doc,
          { toast: `已斩断 ${deletedCount} 条连线（可 Ctrl+Z 撤销）` },
          true,
        ),
      };
    }

    if (name === 'app_open_playground') {
      const reset = Boolean(args.reset);
      const pgPath = ensureWritablePlayground(reset);
      if (!pgPath) {
        throw new Error('Built-in welcome-playground.prg template not found.');
      }
      rememberPrgPath(pgPath);
      const doc = loadGraphDocument(pgPath);
      return {
        content: [{ type: 'text', text: `${reset ? 'Reset' : 'Opened'} playground: ${pgPath}` }],
        structuredContent: buildGraphStructuredPayload(
          doc,
          { toast: reset ? '🔄 新手练习场已重置为初始状态' : '🎮 已切换到新手练习场（放心随便测！）' },
          true,
        ),
      };
    }

    if (name === 'app_blade_cut') {
      const prgPath = resolvePrgPath(typeof args.prg_path === 'string' ? args.prg_path : undefined);
      if (!prgPath) throw new Error('prg_path is required.');
      const nodeIds = Array.isArray(args.node_ids)
        ? args.node_ids.filter((x): x is string => typeof x === 'string')
        : [];
      const edgeIds = Array.isArray(args.edge_ids)
        ? args.edge_ids.filter((x): x is string => typeof x === 'string')
        : [];
      const { doc, deletedNodes, deletedEdges } = bladeCutInPrg(prgPath, nodeIds, edgeIds);
      const parts: string[] = [];
      if (deletedNodes > 0) parts.push(`${deletedNodes} 个节点`);
      if (deletedEdges > 0) parts.push(`${deletedEdges} 条连线`);
      return {
        content: [{ type: 'text', text: `Blade cut ${deletedNodes} nodes, ${deletedEdges} edges` }],
        structuredContent: buildGraphStructuredPayload(
          doc,
          { toast: parts.length > 0 ? `⚔️ 已斩断 ${parts.join('、')}` : undefined },
          true,
        ),
      };
    }

    if (name === 'export_markdown') {
      const prgPath = resolvePrgPath(typeof args.prg_path === 'string' ? args.prg_path : undefined);
      if (!prgPath) throw new Error('No .prg file specified or previously opened.');
      const doc = loadGraphDocument(prgPath);
      const markdown = exportGraphToMarkdown(doc);
      return {
        content: [{ type: 'text', text: markdown }],
        structuredContent: {
          kind: 'markdown_export',
          fileName: doc.fileName,
          markdown,
        },
      };
    }

    if (name === 'import_markdown') {
      const prgPath = resolvePrgPath(typeof args.prg_path === 'string' ? args.prg_path : undefined);
      if (!prgPath) throw new Error('No .prg file specified or previously opened.');
      const markdown = typeof args.markdown === 'string' ? args.markdown : '';
      if (!markdown.trim()) throw new Error('markdown is required.');
      const parent = typeof args.parent === 'string' ? args.parent : undefined;

      rememberPrgPath(prgPath);
      latestViewEpoch++;
      const { doc, createdNodes } = importMarkdownIntoPrg(prgPath, markdown, parent);
      return {
        content: [
          {
            type: 'text',
            text: `Imported ${createdNodes.length} nodes from Markdown into ${doc.fileName} and auto-laid out ${doc.nodeCount} nodes (backup saved to ${doc.fileName}.bak).`,
          },
        ],
        structuredContent: buildGraphStructuredPayload(
          doc,
          {
            viewEpoch: latestViewEpoch,
            highlightNodeIds: createdNodes.map((n) => n.id),
            toast: `📥 已从 Markdown 导入 ${createdNodes.length} 个节点并自动重排`,
          },
          true,
        ),
      };
    }

    throw new Error(`Unknown tool: ${name}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      isError: true,
      content: [{ type: 'text', text: `Error in ${name}: ${msg}` }],
    };
  }
});

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('[project-graph-pane] Fatal server error:', err);
  process.exit(1);
});
