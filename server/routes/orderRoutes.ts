import { createHash, randomBytes } from 'node:crypto';
import { NextFunction, Request, Response, Router } from 'express';
import mongoose, { Types } from 'mongoose';
import { authenticate } from '../middleware/authMiddleware';
import { Order } from '../models/Order';
import { PaymentEvent } from '../models/PaymentEvent';
import { Product } from '../models/Product';
import { verifyRazorpayPaymentSignature, verifyRazorpayWebhookSignature } from '../security/razorpay';
import { createRazorpayOrder } from '../services/razorpayClient';
import { sendTransactionalEmail } from '../services/notifications';

export const orderRouter = Router();

interface CheckoutLine {
  productId: string;
  selectedSize: string;
  selectedColor: string;
  quantity: number;
}

interface CheckoutAddress {
  fullName: string;
  phone: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  state: string;
  postalCode: string;
  country: 'India';
}

interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

function commerceConfig() {
  const shippingValue = process.env.SHIPPING_FLAT_RATE ?? '';
  const taxValue = process.env.TAX_RATE_BPS ?? '';
  const shipping = /^\d+$/.test(shippingValue) ? Number(shippingValue) : Number.NaN;
  const taxRateBasisPoints = /^\d+$/.test(taxValue) ? Number(taxValue) : Number.NaN;
  const testGatewayReady = process.env.RAZORPAY_MODE === 'test' &&
    Boolean(process.env.RAZORPAY_KEY_ID?.startsWith('rzp_test_') && process.env.RAZORPAY_KEY_SECRET);
  return {
    enabled: process.env.COMMERCE_ENABLED === 'true' &&
      Number.isSafeInteger(shipping) && shipping >= 0 &&
      Number.isSafeInteger(taxRateBasisPoints) && taxRateBasisPoints >= 0 && taxRateBasisPoints <= 10000 &&
      testGatewayReady,
    testGatewayReady,
    shipping,
    taxRateBasisPoints,
  };
}

function validAddress(value: unknown): value is CheckoutAddress {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const address = value as Record<string, unknown>;
  return typeof address.fullName === 'string' && address.fullName.trim().length >= 2 && address.fullName.trim().length <= 100 &&
    typeof address.phone === 'string' && /^[6-9]\d{9}$/.test(address.phone.trim()) &&
    typeof address.addressLine1 === 'string' && address.addressLine1.trim().length >= 10 && address.addressLine1.trim().length <= 200 &&
    (address.addressLine2 === undefined || typeof address.addressLine2 === 'string' && address.addressLine2.trim().length <= 200) &&
    typeof address.city === 'string' && address.city.trim().length > 0 && address.city.trim().length <= 100 &&
    typeof address.state === 'string' && address.state.trim().length > 0 && address.state.trim().length <= 100 &&
    typeof address.postalCode === 'string' && /^\d{6}$/.test(address.postalCode.trim()) &&
    (address.country === undefined || address.country === 'India');
}

function normalizeCheckoutAddress(address: CheckoutAddress): CheckoutAddress {
  return {
    fullName: address.fullName.trim(),
    phone: address.phone.trim(),
    addressLine1: address.addressLine1.trim(),
    addressLine2: address.addressLine2?.trim() || undefined,
    city: address.city.trim(),
    state: address.state.trim(),
    postalCode: address.postalCode.trim(),
    country: 'India',
  };
}

function parseCheckoutLines(value: unknown): CheckoutLine[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 50) return null;
  const lines: CheckoutLine[] = [];
  for (const rawLine of value) {
    if (!rawLine || typeof rawLine !== 'object' || Array.isArray(rawLine)) return null;
    const line = rawLine as Record<string, unknown>;
    if (typeof line.productId !== 'string' || line.productId.trim().length < 1 || line.productId.length > 120 ||
      typeof line.selectedSize !== 'string' || line.selectedSize.length > 40 ||
      typeof line.selectedColor !== 'string' || line.selectedColor.length > 80 ||
      typeof line.quantity !== 'number' || !Number.isSafeInteger(line.quantity) || line.quantity < 1 || line.quantity > 99) return null;
    lines.push({
      productId: line.productId.trim(),
      selectedSize: line.selectedSize.trim(),
      selectedColor: line.selectedColor.trim(),
      quantity: line.quantity,
    });
  }
  const combined = new Map<string, CheckoutLine>();
  for (const line of lines) {
    const key = JSON.stringify([line.productId, line.selectedSize, line.selectedColor]);
    const prior = combined.get(key);
    if (prior) {
      prior.quantity += line.quantity;
      if (prior.quantity > 99) return null;
    } else combined.set(key, line);
  }
  return [...combined.values()];
}

