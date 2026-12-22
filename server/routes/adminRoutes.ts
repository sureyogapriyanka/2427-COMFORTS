import { NextFunction, Request, Response, Router } from 'express';
import mongoose, { Types } from 'mongoose';
import { authenticate, requireAdmin } from '../middleware/authMiddleware';
import { Category } from '../models/Category';
import { Order } from '../models/Order';
import { Product } from '../models/Product';
import { User } from '../models/User';
import { sendShippingNotification } from '../services/notifications';
import { releaseReservation } from './orderRoutes';
import {
  calculateInventorySummary,
  getInventoryProductStatus,
  validateInventoryThreshold,
  validateSizeInventory,
  type InventoryProductSnapshot,
} from '../services/sizeInventory';

export const adminRouter = Router();
adminRouter.use(authenticate, requireAdmin);

const productFields = [
  'catalogId', 'sku', 'name', 'subtitle', 'slug', 'gender', 'category', 'price',
  'compareAt', 'fabric', 'fabricDetails', 'colors', 'sizes', 'badge', 'images',
  'description', 'features', 'isDemoContent', 'isActive',
] as const;
const categoryFields = ['title', 'slug', 'gender', 'tagline', 'description', 'image', 'orderIndex', 'isActive'] as const;
const DEFAULT_LOW_STOCK_THRESHOLD = 10;

