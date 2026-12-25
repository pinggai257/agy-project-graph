import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pluginName = 'project-graph-pane';
const targetDir =
  process.argv[2] ||
  path.join(os.homedir(), '.gemini', 'config', 'plugins', pluginName);

const builtHtml = path.join(rootDir, 'dist', 'index.html');
const appHtml = path.join(rootDir, 'dist', 'app.html');
const serverJs = path.join(rootDir, 'dist', 'server.mjs');

if (!fs.existsSync(builtHtml)) {
  throw new Error(`Missing ${builtHtml}. Run "npm run build" first.`);
}
if (!fs.existsSync(serverJs)) {
  throw new Error(`Missing ${serverJs}. Run "npm run build" first.`);
}

// Keep dist/app.html synced locally as well
fs.copyFileSync(builtHtml, appHtml);

fs.mkdirSync(path.join(targetDir, 'dist'), { recursive: true });
fs.mkdirSync(path.join(targetDir, 'assets'), { recursive: true });
fs.mkdirSync(path.join(targetDir, 'rules'), { recursive: true });

const copies = [
  [path.join(rootDir, 'plugin', 'plugin.json'), path.join(targetDir, 'plugin.json')],
  [path.join(rootDir, 'plugin', 'mcp_config.json'), path.join(targetDir, 'mcp_config.json')],
  [path.join(rootDir, 'plugin', 'assets', 'logo.svg'), path.join(targetDir, 'assets', 'logo.svg')],
  [path.join(rootDir, 'plugin', 'assets', 'welcome-playground.prg'), path.join(targetDir, 'assets', 'welcome-playground.prg')],
  [path.join(rootDir, 'plugin', 'rules', 'AGENTS.md'), path.join(targetDir, 'rules', 'AGENTS.md')],
  [path.join(rootDir, 'README.md'), path.join(targetDir, 'README.md')],
  [serverJs, path.join(targetDir, 'dist', 'server.mjs')],
  [appHtml, path.join(targetDir, 'dist', 'app.html')],
];

for (const [src, dst] of copies) {
  fs.copyFileSync(src, dst);
}

console.log(`Installed ${pluginName} to: ${targetDir}`);
