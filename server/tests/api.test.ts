import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { after, before, test } from 'node:test';
import type { Server } from 'node:http';
import mongoose, { Types } from 'mongoose';
import { Order } from '../models/Order';
import { AccountToken } from '../models/AccountToken';
import { PaymentEvent } from '../models/PaymentEvent';
import { Product } from '../models/Product';
import { User } from '../models/User';
import { signSession } from '../security/jwt';
import {
  calculateInventorySummary,
  getInventoryProductStatus,
  validateInventoryThreshold,
  validateSizeInventory,
} from '../services/sizeInventory';
import {
  getProductInventoryStatus,
  getSizeAvailability,
} from '../../src/data/sizeInventory';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'unit-test-only-jwt-secret-with-at-least-32-bytes';
process.env.COMMERCE_ENABLED = 'false';

const { default: app } = await import('../index');
let server: Server;
let baseUrl = '';

before(async () => {
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('API test server did not bind to a TCP port.');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
});

async function request(path: string, method = 'GET', body?: unknown) {
  return fetch(`${baseUrl}/api${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
}

test('auth endpoints validate input before database access', async () => {
  const weakRegistration = await request('/auth/register', 'POST', {
    name: 'A',
    email: 'not-an-email',
    password: 'weak',
  });
  assert.equal(weakRegistration.status, 400);

  const invalidLogin = await request('/auth/login', 'POST', {
    email: 'invalid',
    password: '',
  });
  assert.equal(invalidLogin.status, 400);

  const prefixedLogin = await fetch(`${baseUrl}/2427-COMFORTS/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'invalid', password: '' }),
  });
  assert.equal(prefixedLogin.status, 400);
});

test('checkout is explicitly disabled and account-action tokens are validated before database access', async () => {
  const config = await request('/orders/config');
  assert.equal(config.status, 200);
  const configBody = await config.json() as { data: { enabled: boolean } };
  assert.equal(configBody.data.enabled, false);

  const userId = '507f1f77bcf86cd799439011';
  const originalFindById = Object.getOwnPropertyDescriptor(User, 'findById');
  Object.defineProperty(User, 'findById', {
    configurable: true,
    value: () => ({
      select: async () => ({ id: userId, email: 'demo@example.com', role: 'customer', tokenVersion: 0 }),
    }),
  });
  try {
    const disabledCheckout = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        cookie: `elan_session=${signSession(userId, 0)}`,
        origin: baseUrl,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        items: [{ productId: 'demo-product', selectedSize: 'M', selectedColor: 'Black', quantity: 1 }],
        shippingAddress: {},
      }),
    });
    assert.equal(disabledCheckout.status, 503);
  } finally {
    if (originalFindById) Object.defineProperty(User, 'findById', originalFindById);
    else Reflect.deleteProperty(User, 'findById');
  }

  const verification = await request('/auth/email-verification/confirm', 'POST', { token: 'short' });
  assert.equal(verification.status, 400);
  const passwordReset = await request('/auth/password-reset/confirm', 'POST', {
    token: 'short',
    password: 'strongpassword123',
  });
  assert.equal(passwordReset.status, 400);
});

test('email verification tokens are hashed, expiry-checked, and single-use', async () => {
  const userId = new Types.ObjectId('507f1f77bcf86cd799439021');
  const token = 'unit-test-email-verification-token-value-123456';
  const originalTokenConsume = Object.getOwnPropertyDescriptor(AccountToken, 'findOneAndDelete');
  const originalUserUpdate = Object.getOwnPropertyDescriptor(User, 'findByIdAndUpdate');
  let tokenConsumed = false;
  let tokenQuery: Record<string, unknown> | undefined;
  Object.defineProperty(AccountToken, 'findOneAndDelete', {
    configurable: true,
    value: async (query: Record<string, unknown>) => {
      tokenQuery = query;
      if (tokenConsumed) return null;
      tokenConsumed = true;
      return { userId };
    },
  });
  Object.defineProperty(User, 'findByIdAndUpdate', {
    configurable: true,
    value: () => ({
      select: async () => ({
        id: userId.toString(),
        name: 'Demo Customer',
        email: 'demo@example.com',
        role: 'customer',
        tokenVersion: 0,
      }),
    }),
  });
  try {
    const sendConfirmation = () => fetch(`${baseUrl}/api/auth/email-verification/confirm`, {
      method: 'POST',
      headers: { origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    const first = await sendConfirmation();
    assert.equal(first.status, 200);
    assert.match(first.headers.get('set-cookie') ?? '', /HttpOnly/);
    assert.equal(tokenQuery?.tokenHash, createHash('sha256').update(token).digest('hex'));
    assert.notEqual(tokenQuery?.tokenHash, token);
    assert.ok((tokenQuery?.expiresAt as { $gt: Date }).$gt instanceof Date);
    assert.equal((await sendConfirmation()).status, 400);
  } finally {
    if (originalTokenConsume) Object.defineProperty(AccountToken, 'findOneAndDelete', originalTokenConsume);
    else Reflect.deleteProperty(AccountToken, 'findOneAndDelete');
    if (originalUserUpdate) Object.defineProperty(User, 'findByIdAndUpdate', originalUserUpdate);
    else Reflect.deleteProperty(User, 'findByIdAndUpdate');
  }
});

test('password reset hashes the replacement password and invalidates existing sessions', async () => {
  const userId = new Types.ObjectId('507f1f77bcf86cd799439022');
  const token = 'unit-test-password-reset-token-value-123456';
  const originalTokenConsume = Object.getOwnPropertyDescriptor(AccountToken, 'findOneAndDelete');
  const originalUserUpdate = Object.getOwnPropertyDescriptor(User, 'findByIdAndUpdate');
  let capturedUpdate: { $set: { passwordHash: string }; $inc: { tokenVersion: number } } | undefined;
  Object.defineProperty(AccountToken, 'findOneAndDelete', {
    configurable: true,
    value: async () => ({ userId }),
  });
  Object.defineProperty(User, 'findByIdAndUpdate', {
    configurable: true,
    value: (_id: Types.ObjectId, update: typeof capturedUpdate) => {
      capturedUpdate = update;
      return { select: async () => ({ id: userId.toString() }) };
    },
  });
  try {
    const response = await fetch(`${baseUrl}/api/auth/password-reset/confirm`, {
      method: 'POST',
      headers: { origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, password: 'a-new-strong-password-123' }),
    });
    assert.equal(response.status, 200);
    assert.equal(capturedUpdate?.$inc.tokenVersion, 1);
    assert.notEqual(capturedUpdate?.$set.passwordHash, 'a-new-strong-password-123');
    assert.match(capturedUpdate?.$set.passwordHash ?? '', /^scrypt\$/);
    assert.match(response.headers.get('set-cookie') ?? '', /Max-Age=0/);
  } finally {
    if (originalTokenConsume) Object.defineProperty(AccountToken, 'findOneAndDelete', originalTokenConsume);
    else Reflect.deleteProperty(AccountToken, 'findOneAndDelete');
    if (originalUserUpdate) Object.defineProperty(User, 'findByIdAndUpdate', originalUserUpdate);
    else Reflect.deleteProperty(User, 'findByIdAndUpdate');
  }
});

test('profile address updates validate PIN codes and preserve a single default address', async () => {
  const userId = '507f1f77bcf86cd799439011';
  const originalFindById = Object.getOwnPropertyDescriptor(User, 'findById');
  const originalFindByIdAndUpdate = Object.getOwnPropertyDescriptor(User, 'findByIdAndUpdate');
  let savedAddresses: Array<{ street: string; city: string; state: string; postalCode: string; isDefault: boolean }> = [];
  Object.defineProperty(User, 'findById', {
    configurable: true,
    value: () => ({
      select: async () => ({ id: userId, email: 'customer@example.com', role: 'customer', tokenVersion: 0 }),
    }),
  });
  Object.defineProperty(User, 'findByIdAndUpdate', {
    configurable: true,
    value: (_id: string, update: { $set: { addresses: typeof savedAddresses } }) => {
      savedAddresses = update.$set.addresses;
      return {
        select: async () => ({
          id: userId,
          name: 'Customer',
          email: 'customer@example.com',
          role: 'customer',
          addresses: savedAddresses,
        }),
      };
    },
  });

  try {
    const sendAddressUpdate = (addresses: unknown[]) => fetch(`${baseUrl}/api/auth/me`, {
      method: 'PATCH',
      headers: {
        cookie: `elan_session=${signSession(userId, 0)}`,
        origin: baseUrl,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ addresses }),
    });

    const invalidPin = await sendAddressUpdate([
      { street: '12 Demo Street', city: 'Pune', state: 'Maharashtra', postalCode: '123', isDefault: true },
    ]);
    assert.equal(invalidPin.status, 400);

    const conflictingDefaults = await sendAddressUpdate([
      { street: '12 Demo Street', city: 'Pune', state: 'Maharashtra', postalCode: '411001', isDefault: true },
      { street: '4 Sample Road', city: 'Mumbai', state: 'Maharashtra', postalCode: '400001', isDefault: true },
    ]);
    assert.equal(conflictingDefaults.status, 400);

    const validAddresses = await sendAddressUpdate([
      { street: '12 Demo Street', city: 'Pune', state: 'Maharashtra', postalCode: '411001' },
      { street: '4 Sample Road', city: 'Mumbai', state: 'Maharashtra', postalCode: '400001' },
    ]);
    assert.equal(validAddresses.status, 200);
    assert.deepEqual(savedAddresses.map(({ isDefault }) => isDefault), [true, false]);
  } finally {
    if (originalFindById) Object.defineProperty(User, 'findById', originalFindById);
    else Reflect.deleteProperty(User, 'findById');
    if (originalFindByIdAndUpdate) Object.defineProperty(User, 'findByIdAndUpdate', originalFindByIdAndUpdate);
    else Reflect.deleteProperty(User, 'findByIdAndUpdate');
  }
});

test('cart, wishlist, orders and admin routes require verified sessions', async () => {
  for (const path of [
    '/cart',
    '/wishlist',
    '/orders',
    '/admin/overview',
    '/admin/customers',
    '/admin/inventory',
    '/admin/inventory/history',
    '/admin/products',
    '/admin/categories',
    '/admin/orders/507f1f77bcf86cd799439011/notifications/shipping',
    '/admin/products/507f1f77bcf86cd799439011/inventory',
  ]) {
    const response = await request(path);
    assert.equal(response.status, 401, `${path} should reject an unauthenticated request`);
  }
  assert.equal((await request('/orders', 'POST', { items: [] })).status, 401);
});

test('admin catalog writes enforce role authorization and local image-path validation', async () => {
  const adminId = '507f1f77bcf86cd799439011';
  const customerId = '507f1f77bcf86cd799439012';
  const originalFindById = Object.getOwnPropertyDescriptor(User, 'findById');
  Object.defineProperty(User, 'findById', {
    configurable: true,
    value: (id: string) => ({
      select: async () => ({
        id,
        email: id === adminId ? 'admin@example.com' : 'customer@example.com',
        role: id === adminId ? 'admin' : 'customer',
        tokenVersion: 0,
      }),
    }),
  });
  try {
    const sendProduct = (id: string) => fetch(`${baseUrl}/api/admin/products`, {
      method: 'POST',
      headers: {
        cookie: `elan_session=${signSession(id, 0)}`,
        origin: baseUrl,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ images: ['https://unapproved.example/image.jpg'] }),
    });
    assert.equal((await sendProduct(customerId)).status, 403);
    assert.equal((await sendProduct(adminId)).status, 400);

    const invalidCategoryImage = await fetch(`${baseUrl}/api/admin/categories`, {
      method: 'POST',
      headers: {
        cookie: `elan_session=${signSession(adminId, 0)}`,
        origin: baseUrl,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ image: 'https://unapproved.example/category.jpg' }),
    });
    assert.equal(invalidCategoryImage.status, 400);
  } finally {
    if (originalFindById) Object.defineProperty(User, 'findById', originalFindById);
    else Reflect.deleteProperty(User, 'findById');
  }
});

