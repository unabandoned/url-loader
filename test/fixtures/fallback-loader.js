'use strict';

// Reports what a fallback loader is called with.
module.exports = function fallbackLoader(content) {
  return `export default ${JSON.stringify({
    query: this.query,
    isBuffer: Buffer.isBuffer(content),
    resource: require('node:path').basename(this.resourcePath),
    canEmit: typeof this.emitFile === 'function',
  })};`;
};