function checkoutPayloadFingerprint(lines: CheckoutLine[], address: CheckoutAddress): string {
  const items = [...lines]
    .map((line) => ({
      productId: line.productId,
      selectedSize: line.selectedSize,
      selectedColor: line.selectedColor,
      quantity: line.quantity,
    }))
    .sort((left, right) =>
      `${left.productId}\u0000${left.selectedSize}\u0000${left.selectedColor}`
        .localeCompare(`${right.productId}\u0000${right.selectedSize}\u0000${right.selectedColor}`),
    );
  const shippingAddress = normalizeCheckoutAddress(address);
  return createHash('sha256').update(JSON.stringify({ items, shippingAddress })).digest('hex');
}

function errorWithStatus(status: number, message: string): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

function orderNumber(): string {
  return `ELAN-${Date.now()}-${randomBytes(3).toString('hex').toUpperCase()}`;
}

function routeId(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

export async function releaseReservation(orderId: Types.ObjectId, session: mongoose.ClientSession): Promise<void> {
  const order = await Order.findOneAndUpdate(
    { _id: orderId.toString(), reservationReleased: false, paymentStatus: { $in: ['pending', 'failed'] } },
    { $set: { reservationReleased: true } },
    { returnDocument: 'after', session },
  );
  if (!order) return;
  for (const item of order.items) {
    await Product.updateOne(
      { _id: item.productId.toString() },
      { $inc: { 'sizeInventory.$[variant].quantity': item.quantity } },
      { arrayFilters: [{ 'variant.size': item.selectedSize }], session },
    );
  }
}

export async function releaseExpiredReservations(): Promise<number> {
  const expiredOrders = await Order.find({
    paymentStatus: 'pending',
    reservationReleased: false,
    reservationExpiresAt: { $lte: new Date() },
  }).select('_id').limit(100).lean();
  let released = 0;
  for (const expired of expiredOrders) {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        await Order.updateOne(
          { _id: expired._id, paymentStatus: 'pending' },
          { $set: { paymentStatus: 'failed', orderStatus: 'cancelled' } },
          { session },
        );
        await releaseReservation(expired._id, session);
      });
      released += 1;
    } finally {
      await session.endSession();
    }
  }
  return released;
}

function jsonResponseError(res: Response, error: unknown, next: NextFunction) {
  const status = typeof error === 'object' && error !== null && 'status' in error
    ? Number((error as { status: unknown }).status)
    : 0;
  if (status >= 400 && status < 600) {
    res.status(status).json({ success: false, message: error instanceof Error ? error.message : 'Order request failed.' });
    return;
  }
  next(error);
}

orderRouter.get('/config', (_req: Request, res: Response) => {
  const config = commerceConfig();
  res.json({
    success: true,
    data: {
      enabled: config.enabled,
      currency: 'INR',
      razorpayKeyId: config.enabled ? process.env.RAZORPAY_KEY_ID : undefined,
      message: config.enabled ? undefined : 'Checkout is not enabled for this preview.',
    },
  });
});

orderRouter.get('/', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const limit = Math.min(50, Math.max(1, Math.floor(Number(req.query.limit) || 20)));
    if (!req.authUser) {
      res.status(401).json({ success: false, message: 'Authentication required.' });
      return;
    }
    const filter = { userId: new Types.ObjectId(req.authUser.id) };
    const [data, total] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Order.countDocuments(filter),
    ]);
    res.json({ success: true, data, pagination: { page, limit, total } });
  } catch (error) {
    next(error);
  }
});