test('admin customer directory exposes only minimal customer data to administrators', async () => {
  const adminId = '507f1f77bcf86cd799439011';
  const customerId = new Types.ObjectId('507f1f77bcf86cd799439012');
  const originalFindById = Object.getOwnPropertyDescriptor(User, 'findById');
  const originalFind = Object.getOwnPropertyDescriptor(User, 'find');
  const originalCountDocuments = Object.getOwnPropertyDescriptor(User, 'countDocuments');
  const originalOrderAggregate = Object.getOwnPropertyDescriptor(Order, 'aggregate');
  Object.defineProperty(User, 'findById', {
    configurable: true,
    value: (id: string) => ({
      select: async () => ({
        id,
        email: id === adminId ? 'admin@example.com' : 'customer@example.com',
        role: id === adminId ? 'admin' : 'customer',
        tokenVersion: 0,
      }),
    }),
  });
  Object.defineProperty(User, 'find', {
    configurable: true,
    value: () => ({
      select() { return this; },
      sort() { return this; },
      skip() { return this; },
      limit() { return this; },
      lean: async () => [{
        _id: customerId,
        name: 'Demo Customer',
        email: 'demo@example.com',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        phone: '+911234567890',
        addresses: [{ street: 'Private street' }],
      }],
    }),
  });
  Object.defineProperty(User, 'countDocuments', { configurable: true, value: async () => 1 });
  Object.defineProperty(Order, 'aggregate', {
    configurable: true,
    value: async () => [{ _id: customerId, orderCount: 2 }],
  });

  try {
    const customerResponse = await fetch(`${baseUrl}/api/admin/customers`, {
      headers: { cookie: `elan_session=${signSession(customerId.toString(), 0)}` },
    });
    assert.equal(customerResponse.status, 403);

    const adminResponse = await fetch(`${baseUrl}/api/admin/customers?limit=20`, {
      headers: { cookie: `elan_session=${signSession(adminId, 0)}` },
    });
    assert.equal(adminResponse.status, 200);
    const responseBody = await adminResponse.json() as {
      data: { customers: Record<string, unknown>[]; pagination: { total: number } };
    };
    assert.deepEqual(responseBody.data.customers, [{
      id: customerId.toString(),
      name: 'Demo Customer',
      email: 'demo@example.com',
      createdAt: '2026-01-01T00:00:00.000Z',
      orderCount: 2,
    }]);
    assert.equal(responseBody.data.pagination.total, 1);
  } finally {
    if (originalFindById) Object.defineProperty(User, 'findById', originalFindById);
    else Reflect.deleteProperty(User, 'findById');
    if (originalFind) Object.defineProperty(User, 'find', originalFind);
    else Reflect.deleteProperty(User, 'find');
    if (originalCountDocuments) Object.defineProperty(User, 'countDocuments', originalCountDocuments);
    else Reflect.deleteProperty(User, 'countDocuments');
    if (originalOrderAggregate) Object.defineProperty(Order, 'aggregate', originalOrderAggregate);
    else Reflect.deleteProperty(Order, 'aggregate');
  }
});

test('admin order transitions reject invalid steps and detect stale updates', async () => {
  const adminId = '507f1f77bcf86cd799439011';
  const orderId = new Types.ObjectId('507f1f77bcf86cd799439013');
  const originalUserFindById = Object.getOwnPropertyDescriptor(User, 'findById');
  const originalOrderFindById = Object.getOwnPropertyDescriptor(Order, 'findById');
  const originalFindOneAndUpdate = Object.getOwnPropertyDescriptor(Order, 'findOneAndUpdate');
  const originalStartSession = Object.getOwnPropertyDescriptor(mongoose, 'startSession');
  let updateAttempts = 0;
  Object.defineProperty(User, 'findById', {
    configurable: true,
    value: () => ({
      select: async () => ({ id: adminId, email: 'admin@example.com', role: 'admin', tokenVersion: 0 }),
    }),
  });
  Object.defineProperty(Order, 'findById', {
    configurable: true,
    value: async () => ({ _id: orderId, id: orderId.toString(), orderStatus: 'placed', paymentStatus: 'completed' }),
  });
  Object.defineProperty(Order, 'findOneAndUpdate', {
    configurable: true,
    value: async (_filter: { orderStatus: string }, update: { $set: { orderStatus: string } }) => {
      updateAttempts += 1;
      assert.equal(update.$set.orderStatus, 'confirmed');
      return updateAttempts === 1
        ? null
        : { id: orderId.toString(), orderStatus: update.$set.orderStatus };
    },
  });
  Object.defineProperty(mongoose, 'startSession', {
    configurable: true,
    value: async () => ({
      withTransaction: async (callback: () => Promise<void>) => callback(),
      endSession: async () => {},
    }),
  });

  try {
    const sendStatusUpdate = (orderStatus: string) => fetch(`${baseUrl}/api/admin/orders/${orderId}/status`, {
      method: 'PATCH',
      headers: {
        cookie: `elan_session=${signSession(adminId, 0)}`,
        origin: baseUrl,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ orderStatus }),
    });

    assert.equal((await sendStatusUpdate('delivered')).status, 400);
    assert.equal((await sendStatusUpdate('confirmed')).status, 409);
    const successfulResponse = await sendStatusUpdate('confirmed');
    assert.equal(successfulResponse.status, 200);
    assert.equal((await successfulResponse.json() as { data: { orderStatus: string } }).data.orderStatus, 'confirmed');
    assert.equal(updateAttempts, 2);
  } finally {
    if (originalUserFindById) Object.defineProperty(User, 'findById', originalUserFindById);
    else Reflect.deleteProperty(User, 'findById');
    if (originalOrderFindById) Object.defineProperty(Order, 'findById', originalOrderFindById);
    else Reflect.deleteProperty(Order, 'findById');
    if (originalFindOneAndUpdate) Object.defineProperty(Order, 'findOneAndUpdate', originalFindOneAndUpdate);
    else Reflect.deleteProperty(Order, 'findOneAndUpdate');
    if (originalStartSession) Object.defineProperty(mongoose, 'startSession', originalStartSession);
    else Reflect.deleteProperty(mongoose, 'startSession');
  }
});

