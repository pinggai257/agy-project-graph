import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

await build({
  entryPoints: [path.join(rootDir, 'src/server/index.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outfile: path.join(rootDir, 'dist/server.mjs'),
  banner: {
    js: [
      'import { createRequire as __pgCreateRequire } from "node:module";',
      'const require = __pgCreateRequire(import.meta.url);',
    ].join('\n'),
  },
  minify: false,
  sourcemap: false,
});

console.log('Built dist/server.mjs');