orderRouter.post('/', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  if (!commerceConfig().enabled) {
    res.status(503).json({
      success: false,
      message: 'Checkout is disabled until owner-approved pricing, shipping, tax, inventory, and Razorpay test configuration are set.',
    });
    return;
  }
  const lines = parseCheckoutLines(req.body?.items);
  const address = req.body?.shippingAddress;
  const requestId = req.get('idempotency-key') ?? req.body?.checkoutRequestId;
  if (!lines || !validAddress(address) || typeof requestId !== 'string' || !/^[A-Za-z0-9._-]{12,80}$/.test(requestId)) {
    res.status(400).json({ success: false, message: 'Checkout items, delivery address, or idempotency key are invalid.' });
    return;
  }
  if (!req.authUser) {
    res.status(401).json({ success: false, message: 'Authentication required.' });
    return;
  }
  const shippingAddress = normalizeCheckoutAddress(address);
  const payloadHash = checkoutPayloadFingerprint(lines, shippingAddress);

  try {
    await releaseExpiredReservations();
    const existing = await Order.findOne({ checkoutRequestId: requestId });
    if (existing) {
      if (existing.userId?.toString() !== req.authUser.id) {
        res.status(409).json({ success: false, message: 'This checkout key is already associated with another account.' });
        return;
      }
      if (existing.checkoutPayloadHash !== payloadHash) {
        res.status(409).json({ success: false, message: 'This checkout key was already used with different items or delivery details.' });
        return;
      }
      res.status(200).json({ success: true, data: existing, idempotentReplay: true });
      return;
    }

    const config = commerceConfig();
    const catalogIds = [...new Set(lines.map((line) => line.productId))];
    const products = await Product.find({
      catalogId: { $in: catalogIds },
      isActive: { $ne: false },
      isDemoContent: false,
    }).lean();
    const productByCatalogId = new Map(products.map((product) => [product.catalogId, product]));
    const orderItems = lines.map((line) => {
      const product = productByCatalogId.get(line.productId);
      if (!product || !Number.isSafeInteger(product.price) || product.price < 0 ||
        !product.sizes.includes(line.selectedSize) || !product.colors.includes(line.selectedColor)) {
        throw errorWithStatus(409, 'A selected product variant is unavailable for approved checkout.');
      }
      return {
        productId: product._id,
        sku: product.sku,
        name: product.name,
        price: product.price,
        quantity: line.quantity,
        selectedColor: line.selectedColor,
        selectedSize: line.selectedSize,
        image: product.images[0] ?? '',
      };
    });
    const subtotal = orderItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
    if (!Number.isSafeInteger(subtotal)) throw errorWithStatus(400, 'Checkout total exceeds supported currency precision.');
    const tax = Number((BigInt(subtotal) * BigInt(config.taxRateBasisPoints) + 5000n) / 10000n);
    const shipping = config.shipping;
    const total = subtotal + tax + shipping;
    if (!Number.isSafeInteger(tax) || !Number.isSafeInteger(total) ||
      !Number.isSafeInteger(total * 100) || total < 1) {
      throw errorWithStatus(400, 'Checkout total exceeds supported INR/paise precision.');
    }

    const session = await mongoose.startSession();
    let createdOrder: unknown;
    try {
      await session.withTransaction(async () => {
        for (const item of orderItems) {
          const reserved = await Product.findOneAndUpdate(
            {
              _id: item.productId.toString(),
              isActive: { $ne: false },
              isDemoContent: false,
              sizeInventory: { $elemMatch: { size: item.selectedSize, quantity: { $gte: item.quantity } } },
            },
            { $inc: { 'sizeInventory.$[variant].quantity': -item.quantity } },
            { returnDocument: 'after', arrayFilters: [{ 'variant.size': item.selectedSize }], session },
          );
          if (!reserved) throw errorWithStatus(409, `Not enough confirmed stock for ${item.name}, size ${item.selectedSize}.`);
        }
        const [order] = await Order.create([{
          orderNumber: orderNumber(),
          checkoutRequestId: requestId,
          checkoutPayloadHash: payloadHash,
          userId: req.authUser!.id,
          items: orderItems,
          subtotal,
          discount: 0,
          shipping,
          tax,
          total,
          shippingAddress,
          paymentStatus: 'pending',
          orderStatus: 'placed',
          reservationReleased: false,
          reservationExpiresAt: new Date(Date.now() + 15 * 60_000),
        }], { session });
        createdOrder = order;
      });
    } finally {
      await session.endSession();
    }
    res.status(201).json({ success: true, data: createdOrder });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && (error as { code: unknown }).code === 11000) {
      try {
        const duplicate = await Order.findOne({ checkoutRequestId: requestId });
        if (duplicate && duplicate.userId?.toString() !== req.authUser.id) {
          res.status(409).json({ success: false, message: 'This checkout key is already associated with another account.' });
          return;
        }
        if (duplicate?.userId?.toString() === req.authUser.id && duplicate.checkoutPayloadHash === payloadHash) {
          res.status(200).json({ success: true, data: duplicate, idempotentReplay: true });
          return;
        }
        if (duplicate?.userId?.toString() === req.authUser.id) {
          res.status(409).json({ success: false, message: 'This checkout key was already used with different items or delivery details.' });
          return;
        }
      } catch (lookupError) {
        next(lookupError);
        return;
      }
      res.status(409).json({ success: false, message: 'This checkout key could not be replayed safely. Start a new checkout.' });
      return;
    }
    jsonResponseError(res, error, next);
  }
});