test('admin request review enforces lifecycle transitions and does not claim refunds are issued', async () => {
  const adminId = new Types.ObjectId('507f1f77bcf86cd799439061');
  const orderId = new Types.ObjectId('507f1f77bcf86cd799439062');
  const refundOrderId = new Types.ObjectId('507f1f77bcf86cd799439065');
  const returnRequestId = new Types.ObjectId('507f1f77bcf86cd799439063');
  const refundRequestId = new Types.ObjectId('507f1f77bcf86cd799439064');
  const original = {
    userFindById: Object.getOwnPropertyDescriptor(User, 'findById'),
    orderFindById: Object.getOwnPropertyDescriptor(Order, 'findById'),
    startSession: Object.getOwnPropertyDescriptor(mongoose, 'startSession'),
  };
  const returnOrder = {
    _id: orderId,
    id: orderId.toString(),
    orderNumber: 'ELAN-REQUEST-FIXTURE',
    orderStatus: 'delivered',
    paymentStatus: 'completed',
    reservationReleased: true,
    customerRequests: [{
      _id: returnRequestId,
      type: 'return',
      status: 'requested',
      reason: 'Item arrived damaged',
      updatedAt: new Date(),
    }],
    save: async () => {},
  };
  const refundOrder = {
    ...returnOrder,
    _id: refundOrderId,
    id: refundOrderId.toString(),
    customerRequests: [{
      _id: refundRequestId,
      type: 'refund',
      status: 'approved',
      reason: 'Refund requested',
      updatedAt: new Date(),
    }],
  };
  Object.defineProperty(User, 'findById', {
    configurable: true,
    value: () => ({ select: async () => ({ id: adminId.toString(), email: 'admin@example.com', role: 'admin', tokenVersion: 0 }) }),
  });
  Object.defineProperty(Order, 'findById', {
    configurable: true,
    value: (id: string) => ({
      session: async () => id === orderId.toString() ? returnOrder : refundOrder,
    }),
  });
  Object.defineProperty(mongoose, 'startSession', {
    configurable: true,
    value: async () => ({
      withTransaction: async (callback: () => Promise<void>) => callback(),
      endSession: async () => {},
    }),
  });
  const review = (targetOrderId: Types.ObjectId, requestId: Types.ObjectId, status: string) => fetch(
    `${baseUrl}/api/admin/orders/${targetOrderId}/requests/${requestId}`,
    {
      method: 'PATCH',
      headers: {
        cookie: `elan_session=${signSession(adminId.toString(), 0)}`,
        origin: baseUrl,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status }),
    },
  );
  try {
    const approvedReturn = await review(orderId, returnRequestId, 'approved');
    assert.equal(approvedReturn.status, 200);
    assert.equal(returnOrder.customerRequests[0].status, 'approved');
    assert.equal((await review(orderId, returnRequestId, 'completed')).status, 200);
    assert.equal(returnOrder.customerRequests[0].status, 'completed');
    assert.equal((await review(refundOrderId, refundRequestId, 'completed')).status, 409);
  } finally {
    if (original.userFindById) Object.defineProperty(User, 'findById', original.userFindById);
    else Reflect.deleteProperty(User, 'findById');
    if (original.orderFindById) Object.defineProperty(Order, 'findById', original.orderFindById);
    else Reflect.deleteProperty(Order, 'findById');
    if (original.startSession) Object.defineProperty(mongoose, 'startSession', original.startSession);
    else Reflect.deleteProperty(mongoose, 'startSession');
  }
});

test('customer request writes are concurrency-safe and refunds require a refundable payment', async () => {
  const userId = new Types.ObjectId('507f1f77bcf86cd799439071');
  const paidOrderId = new Types.ObjectId('507f1f77bcf86cd799439072');
  const unpaidCancelledOrderId = new Types.ObjectId('507f1f77bcf86cd799439073');
  const original = {
    userFindById: Object.getOwnPropertyDescriptor(User, 'findById'),
    orderFindOne: Object.getOwnPropertyDescriptor(Order, 'findOne'),
    orderFindOneAndUpdate: Object.getOwnPropertyDescriptor(Order, 'findOneAndUpdate'),
  };
  type RequestEntry = { type: string; status: string; reason: string; createdAt: Date; updatedAt: Date };
  const paidOrder = {
    _id: paidOrderId,
    __v: 0,
    orderNumber: 'ELAN-PAID-REQUEST-FIXTURE',
    paymentStatus: 'completed',
    orderStatus: 'confirmed',
    customerRequests: [] as RequestEntry[],
  };
  const unpaidCancelledOrder = {
    _id: unpaidCancelledOrderId,
    __v: 0,
    orderNumber: 'ELAN-UNPAID-CANCELLED-FIXTURE',
    paymentStatus: 'failed',
    orderStatus: 'cancelled',
    customerRequests: [] as RequestEntry[],
  };
  const orders = new Map([
    [paidOrderId.toString(), paidOrder],
    [unpaidCancelledOrderId.toString(), unpaidCancelledOrder],
  ]);
  let initialPaidReads = 0;
  let releaseReadBarrier = () => {};
  const bothReadsStarted = new Promise<void>((resolve) => {
    releaseReadBarrier = resolve;
  });
  Object.defineProperty(User, 'findById', {
    configurable: true,
    value: () => ({
      select: async () => ({
        id: userId.toString(),
        email: 'customer@example.com',
        role: 'customer',
        tokenVersion: 0,
      }),
    }),
  });
  Object.defineProperty(Order, 'findOne', {
    configurable: true,
    value: async (filter: { _id: string }) => {
      const current = orders.get(String(filter._id));
      if (!current) return null;
      if (current === paidOrder && initialPaidReads < 2) {
        initialPaidReads += 1;
        if (initialPaidReads === 2) releaseReadBarrier();
        await bothReadsStarted;
      }
      return { ...current, customerRequests: [...current.customerRequests] };
    },
  });
  Object.defineProperty(Order, 'findOneAndUpdate', {
    configurable: true,
    value: async (
      filter: {
        _id: string;
        __v: number;
        paymentStatus?: { $in?: string[]; $ne?: string };
        orderStatus?: string | { $in?: string[] };
      },
      update: { $push: { customerRequests: RequestEntry } },
    ) => {
      const current = orders.get(String(filter._id));
      if (!current || current.__v !== filter.__v) return null;
      if (filter.paymentStatus?.$in && !filter.paymentStatus.$in.includes(current.paymentStatus)) return null;
      if (filter.paymentStatus?.$ne && filter.paymentStatus.$ne === current.paymentStatus) return null;
      if (typeof filter.orderStatus === 'string' && filter.orderStatus !== current.orderStatus) return null;
      if (filter.orderStatus && typeof filter.orderStatus !== 'string' &&
        !filter.orderStatus.$in?.includes(current.orderStatus)) return null;
      if (current.customerRequests.some((entry) =>
        entry.type === update.$push.customerRequests.type && entry.status === 'requested')) return null;
      current.customerRequests.push(update.$push.customerRequests);
      current.__v += 1;
      return { ...current, customerRequests: [...current.customerRequests] };
    },
  });
  const sendRequest = (orderId: Types.ObjectId, type: string) => fetch(
    `${baseUrl}/api/orders/${orderId}/requests`,
    {
      method: 'POST',
      headers: {
        cookie: `elan_session=${signSession(userId.toString(), 0)}`,
        origin: baseUrl,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ type, reason: 'Request requires review' }),
    },
  );
  try {
    const simultaneous = await Promise.all([
      sendRequest(paidOrderId, 'refund'),
      sendRequest(paidOrderId, 'refund'),
    ]);
    assert.deepEqual(simultaneous.map((response) => response.status).sort(), [201, 409]);
    assert.equal(paidOrder.customerRequests.length, 1);
    assert.equal((await sendRequest(unpaidCancelledOrderId, 'refund')).status, 409);
    assert.equal(unpaidCancelledOrder.customerRequests.length, 0);
  } finally {
    if (original.userFindById) Object.defineProperty(User, 'findById', original.userFindById);
    else Reflect.deleteProperty(User, 'findById');
    if (original.orderFindOne) Object.defineProperty(Order, 'findOne', original.orderFindOne);
    else Reflect.deleteProperty(Order, 'findOne');
    if (original.orderFindOneAndUpdate) Object.defineProperty(Order, 'findOneAndUpdate', original.orderFindOneAndUpdate);
    else Reflect.deleteProperty(Order, 'findOneAndUpdate');
  }
});

