import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clientAddress } from '../lib/client-ip.js';

const headers = (values) => new Headers(values);

test('the visitor is the address the proxy added last, not one an outsider put in front of it', () => {
  assert.equal(clientAddress(headers({ 'x-forwarded-for': '203.0.113.9' })), '203.0.113.9');
  assert.equal(clientAddress(headers({ 'x-forwarded-for': '10.0.0.1, 203.0.113.9' })), '203.0.113.9');
  assert.equal(clientAddress(headers({ 'x-forwarded-for': '2001:db8::1' })), '2001:db8::1');
  assert.equal(clientAddress(headers({ 'x-real-ip': '198.51.100.4' })), '198.51.100.4');
});

test('no proxy, or something that is not an address, gives none', () => {
  assert.equal(clientAddress(headers({})), null);
  assert.equal(clientAddress(headers({ 'x-forwarded-for': 'not an address; drop table' })), null);
  assert.equal(clientAddress(headers({ 'x-forwarded-for': '' })), null);
});