interface CustomerAccountRecord {
  _id: Types.ObjectId;
  name: string;
  email: string;
  createdAt: Date;
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function positiveQueryInteger(value: unknown, fallback: number, maximum: number) {
  const parsed = typeof value === 'string' && value.trim() ? Number(value) : fallback;
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= maximum ? parsed : null;
}

function matchesInventoryStatus(
  product: InventoryProductSnapshot,
  status: string,
) {
  if (!status) return true;
  if (status === 'unconfirmed') {
    return product.isDemoContent !== false ||
      product.sizes.some((size) => !product.sizeInventory?.some((variant) => variant.size === size));
  }
  if (product.isDemoContent !== false || product.sizes.length === 0) return false;
  const inventory = new Map((product.sizeInventory ?? []).map(({ size, quantity }) => [size, quantity]));
  const quantities = product.sizes.map((size) => inventory.get(size));
  if (status === 'out_of_stock') return quantities.every((quantity) => quantity === 0);
  const threshold = product.lowStockThreshold ?? DEFAULT_LOW_STOCK_THRESHOLD;
  if (status === 'low_stock') {
    return quantities.some((quantity) =>
      typeof quantity === 'number' && quantity > 0 && quantity <= threshold
    );
  }
  return status === 'in_stock' && quantities.every((quantity) => typeof quantity === 'number') &&
    quantities.some((quantity) => typeof quantity === 'number' && quantity > threshold);
}

function pickFields<T extends readonly string[]>(body: Record<string, unknown>, fields: T) {
  return Object.fromEntries(fields.filter((field) => body[field] !== undefined).map((field) => [field, body[field]]));
}

function validImagePaths(value: unknown): boolean {
  return Array.isArray(value) && value.length <= 20 && value.every((path) =>
    typeof path === 'string' &&
    path.length <= 500 &&
    /^\/?images\/[A-Za-z0-9_./-]+$/.test(path) &&
    !path.split('/').includes('..')
  );
}

function validateProductBody(body: Record<string, unknown>, creating: boolean): string | null {
  if (body.images !== undefined && !validImagePaths(body.images)) return 'Product images must reference local /images/ assets.';
  if (body.colors !== undefined && (!Array.isArray(body.colors) || body.colors.length > 30 ||
    body.colors.some((color) => typeof color !== 'string' || color.trim().length > 80))) return 'Product colors are invalid.';
  if (body.sizes !== undefined && (!Array.isArray(body.sizes) || body.sizes.length > 30 ||
    body.sizes.some((size) => typeof size !== 'string' || size.trim().length > 40))) return 'Product sizes are invalid.';
  if (body.features !== undefined && (!Array.isArray(body.features) || body.features.length > 40 ||
    body.features.some((feature) => typeof feature !== 'string' || feature.trim().length > 300))) return 'Product features are invalid.';
  if (creating && typeof body.description !== 'string') return 'Product description is required.';
  return null;
}

function validateCategoryBody(body: Record<string, unknown>): string | null {
  if (body.image !== undefined && (typeof body.image !== 'string' || !validImagePaths([body.image]))) {
    return 'Category image must reference a local /images/ asset.';
  }
  if (body.orderIndex !== undefined && (!Number.isSafeInteger(body.orderIndex) || Number(body.orderIndex) < 0)) {
    return 'Category display order must be a non-negative whole number.';
  }
  return null;
}

adminRouter.get('/overview', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const [products, categories, customers, orders, sales] = await Promise.all([
      Product.countDocuments({ isActive: { $ne: false } }),
      Category.countDocuments({ isActive: { $ne: false } }),
      User.countDocuments({ role: 'customer' }),
      Order.countDocuments(),
      Order.aggregate([
        { $match: { paymentStatus: 'completed' } },
        { $group: { _id: null, revenue: { $sum: '$total' } } },
      ]),
    ]);
    res.json({
      success: true,
      data: { products, categories, customers, orders, paidRevenue: sales[0]?.revenue ?? 0 },
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.get('/customers', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const page = positiveQueryInteger(req.query.page, 1, 100000);
    const limit = positiveQueryInteger(req.query.limit, 50, 100);
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    if (!page || !limit || search.length > 100) {
      res.status(400).json({ success: false, message: 'Customer list filters are invalid.' });
      return;
    }

    const filter = {
      role: 'customer' as const,
      ...(search
        ? { $or: [{ name: new RegExp(escapeRegex(search), 'i') }, { email: new RegExp(escapeRegex(search), 'i') }] }
        : {}),
    };
    const [customers, total] = await Promise.all([
      User.find(filter)
        .select('_id name email createdAt')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<CustomerAccountRecord[]>(),
      User.countDocuments(filter),
    ]);
    const orderCounts = customers.length
      ? await Order.aggregate([
          { $match: { userId: { $in: customers.map((customer) => customer._id) } } },
          { $group: { _id: '$userId', orderCount: { $sum: 1 } } },
        ])
      : [];
    const countByUserId = new Map(orderCounts.map((entry: { _id: Types.ObjectId; orderCount: number }) => [
      entry._id.toString(),
      entry.orderCount,
    ]));

    res.json({
      success: true,
      data: {
        customers: customers.map((customer) => ({
          id: customer._id.toString(),
          name: customer.name,
          email: customer.email,
          createdAt: customer.createdAt,
          orderCount: countByUserId.get(customer._id.toString()) ?? 0,
        })),
        pagination: { page, limit, total },
      },
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.get('/inventory', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const page = positiveQueryInteger(req.query.page, 1, 100000);
    const limit = positiveQueryInteger(req.query.limit, 50, 100);
    if (!page || !limit) {
      res.status(400).json({ success: false, message: 'Inventory pagination parameters are invalid.' });
      return;
    }

    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const size = typeof req.query.size === 'string' ? req.query.size.trim() : '';
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    if (search.length > 100 || category.length > 120 || size.length > 40) {
      res.status(400).json({ success: false, message: 'An inventory filter is too long.' });
      return;
    }
    if (status && !['low_stock', 'out_of_stock', 'unconfirmed', 'in_stock'].includes(status)) {
      res.status(400).json({ success: false, message: 'Inventory status filter is invalid.' });
      return;
    }

    const products = await Product.find()
      .select('catalogId sku name category sizes images isDemoContent sizeInventory lowStockThreshold')
      .sort({ name: 1 })
      .lean() as unknown as InventoryProductSnapshot[];
    const filtered = products.filter((product) => {
      const matchesSearch = !search ||
        [product.name, product.sku, product.catalogId ?? ''].some((field) =>
          new RegExp(escapeRegex(search), 'i').test(field)
        );
      return matchesSearch &&
        (!category || product.category === category) &&
        (!size || product.sizes.includes(size)) &&
        matchesInventoryStatus(product, status);
    });
    const offset = (page - 1) * limit;
    res.json({
      success: true,
      data: {
        products: filtered.slice(offset, offset + limit).map((product) => ({
          ...product,
          inventoryStatus: getInventoryProductStatus(product),
        })),
        summary: calculateInventorySummary(products),
        pagination: { page, limit, total: filtered.length },
        categories: [...new Set(products.map((product) => product.category))].sort(),
        sizes: [...new Set(products.flatMap((product) => product.sizes))].sort(),
      },
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.get('/inventory/history', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const limit = positiveQueryInteger(req.query.limit, 100, 500);
    if (!limit) {
      res.status(400).json({ success: false, message: 'Inventory history limit is invalid.' });
      return;
    }
    const history = await Product.aggregate([
      { $unwind: '$inventoryHistory' },
      { $sort: { 'inventoryHistory.createdAt': -1 } },
      { $limit: limit },
      {
        $project: {
          _id: 0,
          productId: '$_id',
          catalogId: 1,
          sku: 1,
          productName: '$name',
          size: '$inventoryHistory.size',
          previousQuantity: '$inventoryHistory.previousQuantity',
          newQuantity: '$inventoryHistory.newQuantity',
          reason: '$inventoryHistory.reason',
          adminId: '$inventoryHistory.adminId',
          adminEmail: '$inventoryHistory.adminEmail',
          createdAt: '$inventoryHistory.createdAt',
        },
      },
    ]);
    res.json({ success: true, data: history });
  } catch (error) {
    next(error);
  }
});

adminRouter.get('/products', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit) || 50)));
    const [data, total] = await Promise.all([
      Product.find().sort({ name: 1 }).skip((page - 1) * limit).limit(limit).lean(),
      Product.countDocuments(),
    ]);
    res.json({ success: true, data, pagination: { page, limit, total } });
  } catch (error) {
    next(error);
  }
});

adminRouter.post('/products', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = req.body ?? {};
    const validationMessage = validateProductBody(body, true);
    if (validationMessage) {
      res.status(400).json({ success: false, message: validationMessage });
      return;
    }
    const product = await Product.create(pickFields(body, productFields));
    res.status(201).json({ success: true, data: product });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch('/products/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = req.body ?? {};
    const validationMessage = validateProductBody(body, false);
    if (validationMessage) {
      res.status(400).json({ success: false, message: validationMessage });
      return;
    }
    const fields = pickFields(body, productFields);
    const product = await Product.findByIdAndUpdate(req.params.id, { $set: fields }, { returnDocument: 'after', runValidators: true });
    if (!product) {
      res.status(404).json({ success: false, message: 'Product not found.' });
      return;
    }
    res.json({ success: true, data: product });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch('/products/:id/inventory', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const product = await Product.findById(req.params.id);
    if (!product) {
      res.status(404).json({ success: false, message: 'Product not found.' });
      return;
    }
    if (product.isDemoContent !== false) {
      res.status(409).json({ success: false, message: 'Inventory cannot be confirmed for demo products.' });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    if (!reason || reason.length > 300) {
      res.status(400).json({ success: false, message: 'Provide an inventory adjustment reason of 1–300 characters.' });
      return;
    }
    if (
      (body?.sizeInventory !== undefined && (
        body.size !== undefined || body.quantity !== undefined || body.adjustment !== undefined
      )) ||
      (body?.quantity !== undefined && body.adjustment !== undefined)
    ) {
      res.status(400).json({ success: false, message: 'Provide one inventory update format at a time.' });
      return;
    }
    const actor = req.authUser;
    if (!actor) {
      res.status(401).json({ success: false, message: 'Authentication required.' });
      return;
    }
    const currentInventory = new Map(
      (product.sizeInventory ?? []).map(({ size, quantity }) => [size, quantity])
    );
    const nextInventory = new Map(currentInventory);

    if (body?.sizeInventory !== undefined) {
      const validated = validateSizeInventory(product.sizes, body.sizeInventory);
      if (validated.error || !validated.inventory) {
        res.status(400).json({ success: false, message: validated.error ?? 'Size inventory is invalid.' });
        return;
      }
      for (const [size, quantity] of Object.entries(validated.inventory)) {
        nextInventory.set(size, quantity);
      }
    } else {
      const size = body?.size;
      if (typeof size !== 'string' || !product.sizes.includes(size)) {
        res.status(400).json({ success: false, message: 'Choose a valid size variant for this product.' });
        return;
      }
      const quantity = currentInventory.get(size);
      let nextQuantity: number;
      if (body?.adjustment !== undefined) {
        if (typeof body.adjustment !== 'number' || !Number.isSafeInteger(body.adjustment)) {
          res.status(400).json({ success: false, message: 'Stock adjustment must be a whole number.' });
          return;
        }
        nextQuantity = (quantity ?? 0) + body.adjustment;
      } else if (typeof body?.quantity === 'number' && Number.isSafeInteger(body.quantity)) {
        nextQuantity = body.quantity;
      } else {
        res.status(400).json({ success: false, message: 'Provide a whole-number quantity or stock adjustment.' });
        return;
      }
      if (nextQuantity < 0 || !Number.isSafeInteger(nextQuantity)) {
        res.status(400).json({ success: false, message: 'Inventory cannot be negative or exceed the safe integer range.' });
        return;
      }
      nextInventory.set(size, nextQuantity);
    }

    const changes = [...nextInventory.entries()]
      .filter(([size, quantity]) => currentInventory.get(size) !== quantity)
      .map(([size, newQuantity]) => ({
        adminId: actor.id,
        adminEmail: actor.email,
        size,
        previousQuantity: currentInventory.get(size) ?? null,
        newQuantity,
        reason,
        createdAt: new Date(),
      }));
    if (!changes.length) {
      res.json({
        success: true,
        data: { id: product.id, sizeInventory: product.sizeInventory ?? [], inventoryHistory: [] },
      });
      return;
    }
    const updatedProduct = await Product.findOneAndUpdate(
      { _id: product._id, __v: product.__v ?? 0, isDemoContent: false },
      {
        $set: {
          sizeInventory: Array.from(nextInventory, ([size, quantity]) => ({ size, quantity })),
        },
        $push: { inventoryHistory: { $each: changes } },
        $inc: { __v: 1 },
      },
      { returnDocument: 'after', runValidators: true }
    );
    if (!updatedProduct) {
      res.status(409).json({ success: false, message: 'Inventory changed during this update. Reload and try again.' });
      return;
    }
    res.json({
      success: true,
      data: {
        id: updatedProduct.id,
        sizeInventory: updatedProduct.sizeInventory,
        inventoryHistory: updatedProduct.inventoryHistory ?? [],
      },
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch('/products/:id/inventory/threshold', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const threshold = validateInventoryThreshold(req.body?.lowStockThreshold);
    if (threshold === null) {
      res.status(400).json({ success: false, message: 'Low-stock threshold must be a whole number from 1 to 10000.' });
      return;
    }
    const product = await Product.findById(req.params.id);
    if (!product) {
      res.status(404).json({ success: false, message: 'Product not found.' });
      return;
    }
    const updatedProduct = await Product.findOneAndUpdate(
      { _id: product._id, __v: product.__v ?? 0 },
      { $set: { lowStockThreshold: threshold }, $inc: { __v: 1 } },
      { returnDocument: 'after', runValidators: true },
    );
    if (!updatedProduct) {
      res.status(409).json({ success: false, message: 'Product changed during this update. Reload and try again.' });
      return;
    }
    res.json({ success: true, data: { id: updatedProduct.id, lowStockThreshold: updatedProduct.lowStockThreshold } });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete('/products/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const product = await Product.findByIdAndUpdate(req.params.id, { $set: { isActive: false } }, { returnDocument: 'after' });
    if (!product) {
      res.status(404).json({ success: false, message: 'Product not found.' });
      return;
    }
    res.json({ success: true, data: { id: product.id, isActive: product.isActive } });
  } catch (error) {
    next(error);
  }
});

adminRouter.get('/categories', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.json({ success: true, data: await Category.find().sort({ orderIndex: 1 }).lean() });
  } catch (error) {
    next(error);
  }
});

adminRouter.post('/categories', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = req.body ?? {};
    const validationMessage = validateCategoryBody(body);
    if (validationMessage) {
      res.status(400).json({ success: false, message: validationMessage });
      return;
    }
    const category = await Category.create(pickFields(body, categoryFields));
    res.status(201).json({ success: true, data: category });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch('/categories/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = req.body ?? {};
    const validationMessage = validateCategoryBody(body);
    if (validationMessage) {
      res.status(400).json({ success: false, message: validationMessage });
      return;
    }
    const category = await Category.findByIdAndUpdate(
      req.params.id,
      { $set: pickFields(body, categoryFields) },
      { returnDocument: 'after', runValidators: true }
    );
    if (!category) {
      res.status(404).json({ success: false, message: 'Category not found.' });
      return;
    }
    res.json({ success: true, data: category });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete('/categories/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const category = await Category.findByIdAndUpdate(req.params.id, { $set: { isActive: false } }, { returnDocument: 'after' });
    if (!category) {
      res.status(404).json({ success: false, message: 'Category not found.' });
      return;
    }
    res.json({ success: true, data: { id: category.id, isActive: category.isActive } });
  } catch (error) {
    next(error);
  }
});

adminRouter.get('/orders', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit) || 50)));
    const [data, total] = await Promise.all([
      Order.find().sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Order.countDocuments(),
    ]);
    res.json({ success: true, data, pagination: { page, limit, total } });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch('/orders/:id/status', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const transitions: Record<string, string[]> = {
      placed: ['confirmed', 'cancelled'],
      confirmed: ['shipped', 'cancelled'],
      shipped: ['delivered'],
      delivered: [],
      cancelled: [],
    };
    const order = await Order.findById(req.params.id);
    const nextStatus = req.body?.orderStatus;
    if (!order) {
      res.status(404).json({ success: false, message: 'Order not found.' });
      return;
    }
    if (typeof nextStatus !== 'string' || !transitions[order.orderStatus]?.includes(nextStatus)) {
      res.status(400).json({ success: false, message: 'Order status transition is not allowed.' });
      return;
    }
    if (nextStatus === 'cancelled' && order.paymentStatus === 'completed') {
      res.status(409).json({ success: false, message: 'Paid orders cannot be cancelled here. Submit and process a refund request through the approved payment workflow.' });
      return;
    }
    if (!['cancelled'].includes(nextStatus) && order.paymentStatus !== 'completed') {
      res.status(409).json({ success: false, message: 'An unpaid order cannot advance to fulfillment.' });
      return;
    }
    const trackingNumber = req.body?.trackingNumber;
    if (trackingNumber !== undefined &&
      (nextStatus !== 'shipped' || typeof trackingNumber !== 'string' || trackingNumber.trim().length > 100)) {
      res.status(400).json({ success: false, message: 'Tracking reference is invalid or only applies when shipping an order.' });
      return;
    }
    const session = await mongoose.startSession();
    let updatedStatus: string | undefined;
    try {
      await session.withTransaction(async () => {
        const updatedOrder = await Order.findOneAndUpdate(
          { _id: order._id, orderStatus: order.orderStatus, paymentStatus: order.paymentStatus },
          { $set: {
            orderStatus: nextStatus,
            ...(typeof trackingNumber === 'string' && trackingNumber.trim()
              ? { trackingNumber: trackingNumber.trim() }
              : {}),
          } },
          { returnDocument: 'after', runValidators: true, session },
        );
        if (!updatedOrder) return;
        if (nextStatus === 'cancelled' && !updatedOrder.reservationReleased) {
          await releaseReservation(updatedOrder._id, session);
        }
        updatedStatus = updatedOrder.orderStatus;
      });
    } finally {
      await session.endSession();
    }
    if (!updatedStatus) {
      res.status(409).json({ success: false, message: 'Order status changed before this update was saved. Reload and try again.' });
      return;
    }
    res.json({ success: true, data: { id: order.id, orderStatus: updatedStatus } });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch('/orders/:id/requests/:requestId', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orderId = Array.isArray(req.params.id) ? req.params.id[0] ?? '' : req.params.id;
    const requestId = Array.isArray(req.params.requestId) ? req.params.requestId[0] ?? '' : req.params.requestId;
    const status = req.body?.status;
    const adminNote = typeof req.body?.adminNote === 'string' ? req.body.adminNote.trim() : '';
    if (!Types.ObjectId.isValid(orderId) || !Types.ObjectId.isValid(requestId) ||
      !['approved', 'rejected', 'completed'].includes(status) || adminNote.length > 1000) {
      res.status(400).json({ success: false, message: 'Request review data is invalid.' });
      return;
    }

    const session = await mongoose.startSession();
    let result: { orderNumber: string; type: string; status: string } | undefined;
    let conflict = '';
    try {
      await session.withTransaction(async () => {
        const order = await Order.findById(orderId).session(session);
        if (!order) return;
        const customerRequest = order.customerRequests.find((entry) =>
          String((entry as typeof entry & { _id?: Types.ObjectId })._id) === requestId
        );
        if (!customerRequest) return;
        const transitions: Record<string, string[]> = {
          requested: ['approved', 'rejected'],
          approved: ['completed', 'rejected'],
          rejected: [],
          completed: [],
        };
        if (!transitions[customerRequest.status]?.includes(status)) {
          conflict = 'This request status transition is not allowed.';
          return;
        }
        if (customerRequest.type === 'refund' && status === 'completed') {
          conflict = 'Refund requests cannot be marked complete until an approved payment-provider refund is implemented and reconciled.';
          return;
        }
        if (customerRequest.type === 'cancellation' && status === 'approved') {
          if (order.paymentStatus === 'completed') {
            conflict = 'A paid order cannot be cancelled until its refund is processed through the approved payment workflow.';
            return;
          }
          if (!['placed', 'confirmed'].includes(order.orderStatus)) {
            conflict = 'The order is no longer in a cancellable state.';
            return;
          }
          order.orderStatus = 'cancelled';
          if (!order.reservationReleased) await releaseReservation(order._id, session);
        }
        customerRequest.status = status;
        customerRequest.adminNote = adminNote || undefined;
        customerRequest.updatedAt = new Date();
        await order.save({ session });
        result = { orderNumber: order.orderNumber, type: customerRequest.type, status };
      });

    } finally {
      await session.endSession();
    }
    if (conflict) {
      res.status(409).json({ success: false, message: conflict });
      return;
    }
    if (!result) {
      res.status(404).json({ success: false, message: 'Order request not found.' });
      return;
    }
    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
});

adminRouter.post('/orders/:id/notifications/shipping', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orderId = Array.isArray(req.params.id) ? req.params.id[0] ?? '' : req.params.id;
    if (!Types.ObjectId.isValid(orderId)) {
      res.status(404).json({ success: false, message: 'Order not found.' });
      return;
    }
    const order = await Order.findById(orderId).select('_id orderNumber orderStatus trackingNumber userId');
    if (!order) {
      res.status(404).json({ success: false, message: 'Order not found.' });
      return;
    }
    if (order.orderStatus !== 'shipped' || !order.userId) {
      res.status(409).json({ success: false, message: 'A customer shipping notification requires a shipped account order.' });
      return;
    }
    const customer = await User.findById(order.userId).select('_id email');
    if (!customer?.email) {
      res.status(409).json({ success: false, message: 'The order has no customer email address.' });
      return;
    }
    await sendShippingNotification(customer.email, order.orderNumber, order.trackingNumber);
    res.status(202).json({ success: true, data: { orderNumber: order.orderNumber, notificationStatus: 'sent' } });
  } catch (error) {
    next(error);
  }
});