test('size inventory accepts confirmed zero/positive counts and rejects invalid or unknown sizes', () => {
  assert.deepEqual(validateSizeInventory(['S', 'M', 'L'], { S: 0, M: 7 }), {
    inventory: { S: 0, M: 7 },
  });
  assert.match(validateSizeInventory(['S', 'M'], { XL: 2 }).error ?? '', /not available/);
  assert.match(validateSizeInventory(['S'], { S: -1 }).error ?? '', /non-negative whole number/);
  assert.match(validateSizeInventory(['S'], { S: 1.5 }).error ?? '', /non-negative whole number/);
  assert.match(validateSizeInventory(['S'], null).error ?? '', /must be an object/);
});

test('inventory summaries distinguish confirmed, low, sold-out and unconfirmed size variants', () => {
  const products = [
    {
      _id: 'demo',
      sku: 'DEMO',
      name: 'Demo product',
      category: 'underwear',
      sizes: ['S', 'M'],
      images: [],
      isDemoContent: true,
      sizeInventory: [{ size: 'S', quantity: 0 }],
    },
    {
      _id: 'verified',
      sku: 'VERIFIED',
      name: 'Verified product',
      category: 'underwear',
      sizes: ['S', 'M', 'L', 'XL'],
      images: [],
      isDemoContent: false,
      lowStockThreshold: 5,
      sizeInventory: [
        { size: 'S', quantity: 0 },
        { size: 'M', quantity: 3 },
        { size: 'L', quantity: 25 },
      ],
    },
  ];
  assert.deepEqual(calculateInventorySummary(products), {
    totalProducts: 2,
    confirmedStockUnits: 28,
    lowStockVariants: 1,
    soldOutVariants: 1,
    unconfirmedVariants: 3,
  });
  assert.equal(getInventoryProductStatus(products[0]), 'unconfirmed');
  assert.equal(getInventoryProductStatus(products[1]), 'unconfirmed');
  assert.equal(validateInventoryThreshold(10), 10);
  assert.equal(validateInventoryThreshold(0), null);
  assert.equal(validateInventoryThreshold(1.5), null);
  assert.equal(validateInventoryThreshold(10001), null);
});

test('size stock presentation distinguishes unknown, low, available, and sold-out states', () => {
  const product = {
    isDemoContent: false,
    sizes: ['S', 'M', 'L', 'XL'],
    sizeInventory: { S: 0, M: 4, L: 16 },
  };
  assert.deepEqual(getSizeAvailability(product, 'XL'), { status: 'unknown' });
  assert.deepEqual(getSizeAvailability(product, 'S'), { status: 'sold_out', quantity: 0 });
  assert.deepEqual(getSizeAvailability(product, 'M'), { status: 'low', quantity: 4 });
  assert.deepEqual(getSizeAvailability(product, 'L'), { status: 'available', quantity: 16 });
  assert.deepEqual(getSizeAvailability({ ...product, lowStockThreshold: 20 }, 'L'), { status: 'low', quantity: 16 });
  assert.deepEqual(getSizeAvailability({ ...product, isDemoContent: true }, 'L'), { status: 'unknown' });
  assert.equal(getProductInventoryStatus(product), 'in_stock');
  assert.equal(getProductInventoryStatus({
    ...product,
    sizeInventory: { S: 0, M: 0, L: 0, XL: 0 },
  }), 'out_of_stock');
  assert.equal(getProductInventoryStatus({
    ...product,
    isDemoContent: true,
    sizeInventory: { S: 0, M: 0, L: 0, XL: 0 },
  }), 'demo');
});

test('first inventory adjustment accepts a null previous quantity in its audit record', async () => {
  const product = new Product({
    sku: 'INTEGRATION-AUDIT-PROBE',
    name: 'Inventory Validation Probe',
    slug: 'inventory-validation-probe',
    gender: 'unisex',
    category: 'Test',
    price: 1,
    fabric: 'Test',
    description: 'Schema validation fixture.',
    colors: ['Black'],
    sizes: ['M'],
    isDemoContent: false,
    sizeInventory: [{ size: 'M', quantity: 3 }],
    inventoryHistory: [{
      adminId: '507f1f77bcf86cd799439011',
      adminEmail: 'admin@example.test',
      size: 'M',
      previousQuantity: null,
      newQuantity: 3,
      reason: 'Initial verified count',
      createdAt: new Date(),
    }],
  });
  await assert.doesNotReject(product.validate());
  product.set('inventoryHistory.0.newQuantity', 3.5);
  await assert.rejects(product.validate());
});

test('authorized admins can update verified per-size inventory without accepting demo products', async () => {
  const userId = '507f1f77bcf86cd799439011';
  const originalUserFindById = Object.getOwnPropertyDescriptor(User, 'findById');
  const originalProductFindById = Object.getOwnPropertyDescriptor(Product, 'findById');
  const originalProductFindOneAndUpdate = Object.getOwnPropertyDescriptor(Product, 'findOneAndUpdate');
  let versionFilter: { __v?: number } | undefined;
  let inventoryWriteCount = 0;
  const product = {
    _id: '507f1f77bcf86cd799439012',
    id: '507f1f77bcf86cd799439012',
    __v: 2,
    isDemoContent: false,
    sizes: ['S', 'M', 'L'],
    sizeInventory: [{ size: 'L', quantity: 0 }],
    inventoryHistory: [],
  };
  Object.defineProperty(User, 'findById', {
    configurable: true,
    value: () => ({
      select: async () => ({
        id: userId,
        email: 'admin@example.com',
        role: 'admin',
        tokenVersion: 0,
      }),
    }),
  });
  Object.defineProperty(Product, 'findById', {
    configurable: true,
    value: async () => product,
  });
  Object.defineProperty(Product, 'findOneAndUpdate', {
    configurable: true,
    value: async (
      filter: { __v?: number },
      update: {
        $set: { sizeInventory: { size: string; quantity: number }[] };
        $push: { inventoryHistory: { $each: {
          adminId: string;
          adminEmail: string;
          size: string;
          previousQuantity: number | null;
          newQuantity: number;
          reason: string;
          createdAt: Date;
        }[] } };
      }
    ) => {
      inventoryWriteCount += 1;
      versionFilter = filter;
      return {
        ...product,
        sizeInventory: update.$set.sizeInventory,
        inventoryHistory: update.$push.inventoryHistory.$each,
      };
    },
  });

  try {
    const response = await fetch(`${baseUrl}/api/admin/products/${product.id}/inventory`, {
      method: 'PATCH',
      headers: {
        cookie: `elan_session=${signSession(userId, 0)}`,
        origin: baseUrl,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sizeInventory: { S: 0, M: 6 }, reason: 'Approved stock count' }),
    });
    assert.equal(response.status, 200);
    assert.equal(versionFilter?.__v, 2);
    const updated = (await response.json()).data;
    assert.deepEqual(updated.sizeInventory, [
      { size: 'L', quantity: 0 },
      { size: 'S', quantity: 0 },
      { size: 'M', quantity: 6 },
    ]);
    assert.equal(updated.inventoryHistory.length, 2);
    assert.equal(updated.inventoryHistory.find((entry: { size: string }) => entry.size === 'S').previousQuantity, null);
    assert.equal(updated.inventoryHistory.find((entry: { size: string }) => entry.size === 'M').newQuantity, 6);
    assert.equal(versionFilter?.__v, 2);
    product.isDemoContent = true;
    const demoResponse = await fetch(`${baseUrl}/api/admin/products/${product.id}/inventory`, {
      method: 'PATCH',
      headers: {
        cookie: `elan_session=${signSession(userId, 0)}`,
        origin: baseUrl,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sizeInventory: { S: 3 }, reason: 'Rejected demo stock' }),
    });
    assert.equal(demoResponse.status, 409);
    assert.equal(inventoryWriteCount, 1);
  } finally {
    if (originalUserFindById) Object.defineProperty(User, 'findById', originalUserFindById);
    else Reflect.deleteProperty(User, 'findById');
    if (originalProductFindById) Object.defineProperty(Product, 'findById', originalProductFindById);
    else Reflect.deleteProperty(Product, 'findById');
    if (originalProductFindOneAndUpdate) Object.defineProperty(Product, 'findOneAndUpdate', originalProductFindOneAndUpdate);
    else Reflect.deleteProperty(Product, 'findOneAndUpdate');
  }
});

