import { build } from 'vite';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

process.env.VITE_BASE_PATH = '/';
process.env.VITE_API_BASE_URL = '';
await build();

const outputDirectory = resolve('dist');
const siteDirectory = resolve(outputDirectory, '2427-COMFORTS');
await mkdir(siteDirectory, { recursive: true });
await copyFile(resolve(outputDirectory, 'index.html'), resolve(siteDirectory, 'index.html'));

await writeFile(
  resolve(outputDirectory, '_redirects'),
  [
    '/2427-COMFORTS /2427-COMFORTS/ 301',
    '',
  ].join('\n'),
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
