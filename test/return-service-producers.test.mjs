/* eslint-env node, es2021 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { fixture } from '../../EDS-payment-backend/test/customer-payment-fixtures.mjs';
import { createHttpServer } from '../../EDS-payment-backend/src/http-server.mjs';
import { authHttpPolicy } from '../../EDS-payment-backend/src/auth-http-config.mjs';
import { simulateOrderDelivered, simulateReturnProgress } from '../../EDS-payment-backend/src/customer-return-demo.mjs';
import createReturnService from '../scripts/services/return-service.js';
import createOrderService from '../scripts/services/order-service.js';
import configuration from '../scripts/config/account.js';
import { validateOrderQuery } from '../scripts/config/orders.js';
import { createReturnController } from '../scripts/controllers/return-controller.js';
import createReturnRecoveryService from '../scripts/services/return-recovery-service.js';
import createAuthState from '../scripts/state/auth-state.js';
import { session } from './auth-fixtures.mjs';

test('frontend services consume return APIs and recover a lost submission on disposable SQLite', async (t) => {
  let server;
  const f = await fixture(t, { beforeClose: async () => { if (server) await server.shutdown(); } });
  const paid = await f.app.orders.submit(f.sessions[0].identifier, await f.request({
    items: [{ productId: 'synthetic', quantity: 3 }], couponCode: 'TECH10',
  }), randomUUID());
  simulateOrderDelivered(f.app.db, paid.orderId, f.now);
  server = createHttpServer(f.config, null, {
    customerHttp: f.app.customerHttp,
    customerReturnHttp: f.app.customerReturnHttp,
    customerPaymentHttp: f.app.customerPaymentHttp,
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const settings = { ...configuration, backendOrigin: `http://127.0.0.1:${server.address().port}` };
  let index = 0;
  const cookies = new Map();
  const calls = [];
  let loseResponse = false;
  const fetchImpl = (url, options) => {
    calls.push({ url, method: options.method });
    return new Promise((resolve, reject) => {
      const outgoing = httpRequest(url, {
        method: options.method,
        headers: {
          ...options.headers,
          Host: 'localhost:3003',
          Origin: 'http://localhost:3000',
          Cookie: [`${authHttpPolicy.sessionCookie}=${f.sessions[index].identifier}`,
            ...cookies.values()].join('; '),
        },
      }, async (incoming) => {
        try {
          const chunks = [];
          for await (const chunk of incoming) chunks.push(chunk);
          (incoming.headers['set-cookie'] ?? []).forEach((value) => {
            const pair = value.split(';')[0];
            cookies.set(pair.split('=')[0], pair);
          });
          const headers = new Headers();
          incoming.rawHeaders.forEach((value, position) => {
            if (position % 2 === 0) headers.append(value, incoming.rawHeaders[position + 1]);
          });
          if (loseResponse && options.method === 'POST' && new URL(url).pathname === '/v1/customer/returns') {
            loseResponse = false;
            reject(new Error('Simulated connection loss after committed return'));
            return;
          }
          resolve(new Response(Buffer.concat(chunks), { status: incoming.statusCode, headers }));
        } catch (error) { reject(error); }
      });
      outgoing.once('error', reject);
      const abort = () => outgoing.destroy(new Error('Synthetic return request cancelled'));
      options.signal.addEventListener('abort', abort, { once: true });
      outgoing.once('close', () => options.signal.removeEventListener('abort', abort));
      outgoing.end(options.body);
    });
  };
  const service = createReturnService({ configuration: settings, fetchImpl, origin: () => 'http://localhost:3000' });
  const orders = createOrderService({ configuration: settings, fetchImpl, origin: () => 'http://localhost:3000' });
  t.after(() => { service.dispose(); orders.dispose(); });
  const options = { customerId: f.identities[0].customerId, canDispatch: () => true };
  const page = { page: 1, pageSize: 10 };
  assert.equal((await service.eligibleOrders(page, options)).total, 1);
  const eligible = await service.eligibleOrder(paid.orderId, options);
  assert.equal(eligible.products[0].remainingQuantity, 3);
  const selected = {
    orderId: paid.orderId,
    items: [{
      lineId: eligible.products[0].lineId,
      quantity: 1,
    }],
  };
  const preview = await service.preview(selected, options);
  const input = {
    ...selected,
    items: [{ ...selected.items[0], reason: eligible.reasons[0], comment: ' Synthetic comment ' }],
    attachments: [{ kind: 'image', name: ' synthetic.jpg ', simulated: true }],
  };
  const key = randomUUID();
  const returned = await service.submit(input, key, options);
  assert.deepEqual(returned.estimatedRefund, preview.estimatedRefund);
  assert.equal(returned.items[0].comment, 'Synthetic comment');
  assert.equal(returned.attachments[0].name, 'synthetic.jpg');
  assert.equal((await service.submit(input, key, options)).returnId, returned.returnId);
  assert.deepEqual(await service.submission(key.toUpperCase(), options), returned);
  await assert.rejects(
    service.submission(randomUUID(), options),
    (error) => error.code === 'NOT_FOUND',
  );
  assert.equal((await service.history(page, options)).returns[0].returnId, returned.returnId);
  assert.equal((await service.detail(returned.returnId, options)).status, 'requested');
  simulateReturnProgress(f.app.db, returned.returnId, false, f.now);
  assert.equal((await service.detail(returned.returnId, options)).status, 'approved');
  const integrated = await orders.detail(paid.orderId, { ...options, includeReturns: true });
  assert.equal(integrated.returns.pendingQuantity, 1);
  assert.equal(integrated.returns.coverage, 'none');
  assert.deepEqual(integrated.order, paid.order);
  assert.equal((await orders.list(validateOrderQuery(), { ...options, includeReturns: true }))
    .orders[0].returns.pendingQuantity, 1);
  assert.equal((await orders.detail(paid.orderId, options)).returns, undefined);
  index = 1;
  await assert.rejects(service.detail(returned.returnId, options), (error) => error.code === 'NOT_FOUND');
  await assert.rejects(service.submission(key, {
    customerId: f.identities[1].customerId, canDispatch: () => true,
  }), (error) => error.code === 'NOT_FOUND');
  await assert.rejects(service.eligibleOrders(page, options), (error) => error.code === 'CUSTOMER_SUPERSEDED');
  assert.equal(calls.filter((call) => call.method === 'POST').length, 3);
  assert.equal(f.app.db.get('SELECT count(*) AS count FROM customer_returns').count, 1);
  index = 0;
  const identity = createAuthState();
  const principal = session(Date.now());
  principal.customer.customerId = f.identities[0].customerId;
  identity.setIdentity('authenticated', 'restored', principal);
  const values = new Map();
  const storage = {
    getItem: (name) => values.get(name) ?? null,
    setItem: (name, value) => values.set(name, value),
    removeItem: (name) => values.delete(name),
  };
  const lostKey = randomUUID();
  const makeController = () => createReturnController({
    identity,
    navigation: { canAccess: () => true },
    uuid: () => lostKey,
    service: createReturnService({ configuration: settings, fetchImpl, origin: () => 'http://localhost:3000' }),
    recovery: (customerId, current) => createReturnRecoveryService({
      customerId,
      current,
      getStorage: () => storage,
      locks: { request: async (name, lockOptions, callback) => callback({ name }) },
    }),
  });
  const original = makeController();
  t.after(() => original.dispose());
  original.acquire();
  await original.selectOrder(paid.orderId);
  await original.next();
  original.setQuantity(eligible.products[0].lineId, 1);
  await original.next();
  original.setDetails(eligible.products[0].lineId, eligible.reasons[0], 'Private in-memory comment');
  await original.next(); await original.next(); original.confirm(true);
  loseResponse = true;
  assert.equal(await original.submit(), null);
  assert.equal(original.getSnapshot().submission.status, 'uncertain');
  assert.deepEqual(JSON.parse([...values.values()][0]), {
    version: 1, key: lostKey, returnId: null,
  });
  assert.equal(f.app.db.get('SELECT count(*) AS count FROM customer_returns').count, 2);
  original.dispose();
  const beforeRecovery = calls.filter((call) => call.method === 'POST').length;
  const reloaded = makeController();
  t.after(() => reloaded.dispose());
  reloaded.acquire();
  await reloaded.recover();
  assert.equal(reloaded.getSnapshot().submission.status, 'completed');
  assert.equal(reloaded.getSnapshot().details.data.items[0].comment, 'Private in-memory comment');
  assert.equal(reloaded.getSnapshot().recovery.status, 'clear');
  assert.equal(values.size, 0);
  assert.equal(calls.filter((call) => call.method === 'POST').length, beforeRecovery);
  assert.equal(f.app.db.get('SELECT count(*) AS count FROM customer_returns').count, 2);
});