test('customer role cannot read inventory or change stock', async () => {
  const userId = '507f1f77bcf86cd799439011';
  const originalFindById = Object.getOwnPropertyDescriptor(User, 'findById');
  const originalProductFindById = Object.getOwnPropertyDescriptor(Product, 'findById');
  let productReads = 0;
  Object.defineProperty(User, 'findById', {
    configurable: true,
    value: () => ({
      select: async () => ({
        id: userId,
        email: 'customer@example.com',
        role: 'customer',
        tokenVersion: 0,
      }),
    }),
  });
  Object.defineProperty(Product, 'findById', {
    configurable: true,
    value: async () => {
      productReads += 1;
      return null;
    },
  });

  try {
    const cookie = `elan_session=${signSession(userId, 0)}`;
    const readResponse = await fetch(`${baseUrl}/api/admin/inventory`, { headers: { cookie } });
    assert.equal(readResponse.status, 403);
    const updateResponse = await fetch(`${baseUrl}/api/admin/products/507f1f77bcf86cd799439012/inventory`, {
      method: 'PATCH',
      headers: {
        cookie,
        origin: baseUrl,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ size: 'M', quantity: 5, reason: 'Unauthorized attempt' }),
    });
    assert.equal(updateResponse.status, 403);
    assert.equal(productReads, 0);
  } finally {
    if (originalFindById) Object.defineProperty(User, 'findById', originalFindById);
    else Reflect.deleteProperty(User, 'findById');
    if (originalProductFindById) Object.defineProperty(Product, 'findById', originalProductFindById);
    else Reflect.deleteProperty(Product, 'findById');
  }
});

test('inventory endpoint rejects negative, fractional, and invalid-size adjustments', async () => {
  const userId = '507f1f77bcf86cd799439011';
  const originalUserFindById = Object.getOwnPropertyDescriptor(User, 'findById');
  const originalProductFindById = Object.getOwnPropertyDescriptor(Product, 'findById');
  const originalProductFindOneAndUpdate = Object.getOwnPropertyDescriptor(Product, 'findOneAndUpdate');
  const product = {
    _id: '507f1f77bcf86cd799439012',
    id: '507f1f77bcf86cd799439012',
    __v: 0,
    isDemoContent: false,
    sizes: ['S', 'M'],
    sizeInventory: [{ size: 'S', quantity: 1 }],
    inventoryHistory: [],
  };
  let writes = 0;
  Object.defineProperty(User, 'findById', {
    configurable: true,
    value: () => ({
      select: async () => ({ id: userId, email: 'admin@example.com', role: 'admin', tokenVersion: 0 }),
    }),
  });
  Object.defineProperty(Product, 'findById', { configurable: true, value: async () => product });
  Object.defineProperty(Product, 'findOneAndUpdate', {
    configurable: true,
    value: async () => {
      writes += 1;
      return product;
    },
  });
  try {
    const headers = {
      cookie: `elan_session=${signSession(userId, 0)}`,
      origin: baseUrl,
      'Content-Type': 'application/json',
    };
    for (const body of [
      { size: 'S', adjustment: -2, reason: 'Remove excess' },
      { size: 'M', quantity: 1.5, reason: 'Bad count' },
      { size: 'XL', quantity: 2, reason: 'Unknown size' },
    ]) {
      const response = await fetch(`${baseUrl}/api/admin/products/${product.id}/inventory`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify(body),
      });
      assert.equal(response.status, 400);
    }
    assert.equal(writes, 0);
  } finally {
    if (originalUserFindById) Object.defineProperty(User, 'findById', originalUserFindById);
    else Reflect.deleteProperty(User, 'findById');
    if (originalProductFindById) Object.defineProperty(Product, 'findById', originalProductFindById);
    else Reflect.deleteProperty(Product, 'findById');
    if (originalProductFindOneAndUpdate) Object.defineProperty(Product, 'findOneAndUpdate', originalProductFindOneAndUpdate);
    else Reflect.deleteProperty(Product, 'findOneAndUpdate');
  }
});

test('concurrent inventory adjustments use optimistic versioning and record one audit event', async () => {
  const userId = '507f1f77bcf86cd799439011';
  const productId = '507f1f77bcf86cd799439012';
  const originalUserFindById = Object.getOwnPropertyDescriptor(User, 'findById');
  const originalProductFindById = Object.getOwnPropertyDescriptor(Product, 'findById');
  const originalProductFindOneAndUpdate = Object.getOwnPropertyDescriptor(Product, 'findOneAndUpdate');
  const state = {
    version: 3,
    sizeInventory: [{ size: 'M', quantity: 5 }],
    inventoryHistory: [] as { size: string; previousQuantity: number | null; newQuantity: number; reason: string; adminEmail: string }[],
  };
  let reads = 0;
  let releaseReads!: () => void;
  const bothReads = new Promise<void>((resolve) => { releaseReads = resolve; });
  Object.defineProperty(User, 'findById', {
    configurable: true,
    value: () => ({
      select: async () => ({ id: userId, email: 'admin@example.com', role: 'admin', tokenVersion: 0 }),
    }),
  });
  Object.defineProperty(Product, 'findById', {
    configurable: true,
    value: async () => {
      const snapshot = {
        _id: productId,
        id: productId,
        __v: state.version,
        isDemoContent: false,
        sizes: ['M'],
        sizeInventory: [...state.sizeInventory],
        inventoryHistory: [...state.inventoryHistory],
      };
      reads += 1;
      if (reads === 2) releaseReads();
      await bothReads;
      return snapshot;
    },
  });
  Object.defineProperty(Product, 'findOneAndUpdate', {
    configurable: true,
    value: async (
      filter: { __v?: number },
      update: {
        $set: { sizeInventory: { size: string; quantity: number }[] };
        $push: { inventoryHistory: { $each: typeof state.inventoryHistory } };
      },
    ) => {
      if (filter.__v !== state.version) return null;
      state.version += 1;
      state.sizeInventory = update.$set.sizeInventory;
      state.inventoryHistory.push(...update.$push.inventoryHistory.$each);
      return {
        id: productId,
        sizeInventory: state.sizeInventory,
        inventoryHistory: state.inventoryHistory,
      };
    },
  });
  try {
    const sendAdjustment = () => fetch(`${baseUrl}/api/admin/products/${productId}/inventory`, {
      method: 'PATCH',
      headers: {
        cookie: `elan_session=${signSession(userId, 0)}`,
        origin: baseUrl,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ size: 'M', adjustment: 1, reason: 'Concurrent restock' }),
    });
    const responses = await Promise.all([sendAdjustment(), sendAdjustment()]);
    assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409]);
    assert.equal(state.sizeInventory[0].quantity, 6);
    assert.equal(state.inventoryHistory.length, 1);
    assert.equal(state.inventoryHistory[0].adminEmail, 'admin@example.com');
    assert.equal(state.inventoryHistory[0].previousQuantity, 5);
    assert.equal(state.inventoryHistory[0].newQuantity, 6);
  } finally {
    if (originalUserFindById) Object.defineProperty(User, 'findById', originalUserFindById);
    else Reflect.deleteProperty(User, 'findById');
    if (originalProductFindById) Object.defineProperty(Product, 'findById', originalProductFindById);
    else Reflect.deleteProperty(Product, 'findById');
    if (originalProductFindOneAndUpdate) Object.defineProperty(Product, 'findOneAndUpdate', originalProductFindOneAndUpdate);
    else Reflect.deleteProperty(Product, 'findOneAndUpdate');
  }
});

test('authenticated order submission stays disabled until commerce rules are approved', async () => {
  const userId = '507f1f77bcf86cd799439011';
  const originalFindById = Object.getOwnPropertyDescriptor(User, 'findById');
  Object.defineProperty(User, 'findById', {
    configurable: true,
    value: () => ({
      select: async () => ({
        id: userId,
        email: 'customer@example.com',
        role: 'customer',
        tokenVersion: 0,
      }),
    }),
  });

  try {
    const response = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        cookie: `elan_session=${signSession(userId, 0)}`,
        origin: baseUrl,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ items: [] }),
    });
    assert.equal(response.status, 503);
    assert.match((await response.json()).message, /Checkout is disabled/);
  } finally {
    if (originalFindById) {
      Object.defineProperty(User, 'findById', originalFindById);
    } else {
      Reflect.deleteProperty(User, 'findById');
    }
  }
});

