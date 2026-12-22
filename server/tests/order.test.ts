import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { calculateOrderTotals } from '../services/orderPricing';
import {
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from '../security/razorpay';
import { createRazorpayOrder } from '../services/razorpayClient';

test('calculates totals from prices supplied by trusted server-side product data', () => {
  assert.deepEqual(
    calculateOrderTotals([{ unitPrice: 499, quantity: 2 }, { unitPrice: 799, quantity: 1 }], 99, 100),
    { subtotal: 1797, discount: 100, shipping: 99, total: 1796 }
  );
  assert.throws(() => calculateOrderTotals([], 99), /invalid values/);
  assert.throws(() => calculateOrderTotals([{ unitPrice: 200, quantity: 1 }], 0, 201), /exceed/);
});

test('verifies Razorpay-compatible payment signatures without enabling charges', () => {
  const secret = 'provider-secret-test';
  const orderId = 'order_test';
  const paymentId = 'pay_test';
  const signature = createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
  assert.equal(verifyRazorpayPaymentSignature(orderId, paymentId, signature, secret), true);
  assert.equal(verifyRazorpayPaymentSignature(orderId, paymentId, signature, 'wrong-secret'), false);
});

test('verifies Razorpay webhook signatures against the exact raw payload', () => {
  const secret = 'provider-webhook-secret-test';
  const payload = Buffer.from('{"event":"payment.captured","payload":{"payment":{"entity":{"id":"pay_test"}}}}');
  const signature = createHmac('sha256', secret).update(payload).digest('hex');
  assert.equal(verifyRazorpayWebhookSignature(payload, signature, secret), true);
  assert.equal(verifyRazorpayWebhookSignature(Buffer.from(`${payload.toString()} `), signature, secret), false);
  assert.equal(verifyRazorpayWebhookSignature(payload, signature, 'wrong-secret'), false);
});

test('creates Razorpay orders only in test mode using backend-supplied rupee totals', async () => {
  const previous = {
    mode: process.env.RAZORPAY_MODE,
    keyId: process.env.RAZORPAY_KEY_ID,
    keySecret: process.env.RAZORPAY_KEY_SECRET,
  };
  const originalFetch = globalThis.fetch;
  process.env.RAZORPAY_MODE = 'test';
  process.env.RAZORPAY_KEY_ID = 'rzp_test_fixture';
  process.env.RAZORPAY_KEY_SECRET = 'fixture-secret';
  let receivedAmount = 0;
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), 'https://api.razorpay.com/v1/orders');
    assert.equal((init?.headers as Record<string, string>).authorization?.startsWith('Basic '), true);
    const body = JSON.parse(String(init?.body)) as { amount: number; currency: string; receipt: string };
    receivedAmount = body.amount;
    assert.equal(body.currency, 'INR');
    assert.equal(body.receipt, 'ELAN-test-receipt');
    return new Response(JSON.stringify({
      id: 'order_test_fixture',
      amount: body.amount,
      currency: body.currency,
      receipt: body.receipt,
      status: 'created',
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const result = await createRazorpayOrder({ amountInRupees: 1250, receipt: 'ELAN-test-receipt' });
    assert.equal(receivedAmount, 125000);
    assert.equal(result.id, 'order_test_fixture');
    process.env.RAZORPAY_MODE = 'live';
    await assert.rejects(
      createRazorpayOrder({ amountInRupees: 1250, receipt: 'ELAN-test-receipt' }),
      /Only Razorpay test mode/
    );
    process.env.RAZORPAY_MODE = 'test';
    process.env.RAZORPAY_KEY_ID = 'rzp_live_fixture';
    await assert.rejects(
      createRazorpayOrder({ amountInRupees: 1250, receipt: 'ELAN-test-receipt' }),
      /Only Razorpay test key IDs/
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (previous.mode === undefined) delete process.env.RAZORPAY_MODE;
    else process.env.RAZORPAY_MODE = previous.mode;
    if (previous.keyId === undefined) delete process.env.RAZORPAY_KEY_ID;
    else process.env.RAZORPAY_KEY_ID = previous.keyId;
    if (previous.keySecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = previous.keySecret;
  }
});
