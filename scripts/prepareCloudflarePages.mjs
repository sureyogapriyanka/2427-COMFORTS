import { build } from 'vite';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

process.env.VITE_BASE_PATH = '/';
process.env.VITE_API_BASE_URL = '';
await build();

const outputDirectory = resolve('dist');
const siteDirectory = resolve(outputDirectory, '2427-COMFORTS');
const legacyIndexPath = resolve(siteDirectory, 'index.html');
await mkdir(siteDirectory, { recursive: true });
await copyFile(resolve(outputDirectory, 'index.html'), legacyIndexPath);
const legacyHtml = await readFile(legacyIndexPath, 'utf8');
const legacyPathCanonicalizer = `<script>(function(){var path=window.location.pathname;var prefix='/2427-COMFORTS';if(path===prefix||path.indexOf(prefix+'/')===0){var cleanPath=path.slice(prefix.length)||'/';window.history.replaceState(window.history.state,'',cleanPath+window.location.search+window.location.hash);}})();</script>`;
if (!legacyHtml.includes('<head>')) {
  throw new Error('Cloudflare compatibility entry does not contain a <head> element.');
}
await writeFile(
  legacyIndexPath,
  legacyHtml.replace('<head>', `<head>\n    ${legacyPathCanonicalizer}`),
  'utf8'
);

await writeFile(
  resolve(outputDirectory, '_routes.json'),
  `${JSON.stringify({
    version: 1,
    include: ['/api', '/api/*', '/2427-COMFORTS/api', '/2427-COMFORTS/api/*'],
    exclude: [],
  }, null, 2)}\n`,
  'utf8'
);