orderRouter.get('/:id', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = routeId(req.params.id);
    if (!req.authUser || !Types.ObjectId.isValid(id)) {
      res.status(404).json({ success: false, message: 'Order not found.' });
      return;
    }
    const order = await Order.findOne({ _id: id, userId: req.authUser.id }).lean();
    if (!order) {
      res.status(404).json({ success: false, message: 'Order not found.' });
      return;
    }
    res.json({ success: true, data: order });
  } catch (error) {
    next(error);
  }
});

orderRouter.post('/:id/payment', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const config = commerceConfig();
    const id = routeId(req.params.id);
    if (!config.enabled || !req.authUser || !Types.ObjectId.isValid(id)) {
      res.status(config.enabled ? 404 : 503).json({ success: false, message: config.enabled ? 'Order not found.' : 'Test checkout is not enabled.' });
      return;
    }
    const order = await Order.findOne({ _id: id, userId: req.authUser.id });
    if (!order) {
      res.status(404).json({ success: false, message: 'Order not found.' });
      return;
    }
    if (order.paymentStatus === 'completed' && order.paymentProviderOrderId) {
      res.json({ success: true, data: { orderId: order.paymentProviderOrderId, amount: order.total * 100, currency: 'INR', keyId: process.env.RAZORPAY_KEY_ID } });
      return;
    }
    if (order.paymentStatus !== 'pending' || order.reservationReleased) {
      res.status(409).json({ success: false, message: 'This order is no longer payable.' });
      return;
    }
    if (order.reservationExpiresAt && order.reservationExpiresAt.getTime() <= Date.now()) {
      res.status(409).json({ success: false, message: 'The stock reservation expired. Please start checkout again.' });
      return;
    }
    if (order.paymentProviderOrderId) {
      res.json({ success: true, data: { orderId: order.paymentProviderOrderId, amount: order.total * 100, currency: 'INR', keyId: process.env.RAZORPAY_KEY_ID } });
      return;
    }
    const initCutoff = new Date(Date.now() - 2 * 60_000);
    const now = new Date();
    const claim = await Order.findOneAndUpdate({
      _id: order._id,
      paymentStatus: 'pending',
      reservationReleased: false,
      reservationExpiresAt: { $gt: now },
      orderStatus: { $in: ['placed', 'confirmed'] },
      paymentProviderOrderId: { $exists: false },
      $or: [{ paymentInitStartedAt: { $exists: false } }, { paymentInitStartedAt: { $lt: initCutoff } }],
    }, { $set: { paymentInitStartedAt: new Date() } }, { returnDocument: 'after' });
    if (!claim) {
      res.status(409).json({ success: false, message: 'Payment setup is already in progress. Retry shortly.' });
      return;
    }
    let paymentOrder: Awaited<ReturnType<typeof createRazorpayOrder>>;
    try {
      paymentOrder = await createRazorpayOrder({ amountInRupees: order.total, receipt: order.orderNumber });
    } catch (gatewayError) {
      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          await Order.updateOne({ _id: order._id, paymentStatus: 'pending', reservationReleased: false }, {
            $set: { paymentStatus: 'failed' },
            $unset: { paymentInitStartedAt: 1 },
          }, { session });
          await releaseReservation(order._id, session);
        });
      } finally {
        await session.endSession();
      }
      next(gatewayError);
      return;
    }
    const savedPaymentOrder = await Order.updateOne({
      _id: order._id,
      paymentStatus: 'pending',
      reservationReleased: false,
      reservationExpiresAt: { $gt: new Date() },
      orderStatus: { $in: ['placed', 'confirmed'] },
      paymentProviderOrderId: { $exists: false },
    }, {
        $set: { paymentProviderOrderId: paymentOrder.id },
        $unset: { paymentInitStartedAt: 1 },
      });
    if (!savedPaymentOrder.matchedCount) {
      res.status(409).json({ success: false, message: 'Order state changed before payment setup completed. Refresh the order before retrying.' });
      return;
    }
    res.json({ success: true, data: { orderId: paymentOrder.id, amount: paymentOrder.amount, currency: paymentOrder.currency, keyId: process.env.RAZORPAY_KEY_ID } });
  } catch (error) {
    next(error);
  }
});