test('checkout uses database prices, reserves size stock atomically, and replays idempotently', async () => {
  const userId = new Types.ObjectId('507f1f77bcf86cd799439031');
  const productId = new Types.ObjectId('507f1f77bcf86cd799439032');
  const original = {
    userFindById: Object.getOwnPropertyDescriptor(User, 'findById'),
    productFind: Object.getOwnPropertyDescriptor(Product, 'find'),
    productFindOneAndUpdate: Object.getOwnPropertyDescriptor(Product, 'findOneAndUpdate'),
    orderFind: Object.getOwnPropertyDescriptor(Order, 'find'),
    orderFindOne: Object.getOwnPropertyDescriptor(Order, 'findOne'),
    orderCreate: Object.getOwnPropertyDescriptor(Order, 'create'),
    startSession: Object.getOwnPropertyDescriptor(mongoose, 'startSession'),
  };
  const previousEnv = {
    enabled: process.env.COMMERCE_ENABLED,
    shipping: process.env.SHIPPING_FLAT_RATE,
    tax: process.env.TAX_RATE_BPS,
    mode: process.env.RAZORPAY_MODE,
    keyId: process.env.RAZORPAY_KEY_ID,
    keySecret: process.env.RAZORPAY_KEY_SECRET,
  };
  process.env.COMMERCE_ENABLED = 'true';
  process.env.SHIPPING_FLAT_RATE = '70';
  process.env.TAX_RATE_BPS = '500';
  process.env.RAZORPAY_MODE = 'test';
  process.env.RAZORPAY_KEY_ID = 'rzp_test_fixture';
  process.env.RAZORPAY_KEY_SECRET = 'fixture-secret';
  let stock = 3;
  let createCalls = 0;
  let storedOrder: Record<string, unknown> | null = null;
  Object.defineProperty(User, 'findById', {
    configurable: true,
    value: () => ({ select: async () => ({ id: userId.toString(), email: 'demo@example.com', role: 'customer', tokenVersion: 0 }) }),
  });
  Object.defineProperty(Product, 'find', {
    configurable: true,
    value: () => ({
      lean: async () => [{
        _id: productId,
        catalogId: 'approved-fixture-product',
        sku: 'FIXTURE-001',
        name: 'Approved fixture item',
        price: 500,
        sizes: ['M'],
        colors: ['Black'],
        images: ['/images/fixture.jpg'],
        isActive: true,
        isDemoContent: false,
      }],
    }),
  });
  Object.defineProperty(Product, 'findOneAndUpdate', {
    configurable: true,
    value: async (_filter: { sizeInventory: { $elemMatch: { quantity: { $gte: number } } } }) => {
      const requested = _filter.sizeInventory.$elemMatch.quantity.$gte;
      if (stock < requested) return null;
      stock -= requested;
      return { _id: productId };
    },
  });
  Object.defineProperty(Order, 'find', {
    configurable: true,
    value: () => ({
      select() { return this; },
      limit() { return this; },
      lean: async () => [],
    }),
  });
  Object.defineProperty(Order, 'findOne', {
    configurable: true,
    value: async (filter: { checkoutRequestId?: string }) =>
      storedOrder && filter.checkoutRequestId === storedOrder.checkoutRequestId ? storedOrder : null,
  });
  Object.defineProperty(Order, 'create', {
    configurable: true,
    value: async (documents: Array<Record<string, unknown>>) => {
      createCalls += 1;
      storedOrder = {
        ...documents[0],
        _id: new Types.ObjectId(),
        userId,
      };
      return [storedOrder];
    },
  });
  Object.defineProperty(mongoose, 'startSession', {
    configurable: true,
    value: async () => ({
      withTransaction: async (callback: () => Promise<void>) => callback(),
      endSession: async () => {},
    }),
  });

  const sendCheckout = (key: string, quantity: number, addressLine1 = '12 Fixture Street') => fetch(`${baseUrl}/api/orders`, {
    method: 'POST',
    headers: {
      cookie: `elan_session=${signSession(userId.toString(), 0)}`,
      origin: baseUrl,
      'Idempotency-Key': key,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      items: [{ productId: 'approved-fixture-product', selectedSize: 'M', selectedColor: 'Black', quantity }],
      shippingAddress: {
        fullName: 'Demo Buyer',
        phone: '9876543210',
        addressLine1,
        city: 'Pune',
        state: 'Maharashtra',
        postalCode: '411001',
        country: 'India',
      },
    }),
  });
  try {
    const first = await sendCheckout('checkout-fixture-key-001', 2);
    assert.equal(first.status, 201);
    const firstBody = await first.json() as { data: { subtotal: number; tax: number; shipping: number; total: number } };
    assert.deepEqual(
      { subtotal: firstBody.data.subtotal, tax: firstBody.data.tax, shipping: firstBody.data.shipping, total: firstBody.data.total },
      { subtotal: 1000, tax: 50, shipping: 70, total: 1120 },
    );
    assert.equal(stock, 1);
    const replay = await sendCheckout('checkout-fixture-key-001', 2);
    assert.equal(replay.status, 200);
    assert.equal((await replay.json() as { idempotentReplay: boolean }).idempotentReplay, true);
    assert.equal(createCalls, 1);
    const mismatchedReplay = await sendCheckout('checkout-fixture-key-001', 1);
    assert.equal(mismatchedReplay.status, 409);
    assert.equal(stock, 1);
    const insufficient = await sendCheckout('checkout-fixture-key-002', 2);
    assert.equal(insufficient.status, 409);
    assert.equal(createCalls, 1);
  } finally {
    const restore = (target: object, key: string, descriptor: PropertyDescriptor | undefined) => {
      if (descriptor) Object.defineProperty(target, key, descriptor);
      else Reflect.deleteProperty(target, key);
    };
    restore(User, 'findById', original.userFindById);
    restore(Product, 'find', original.productFind);
    restore(Product, 'findOneAndUpdate', original.productFindOneAndUpdate);
    restore(Order, 'find', original.orderFind);
    restore(Order, 'findOne', original.orderFindOne);
    restore(Order, 'create', original.orderCreate);
    restore(mongoose, 'startSession', original.startSession);
    if (previousEnv.enabled === undefined) delete process.env.COMMERCE_ENABLED;
    else process.env.COMMERCE_ENABLED = previousEnv.enabled;
    if (previousEnv.shipping === undefined) delete process.env.SHIPPING_FLAT_RATE;
    else process.env.SHIPPING_FLAT_RATE = previousEnv.shipping;
    if (previousEnv.tax === undefined) delete process.env.TAX_RATE_BPS;
    else process.env.TAX_RATE_BPS = previousEnv.tax;
    if (previousEnv.mode === undefined) delete process.env.RAZORPAY_MODE;
    else process.env.RAZORPAY_MODE = previousEnv.mode;
    if (previousEnv.keyId === undefined) delete process.env.RAZORPAY_KEY_ID;
    else process.env.RAZORPAY_KEY_ID = previousEnv.keyId;
    if (previousEnv.keySecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = previousEnv.keySecret;
  }
});

