import { build } from 'esbuild';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';

const mode = process.argv.includes('--dev') ? 'development' : 'production';

await mkdir('dist', { recursive: true });
const result = await build({
  entryPoints: ['src/main.tsx'],
  outdir: 'dist/assets',
  bundle: true,
  format: 'esm',
  jsx: 'automatic',
  sourcemap: mode === 'development',
  minify: mode === 'production',
  entryNames: mode === 'production' ? '[name]-[hash]' : '[name]',
  metafile: true,
  define: { 'process.env.NODE_ENV': JSON.stringify(mode) },
  logLevel: 'info',
});

const entries = Object.keys(result.metafile.outputs);
const script = entries.find((name) => name.endsWith('.js'))?.slice('dist'.length);
const css = entries.find((name) => name.endsWith('.css'))?.slice('dist'.length);
if (!script || !css) throw new Error('The frontend build is missing an entry.');

await cp('public/mark.svg', 'dist/mark.svg');
const template = await readFile('index.html', 'utf8');
await writeFile('dist/index.html', template.replace('</head>', '  <link rel="stylesheet" href="' + css + '">\n</head>').replace('/src/main.tsx', script));
