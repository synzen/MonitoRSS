const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { spawn } = require('node:child_process');
const path = require('node:path');

test('exports normal and telemetry logs to an unauthenticated OTLP collector', async () => {
  const received = new Promise((resolve, reject) => {
    const server = http.createServer((request, response) => {
      const chunks = [];
      request.on('data', (chunk) => chunks.push(chunk));
      request.on('end', () => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end('{}');
        server.close();
        resolve({ path: request.url, body: Buffer.concat(chunks).toString() });
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const endpoint = `http://127.0.0.1:${server.address().port}`;
      const script = `const setup = require(${JSON.stringify(path.resolve(__dirname, '../build'))}).default;
        const logger = setup({ env: 'production', disableConsole: true, otlp: { endpoint: ${JSON.stringify(endpoint)}, service: 'logger-test' } });
        logger.info('ordinary event'); logger.telemetry('diagnostic event');
        setTimeout(() => process.exit(0), 2500);`;
      const child = spawn(process.execPath, ['-e', script], { stdio: 'inherit' });
      child.on('exit', (code) => { if (code !== 0) reject(new Error(`logger exited with ${code}`)); });
    });
    setTimeout(() => { server.close(); reject(new Error('OTLP export timed out')); }, 5000).unref();
  });

  const result = await received;
  assert.equal(result.path, '/v1/logs');
  assert.match(result.body, /ordinary event/);
  assert.match(result.body, /diagnostic event/);
  assert.match(result.body, /logger-test/);
});