orderRouter.post('/:id/payment/verify', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!commerceConfig().enabled) {
      res.status(503).json({ success: false, message: 'Test checkout is not enabled.' });
      return;
    }
    const { razorpay_order_id: providerOrderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body ?? {};
    if (typeof providerOrderId !== 'string' || typeof paymentId !== 'string' || typeof signature !== 'string') {
      res.status(400).json({ success: false, message: 'Payment verification data is invalid.' });
      return;
    }
    const id = routeId(req.params.id);
    if (!req.authUser || !Types.ObjectId.isValid(id)) {
      res.status(404).json({ success: false, message: 'Payment order was not found.' });
      return;
    }
    const order = await Order.findOne({ _id: id, userId: req.authUser.id });
    if (!order || order.paymentProviderOrderId !== providerOrderId) {
      res.status(404).json({ success: false, message: 'Payment order was not found.' });
      return;
    }
    if (order.paymentStatus === 'completed' && order.paymentId === paymentId) {
      res.json({ success: true, data: { orderNumber: order.orderNumber, paymentStatus: order.paymentStatus } });
      return;
    }
    if (order.reservationReleased || order.orderStatus === 'cancelled' ||
      order.reservationExpiresAt && order.reservationExpiresAt.getTime() <= Date.now()) {
      res.status(409).json({ success: false, message: 'The stock reservation expired. Any late captured payment requires owner reconciliation.' });
      return;
    }
    if (!verifyRazorpayPaymentSignature(providerOrderId, paymentId, signature, process.env.RAZORPAY_KEY_SECRET ?? '')) {
      res.status(400).json({ success: false, message: 'Payment signature is invalid.' });
      return;
    }
    const updated = await Order.findOneAndUpdate({
      _id: order._id,
      paymentStatus: 'pending',
      reservationReleased: false,
      paymentProviderOrderId: providerOrderId,
    }, {
      $set: { paymentStatus: 'completed', paymentId, orderStatus: 'confirmed' },
    }, { returnDocument: 'after' });
    if (!updated) {
      res.status(409).json({ success: false, message: 'Payment status changed; reload the order before continuing.' });
      return;
    }
    res.json({ success: true, data: { orderNumber: updated.orderNumber, paymentStatus: updated.paymentStatus } });
  } catch (error) {
    next(error);
  }
});

orderRouter.post('/:id/requests', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const type = req.body?.type;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (!['cancellation', 'return', 'exchange', 'refund'].includes(type) || reason.length < 5 || reason.length > 1000) {
      res.status(400).json({ success: false, message: 'Request type or reason is invalid.' });
      return;
    }
    const orderId = routeId(req.params.id);
    if (!Types.ObjectId.isValid(orderId)) {
      res.status(404).json({ success: false, message: 'Order not found.' });
      return;
    }
    if (!req.authUser) {
      res.status(401).json({ success: false, message: 'Authentication required.' });
      return;
    }
    const requestType = type as 'cancellation' | 'return' | 'exchange' | 'refund';
    const order = await Order.findOne({ _id: orderId, userId: req.authUser.id });
    if (!order) {
      res.status(404).json({ success: false, message: 'Order not found.' });
      return;
    }
    const requestStatusAllowed =
      requestType === 'cancellation' && order.paymentStatus !== 'completed' && ['placed', 'confirmed'].includes(order.orderStatus) ||
      ['return', 'exchange'].includes(requestType) && order.orderStatus === 'delivered' ||
      requestType === 'refund' && ['completed', 'refund_required'].includes(order.paymentStatus);
    if (!requestStatusAllowed) {
      res.status(409).json({ success: false, message: 'This request is not available for the current order status.' });
      return;
    }
    if (order.customerRequests.some((entry) => entry.type === requestType && entry.status === 'requested')) {
      res.status(409).json({ success: false, message: 'A request of this type is already awaiting review.' });
      return;
    }
    const now = new Date();
    const update = {
      $push: {
        customerRequests: {
          type: requestType,
          status: 'requested',
          reason,
          createdAt: now,
          updatedAt: now,
        },
      },
      $inc: { __v: 1 },
    };
    const updated = requestType === 'cancellation'
      ? await Order.findOneAndUpdate(
        {
          _id: orderId,
          userId: req.authUser.id,
          __v: order.__v,
          paymentStatus: { $ne: 'completed' },
          orderStatus: { $in: ['placed', 'confirmed'] },
        },
        update,
        { returnDocument: 'after' },
      )
      : requestType === 'return' || requestType === 'exchange'
        ? await Order.findOneAndUpdate(
          { _id: orderId, userId: req.authUser.id, __v: order.__v, orderStatus: 'delivered' },
          update,
          { returnDocument: 'after' },
        )
        : await Order.findOneAndUpdate(
          {
            _id: orderId,
            userId: req.authUser.id,
            __v: order.__v,
            paymentStatus: { $in: ['completed', 'refund_required'] },
          },
          update,
          { returnDocument: 'after' },
        );
    if (updated) {
      res.status(201).json({
        success: true,
        data: { orderNumber: updated.orderNumber, requests: updated.customerRequests },
      });
      return;
    }
    const latestOrder = await Order.findOne({ _id: orderId, userId: req.authUser.id });
    if (latestOrder?.customerRequests.some((entry) => entry.type === requestType && entry.status === 'requested')) {
      res.status(409).json({ success: false, message: 'A request of this type is already awaiting review.' });
      return;
    }
    res.status(409).json({ success: false, message: 'This order changed while the request was being submitted. Reload and try again.' });
  } catch (error) {
    next(error);
  }
});

