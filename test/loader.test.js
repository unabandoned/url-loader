'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { test } = require('node:test');

const loader = require('..');
const compile = require('./compile');

const fixture = (name) => path.join(__dirname, 'fixtures', name);
const png = fs.readFileSync(fixture('file.png'));
const pngUri = `data:image/png;base64,${png.toString('base64')}`;
const fallback = fixture('fallback-loader.js');

const build = (options, file = 'file.png', source) =>
  compile(source ?? `export { default } from './${file}';`, {
    rules: [
      {
        test: /\.(png|svg|html|unknown)$/,
        type: 'javascript/auto',
        use: [{ loader: 'loader-under-test', options }],
      },
    ],
  });

const load = async (options, file) => {
  const { exported, assets, errors } = await build(options, file);
  assert.deepEqual(errors, []);
  assert.deepEqual(assets, {});
  return exported.default;
};

// Values built inside the bundle's vm context have that context's prototypes.
const plain = (value) => JSON.parse(JSON.stringify(value));

test('exports the loader itself, in raw mode', () => {
  assert.equal(typeof loader, 'function');
  assert.equal(loader.raw, true);
});

test('inlines a file as a base64 data URI', async () => {
  assert.equal(await load(), pngUri);
});

test('esModule: false exports with module.exports', async () => {
  const { exported } = await build(
    { esModule: false },
    'file.png',
    "module.exports = require('./file.png');",
  );
  assert.equal(exported, pngUri);
});

test('limit decides between inlining and the fallback', async () => {
  const size = png.length;

  for (const limit of [true, size, String(size), size + 1]) {
    assert.equal(await load({ limit, fallback }), pngUri, `limit ${limit}`);
  }
  for (const limit of [false, size - 1, String(size - 1), 0]) {
    const result = await load({ limit, fallback });
    assert.equal(result.resource, 'file.png', `limit ${limit}`);
  }
});

test('mimetype: detected, set, and turned off', async () => {
  assert.match(await load({}, 'file.svg'), /^data:image\/svg\+xml;base64,/);
  assert.match(
    await load({}, 'file.html'),
    /^data:text\/html;charset=utf-8;base64,/,
  );
  assert.match(await load({}, 'file.unknown'), /^data:;base64,/);
  assert.match(await load({ mimetype: true }), /^data:image\/png;base64,/);
  assert.match(await load({ mimetype: false }), /^data:;base64,/);
  assert.match(await load({ mimetype: 'x/y' }), /^data:x\/y;base64,/);
});

test('encoding: named, on, and off', async () => {
  const svg = fs.readFileSync(fixture('file.svg'));

  assert.equal(
    await load({ encoding: 'hex' }, 'file.svg'),
    `data:image/svg+xml;hex,${svg.toString('hex')}`,
  );
  assert.equal(
    await load({ encoding: true }, 'file.svg'),
    `data:image/svg+xml;base64,${svg.toString('base64')}`,
  );
  assert.equal(
    await load({ encoding: false }, 'file.svg'),
    `data:image/svg+xml,${svg}`,
  );
});

test('generator builds the URI itself', async () => {
  const generator = (content, mimetype, encoding, resourcePath) =>
    [content.length, mimetype, encoding, path.basename(resourcePath)].join('|');

  assert.equal(
    await load({ generator }),
    `${png.length}|image/png|base64|file.png`,
  );
});

test('the fallback gets the raw file, the context and its own options', async () => {
  const shared = { limit: false, name: '[name].[ext]', emitFile: false };

  assert.deepEqual(plain(await load({ ...shared, fallback })), {
    query: shared,
    isBuffer: true,
    resource: 'file.png',
    canEmit: true,
  });

  const object = await load({
    ...shared,
    fallback: { loader: fallback, options: { name: 'own' } },
  });
  assert.deepEqual(plain(object.query), { ...shared, name: 'own' });

  const query = await load({
    ...shared,
    fallback: `${fallback}?name=own&x=true`,
  });
  assert.deepEqual(plain(query.query), { ...shared, name: 'own', x: true });
});

test('inline queries keep their booleans on the way to the fallback', async () => {
  const { exported, errors } = await compile(
    `export { default } from '!loader-under-test?limit=1&fallback=${encodeURIComponent(
      fallback,
    )}&emitFile=false!./file.png';`,
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(plain(exported.default.query), {
    limit: '1',
    emitFile: false,
  });
});

test('falls back to file-loader by default', async (t) => {
  // file-loader is an optional peer, so stand in for it here.
  const resolve = Module._resolveFilename;
  t.after(() => {
    Module._resolveFilename = resolve;
  });
  Module._resolveFilename = function resolveFilename(request, ...rest) {
    return resolve.call(
      this,
      request === 'file-loader' ? fallback : request,
      ...rest,
    );
  };

  assert.equal((await load({ limit: false })).resource, 'file.png');
});

test('rejects invalid options', async () => {
  for (const options of [
    { limit: [] },
    { encoding: 'unknown' },
    { mimetype: 1 },
    { generator: true },
    { fallback: true },
  ]) {
    const { errors } = await build(options);
    assert.match(errors.join('\n'), /Invalid options object\. URL Loader/);
  }
});