test('payment verification rejects an invalid signature and accepts a valid test signature', async () => {
  const userId = new Types.ObjectId('507f1f77bcf86cd799439041');
  const orderId = new Types.ObjectId('507f1f77bcf86cd799439042');
  const secret = 'fixture-payment-secret';
  const original = {
    userFindById: Object.getOwnPropertyDescriptor(User, 'findById'),
    orderFindOne: Object.getOwnPropertyDescriptor(Order, 'findOne'),
    orderFindOneAndUpdate: Object.getOwnPropertyDescriptor(Order, 'findOneAndUpdate'),
  };
  const previousEnv = {
    enabled: process.env.COMMERCE_ENABLED,
    shipping: process.env.SHIPPING_FLAT_RATE,
    tax: process.env.TAX_RATE_BPS,
    mode: process.env.RAZORPAY_MODE,
    keyId: process.env.RAZORPAY_KEY_ID,
    keySecret: process.env.RAZORPAY_KEY_SECRET,
  };
  process.env.COMMERCE_ENABLED = 'true';
  process.env.SHIPPING_FLAT_RATE = '0';
  process.env.TAX_RATE_BPS = '0';
  process.env.RAZORPAY_MODE = 'test';
  process.env.RAZORPAY_KEY_ID = 'rzp_test_fixture';
  process.env.RAZORPAY_KEY_SECRET = secret;
  const order = {
    _id: orderId,
    userId,
    orderNumber: 'ELAN-PAYMENT-FIXTURE',
    paymentProviderOrderId: 'order_payment_fixture',
    paymentStatus: 'pending',
    orderStatus: 'placed',
    reservationReleased: false,
    reservationExpiresAt: new Date(Date.now() + 60_000),
    total: 1250,
  };
  let successfulUpdates = 0;
  Object.defineProperty(User, 'findById', {
    configurable: true,
    value: () => ({ select: async () => ({ id: userId.toString(), email: 'demo@example.com', role: 'customer', tokenVersion: 0 }) }),
  });
  Object.defineProperty(Order, 'findOne', { configurable: true, value: async () => order });
  Object.defineProperty(Order, 'findOneAndUpdate', {
    configurable: true,
    value: async (_filter: unknown, update: { $set: { paymentStatus: string; paymentId: string; orderStatus: string } }) => {
      successfulUpdates += 1;
      return { ...order, ...update.$set };
    },
  });
  try {
    const signature = createHmac('sha256', secret)
      .update('order_payment_fixture|pay_payment_fixture')
      .digest('hex');
    const verify = (value: string) => fetch(`${baseUrl}/api/orders/${orderId}/payment/verify`, {
      method: 'POST',
      headers: {
        cookie: `elan_session=${signSession(userId.toString(), 0)}`,
        origin: baseUrl,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        razorpay_order_id: 'order_payment_fixture',
        razorpay_payment_id: 'pay_payment_fixture',
        razorpay_signature: value,
      }),
    });
    assert.equal((await verify('invalid-signature')).status, 400);
    assert.equal(successfulUpdates, 0);
    const valid = await verify(signature);
    assert.equal(valid.status, 200);
    assert.equal((await valid.json() as { data: { paymentStatus: string } }).data.paymentStatus, 'completed');
    assert.equal(successfulUpdates, 1);
  } finally {
    const restore = (target: object, key: string, descriptor: PropertyDescriptor | undefined) => {
      if (descriptor) Object.defineProperty(target, key, descriptor);
      else Reflect.deleteProperty(target, key);
    };
    restore(User, 'findById', original.userFindById);
    restore(Order, 'findOne', original.orderFindOne);
    restore(Order, 'findOneAndUpdate', original.orderFindOneAndUpdate);
    if (previousEnv.enabled === undefined) delete process.env.COMMERCE_ENABLED;
    else process.env.COMMERCE_ENABLED = previousEnv.enabled;
    if (previousEnv.shipping === undefined) delete process.env.SHIPPING_FLAT_RATE;
    else process.env.SHIPPING_FLAT_RATE = previousEnv.shipping;
    if (previousEnv.tax === undefined) delete process.env.TAX_RATE_BPS;
    else process.env.TAX_RATE_BPS = previousEnv.tax;
    if (previousEnv.mode === undefined) delete process.env.RAZORPAY_MODE;
    else process.env.RAZORPAY_MODE = previousEnv.mode;
    if (previousEnv.keyId === undefined) delete process.env.RAZORPAY_KEY_ID;
    else process.env.RAZORPAY_KEY_ID = previousEnv.keyId;
    if (previousEnv.keySecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = previousEnv.keySecret;
  }
});

