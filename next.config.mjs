import { fileURLToPath } from 'node:url';

export default {
  basePath: '/search-ui',
  output: 'standalone',
  poweredByHeader: false,
  turbopack: { root: fileURLToPath(new URL('.', import.meta.url)) },
};
