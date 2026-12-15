import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import express from 'express';
import { HEADERS_TIMEOUT_MS, KEEP_ALIVE_MS, installProcessGuards, serveWithShutdown } from '../src/server-lifecycle.js';

const quiet = { log() {}, warn() {}, error() {} };

test('stopping finishes the requests being served, then cleans up and exits', async () => {
  const app = express();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  app.get('/slow', async (req, res) => { await gate; res.end('done'); });
  const signals = new EventEmitter();
  const events = [];
  const server = serveWithShutdown(app, 0, {
    cleanup: async () => { events.push('cleanup'); },
    exit: (code) => { events.push(`exit ${code}`); },
    signals, log: quiet
  });
  await new Promise((resolve) => server.once('listening', resolve));
  assert.equal(server.keepAliveTimeout, KEEP_ALIVE_MS);
  assert.equal(server.headersTimeout, HEADERS_TIMEOUT_MS);
  const { port } = server.address();
  const pending = new Promise((resolve, reject) => {
    http.get({ port, path: '/slow', agent: false }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve(body));
    }).on('error', reject);
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  signals.emit('SIGTERM');
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(events, [], 'it waits for the request in flight');
  release();
  assert.equal(await pending, 'done');
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(events, ['cleanup', 'exit 0']);
  // A second signal does not stop it twice.
  signals.emit('SIGINT');
  assert.deepEqual(events, ['cleanup', 'exit 0']);
});

test('stopping tells the requests held open on purpose to answer, so they do not outlast the grace period', async () => {
  const signals = new EventEmitter();
  const events = [];
  const server = serveWithShutdown(express(), 0, { onStopping: () => events.push('stopping'), cleanup: async () => events.push('cleanup'), exit: () => events.push('exit'), signals, log: quiet });
  await new Promise((resolve) => server.once('listening', resolve));
  signals.emit('SIGTERM');
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(events, ['stopping', 'cleanup', 'exit']);
});

test('a stray rejection is logged and the API keeps serving; an uncaught exception stops it cleanly', () => {
  const signals = new EventEmitter();
  const logged = [];
  const stops = [];
  installProcessGuards({ stop: (reason, code) => stops.push([reason, code]) }, { log: { ...quiet, error: (...args) => logged.push(args.join(' ')) }, signals });
  signals.emit('unhandledRejection', new Error('a background job failed'));
  assert.deepEqual(stops, []);
  assert.match(logged[0], /unhandled rejection/);
  signals.emit('uncaughtException', new Error('invariant broken'));
  assert.deepEqual(stops, [['uncaught exception', 1]]);
});