test('payment initialization creates one server-side Razorpay test order per reserved order', async () => {
  const userId = new Types.ObjectId('507f1f77bcf86cd799439071');
  const orderId = new Types.ObjectId('507f1f77bcf86cd799439072');
  const original = {
    userFindById: Object.getOwnPropertyDescriptor(User, 'findById'),
    orderFindOne: Object.getOwnPropertyDescriptor(Order, 'findOne'),
    orderFindOneAndUpdate: Object.getOwnPropertyDescriptor(Order, 'findOneAndUpdate'),
    orderUpdateOne: Object.getOwnPropertyDescriptor(Order, 'updateOne'),
  };
  const originalFetch = globalThis.fetch;
  const previousEnv = {
    enabled: process.env.COMMERCE_ENABLED,
    shipping: process.env.SHIPPING_FLAT_RATE,
    tax: process.env.TAX_RATE_BPS,
    mode: process.env.RAZORPAY_MODE,
    keyId: process.env.RAZORPAY_KEY_ID,
    keySecret: process.env.RAZORPAY_KEY_SECRET,
  };
  process.env.COMMERCE_ENABLED = 'true';
  process.env.SHIPPING_FLAT_RATE = '0';
  process.env.TAX_RATE_BPS = '0';
  process.env.RAZORPAY_MODE = 'test';
  process.env.RAZORPAY_KEY_ID = 'rzp_test_fixture';
  process.env.RAZORPAY_KEY_SECRET = 'fixture-secret';
  const order: Record<string, unknown> = {
    _id: orderId,
    userId,
    orderNumber: 'ELAN-PAYMENT-ORDER-FIXTURE',
    paymentStatus: 'pending',
    reservationReleased: false,
    reservationExpiresAt: new Date(Date.now() + 60_000),
    total: 1250,
  };
  let gatewayCalls = 0;
  Object.defineProperty(User, 'findById', {
    configurable: true,
    value: () => ({ select: async () => ({ id: userId.toString(), email: 'demo@example.com', role: 'customer', tokenVersion: 0 }) }),
  });
  Object.defineProperty(Order, 'findOne', { configurable: true, value: async () => order });
  Object.defineProperty(Order, 'findOneAndUpdate', {
    configurable: true,
    value: async () => order,
  });
  Object.defineProperty(Order, 'updateOne', {
    configurable: true,
    value: async (_filter: unknown, update: { $set: { paymentProviderOrderId: string } }) => {
      order.paymentProviderOrderId = update.$set.paymentProviderOrderId;
      return { acknowledged: true, matchedCount: 1 };
    },
  });
  globalThis.fetch = async (input, init) => {
    if (String(input) !== 'https://api.razorpay.com/v1/orders') return originalFetch(input, init);
    gatewayCalls += 1;
    const body = JSON.parse(String(init?.body)) as { amount: number; currency: string; receipt: string };
    return new Response(JSON.stringify({
      id: 'order_provider_fixture',
      amount: body.amount,
      currency: body.currency,
      receipt: body.receipt,
      status: 'created',
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const requestPaymentOrder = () => fetch(`${baseUrl}/api/orders/${orderId}/payment`, {
      method: 'POST',
      headers: {
        cookie: `elan_session=${signSession(userId.toString(), 0)}`,
        origin: baseUrl,
      },
    });
    const first = await requestPaymentOrder();
    assert.equal(first.status, 200);
    const firstData = (await first.json() as { data: { orderId: string; amount: number; keyId: string } }).data;
    assert.deepEqual(firstData, { orderId: 'order_provider_fixture', amount: 125000, currency: 'INR', keyId: 'rzp_test_fixture' });
    const replay = await requestPaymentOrder();
    assert.equal(replay.status, 200);
    assert.equal(gatewayCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (original.userFindById) Object.defineProperty(User, 'findById', original.userFindById);
    else Reflect.deleteProperty(User, 'findById');
    if (original.orderFindOne) Object.defineProperty(Order, 'findOne', original.orderFindOne);
    else Reflect.deleteProperty(Order, 'findOne');
    if (original.orderFindOneAndUpdate) Object.defineProperty(Order, 'findOneAndUpdate', original.orderFindOneAndUpdate);
    else Reflect.deleteProperty(Order, 'findOneAndUpdate');
    if (original.orderUpdateOne) Object.defineProperty(Order, 'updateOne', original.orderUpdateOne);
    else Reflect.deleteProperty(Order, 'updateOne');
    if (previousEnv.enabled === undefined) delete process.env.COMMERCE_ENABLED;
    else process.env.COMMERCE_ENABLED = previousEnv.enabled;
    if (previousEnv.shipping === undefined) delete process.env.SHIPPING_FLAT_RATE;
    else process.env.SHIPPING_FLAT_RATE = previousEnv.shipping;
    if (previousEnv.tax === undefined) delete process.env.TAX_RATE_BPS;
    else process.env.TAX_RATE_BPS = previousEnv.tax;
    if (previousEnv.mode === undefined) delete process.env.RAZORPAY_MODE;
    else process.env.RAZORPAY_MODE = previousEnv.mode;
    if (previousEnv.keyId === undefined) delete process.env.RAZORPAY_KEY_ID;
    else process.env.RAZORPAY_KEY_ID = previousEnv.keyId;
    if (previousEnv.keySecret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = previousEnv.keySecret;
  }
});

test('Razorpay webhook processing is signed, idempotent, and releases failed reservations', async () => {
  const secret = 'fixture-webhook-secret';
  const orderId = new Types.ObjectId('507f1f77bcf86cd799439051');
  const original = {
    paymentEventCreate: Object.getOwnPropertyDescriptor(PaymentEvent, 'create'),
    orderFindOne: Object.getOwnPropertyDescriptor(Order, 'findOne'),
    orderFindOneAndUpdate: Object.getOwnPropertyDescriptor(Order, 'findOneAndUpdate'),
    orderUpdateOne: Object.getOwnPropertyDescriptor(Order, 'updateOne'),
    productUpdateOne: Object.getOwnPropertyDescriptor(Product, 'updateOne'),
    startSession: Object.getOwnPropertyDescriptor(mongoose, 'startSession'),
  };
  const previousWebhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  process.env.RAZORPAY_WEBHOOK_SECRET = secret;
  let duplicateEvent = false;
  let releasedItems = 0;
  let eventSequence = 0;
  const order = {
    _id: orderId,
    orderNumber: 'ELAN-WEBHOOK-FIXTURE',
    total: 1250,
    paymentId: 'pay_refund_fixture',
    paymentStatus: 'pending',
    reservationReleased: false,
    items: [{ productId: new Types.ObjectId('507f1f77bcf86cd799439052'), selectedSize: 'M', quantity: 1 }],
  };
  const partialRefundOrder = {
    ...order,
    _id: new Types.ObjectId('507f1f77bcf86cd799439053'),
    paymentId: 'pay_partial_refund_fixture',
    paymentStatus: 'completed',
  };
  const refundStatusUpdates: { paymentId: string; status: string }[] = [];
  Object.defineProperty(PaymentEvent, 'create', {
    configurable: true,
    value: async () => {
      if (duplicateEvent) throw Object.assign(new Error('duplicate webhook'), { code: 11000 });
      eventSequence += 1;
      return [];
    },
  });
  Object.defineProperty(Order, 'findOne', {
    configurable: true,
    value: (filter: { paymentId?: string }) => ({
      session: async () => filter.paymentId === partialRefundOrder.paymentId ? partialRefundOrder : order,
    }),
  });
  Object.defineProperty(Order, 'findOneAndUpdate', {
    configurable: true,
    value: async () => ({ ...order, paymentStatus: 'failed' }),
  });
  Object.defineProperty(Order, 'updateOne', {
    configurable: true,
    value: async (filter: { paymentId?: string }, update: { $set?: { paymentStatus?: string } }) => {
      if (filter.paymentId && update.$set?.paymentStatus) {
        refundStatusUpdates.push({ paymentId: filter.paymentId, status: update.$set.paymentStatus });
      }
      return { acknowledged: true };
    },
  });
  Object.defineProperty(Product, 'updateOne', {
    configurable: true,
    value: async () => { releasedItems += 1; return { acknowledged: true }; },
  });
  Object.defineProperty(mongoose, 'startSession', {
    configurable: true,
    value: async () => ({
      withTransaction: async (callback: () => Promise<void>) => callback(),
      endSession: async () => {},
    }),
  });
  const sendWebhook = async (eventId: string, event: 'payment.captured' | 'payment.failed') => {
    const body = JSON.stringify({
      event,
      payload: {
        payment: {
          entity: {
            id: `pay_${eventId}`,
            order_id: 'order_webhook_fixture',
            amount: 125000,
            currency: 'INR',
          },
        },
      },
    });
    const signature = createHmac('sha256', secret).update(body).digest('hex');
    return fetch(`${baseUrl}/api/orders/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        origin: baseUrl,
        'Content-Type': 'application/json',
        'x-razorpay-event-id': eventId,
        'x-razorpay-signature': signature,
      },
      body,
    });
  };
  const sendRefundWebhook = async (
    eventId: string,
    event: 'refund.processed' | 'refund.failed',
    paymentId: string,
    amount: number,
  ) => {
    const body = JSON.stringify({
      event,
      payload: {
        refund: {
          entity: { id: `rfnd_${eventId}`, payment_id: paymentId, amount, currency: 'INR' },
        },
      },
    });
    const signature = createHmac('sha256', secret).update(body).digest('hex');
    return fetch(`${baseUrl}/api/orders/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        origin: baseUrl,
        'Content-Type': 'application/json',
        'x-razorpay-event-id': eventId,
        'x-razorpay-signature': signature,
      },
      body,
    });
  };
  try {
    const captured = await sendWebhook('event-captured-fixture', 'payment.captured');
    assert.equal(captured.status, 200);
    duplicateEvent = true;
    const duplicate = await sendWebhook('event-captured-fixture', 'payment.captured');
    assert.equal(duplicate.status, 200);
    assert.equal((await duplicate.json() as { duplicate: boolean }).duplicate, true);

    duplicateEvent = false;
    const failed = await sendWebhook('event-failed-fixture', 'payment.failed');
    assert.equal(failed.status, 200);
    assert.equal(releasedItems, 1);
    assert.equal(eventSequence, 2);

    order.paymentStatus = 'completed';
    const refundProcessed = await sendRefundWebhook(
      'event-refund-processed-fixture',
      'refund.processed',
      order.paymentId,
      order.total * 100,
    );
    assert.equal(refundProcessed.status, 200);
    assert.deepEqual(refundStatusUpdates.at(-1), { paymentId: order.paymentId, status: 'refunded' });

    duplicateEvent = true;
    const duplicateRefund = await sendRefundWebhook(
      'event-refund-processed-fixture',
      'refund.processed',
      order.paymentId,
      order.total * 100,
    );
    assert.equal(duplicateRefund.status, 200);
    assert.equal((await duplicateRefund.json() as { duplicate: boolean }).duplicate, true);

    duplicateEvent = false;
    const partialRefund = await sendRefundWebhook(
      'event-partial-refund-fixture',
      'refund.processed',
      partialRefundOrder.paymentId,
      partialRefundOrder.total * 50,
    );
    assert.equal(partialRefund.status, 200);
    assert.deepEqual(refundStatusUpdates.at(-1), {
      paymentId: partialRefundOrder.paymentId,
      status: 'refund_required',
    });

    const refundFailed = await sendRefundWebhook(
      'event-refund-failed-fixture',
      'refund.failed',
      partialRefundOrder.paymentId,
      partialRefundOrder.total * 100,
    );
    assert.equal(refundFailed.status, 200);
    assert.equal(refundStatusUpdates.length, 2);
  } finally {
    const restore = (target: object, key: string, descriptor: PropertyDescriptor | undefined) => {
      if (descriptor) Object.defineProperty(target, key, descriptor);
      else Reflect.deleteProperty(target, key);
    };
    restore(PaymentEvent, 'create', original.paymentEventCreate);
    restore(Order, 'findOne', original.orderFindOne);
    restore(Order, 'findOneAndUpdate', original.orderFindOneAndUpdate);
    restore(Order, 'updateOne', original.orderUpdateOne);
    restore(Product, 'updateOne', original.productUpdateOne);
    restore(mongoose, 'startSession', original.startSession);
    if (previousWebhookSecret === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET;
    else process.env.RAZORPAY_WEBHOOK_SECRET = previousWebhookSecret;
  }
});

test('cookie-authenticated writes require an allowed request origin', async () => {
  const response = await fetch(`${baseUrl}/api/cart`, {
    method: 'PUT',
    headers: {
      cookie: 'elan_session=not-a-valid-session',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ items: [] }),
  });
  assert.equal(response.status, 403);
});

test('product search rejects invalid filters without a database query', async () => {
  assert.equal((await request('/products?gender=other')).status, 400);
  assert.equal((await request('/products?page=0')).status, 400);
});

test('product pagination uses a stable unique tie-breaker for every page', async () => {
  const originalFind = Object.getOwnPropertyDescriptor(Product, 'find');
  const originalCount = Object.getOwnPropertyDescriptor(Product, 'countDocuments');
  let sortOptions: Record<string, number> | undefined;
  const query = {
    sort(options: Record<string, number>) { sortOptions = options; return this; },
    skip() { return this; },
    limit() { return this; },
    lean: async () => [],
  };
  Object.defineProperty(Product, 'find', { configurable: true, value: () => query });
  Object.defineProperty(Product, 'countDocuments', { configurable: true, value: async () => 0 });

  try {
    const response = await request('/products?page=1&limit=1');
    assert.equal(response.status, 200);
    assert.deepEqual(sortOptions, { createdAt: -1, _id: 1 });
  } finally {
    if (originalFind) Object.defineProperty(Product, 'find', originalFind);
    else Reflect.deleteProperty(Product, 'find');
    if (originalCount) Object.defineProperty(Product, 'countDocuments', originalCount);
    else Reflect.deleteProperty(Product, 'countDocuments');
  }
});

test('contact and newsletter endpoints reject invalid submissions', async () => {
  const contact = await request('/contact', 'POST', { name: 'A', email: 'bad', topic: '', message: 'short' });
  assert.equal(contact.status, 400);

  const newsletter = await request('/newsletter', 'POST', { email: 'person@example.com' });
  assert.equal(newsletter.status, 400);
});