orderRouter.post('/webhooks/razorpay', async (req: RawBodyRequest, res: Response, next: NextFunction) => {
  try {
    const eventId = req.get('x-razorpay-event-id');
    const signature = req.get('x-razorpay-signature') ?? '';
    if (!eventId || eventId.length > 200 || !req.rawBody ||
      !verifyRazorpayWebhookSignature(req.rawBody, signature, process.env.RAZORPAY_WEBHOOK_SECRET ?? '')) {
      res.status(400).json({ success: false, message: 'Webhook signature or event identifier is invalid.' });
      return;
    }
    const eventType = req.body?.event;
    const payment = req.body?.payload?.payment?.entity;
    if (typeof eventType !== 'string') {
      res.status(400).json({ success: false, message: 'Webhook event is invalid.' });
      return;
    }

    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        await PaymentEvent.create([{ eventId, eventType }], { session });
        if (eventType === 'refund.processed') {
          const refund = req.body?.payload?.refund?.entity;
          if (
            typeof refund?.id !== 'string' ||
            typeof refund.payment_id !== 'string' ||
            !Number.isSafeInteger(refund.amount) ||
            refund.amount <= 0 ||
            refund.currency !== 'INR'
          ) {
            throw errorWithStatus(400, 'Refund webhook data is invalid.');
          }
          const order = await Order.findOne({ paymentId: refund.payment_id }).session(session);
          if (!order || !['completed', 'refund_required'].includes(order.paymentStatus)) return;
          await Order.updateOne(
            {
              _id: order._id,
              paymentId: refund.payment_id,
              paymentStatus: { $in: ['completed', 'refund_required'] },
            },
            {
              $set: {
                paymentStatus: refund.amount === order.total * 100
                  ? 'refunded'
                  : 'refund_required',
              },
            },
            { session },
          );
          return;
        }
        if (eventType === 'refund.failed') return;
        if (!['payment.captured', 'payment.failed'].includes(eventType) || typeof payment?.order_id !== 'string') return;
        const order = await Order.findOne({ paymentProviderOrderId: payment.order_id }).session(session);
        if (!order) return;
        if (eventType === 'payment.captured') {
          if (payment.amount !== order.total * 100 || payment.currency !== 'INR' || typeof payment.id !== 'string') {
            throw errorWithStatus(400, 'Webhook amount or currency does not match the order.');
          }
          if (order.paymentStatus === 'failed' || order.reservationReleased || order.orderStatus === 'cancelled') {
            await Order.updateOne({ _id: order._id, paymentStatus: { $in: ['failed', 'pending'] } }, {
              $set: { paymentStatus: 'refund_required', paymentId: payment.id },
            }, { session });
          } else {
            await Order.updateOne({ _id: order._id, paymentStatus: 'pending', reservationReleased: false }, {
              $set: { paymentStatus: 'completed', paymentId: payment.id, orderStatus: 'confirmed' },
            }, { session });
          }
        } else {
          await Order.updateOne({ _id: order._id, paymentStatus: 'pending' }, { $set: { paymentStatus: 'failed' } }, { session });
          await releaseReservation(order._id, session);
        }
      });
    } finally {
      await session.endSession();
    }
    res.json({ success: true, received: true });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && (error as { code: unknown }).code === 11000) {
      res.json({ success: true, received: true, duplicate: true });
      return;
    }
    jsonResponseError(res, error, next);
  }
});
