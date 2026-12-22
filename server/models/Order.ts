import { Schema, model, Document, Types } from 'mongoose';

export interface IOrderItem {
  productId: Types.ObjectId;
  sku: string;
  name: string;
  price: number;
  quantity: number;
  selectedColor: string;
  selectedSize: string;
  image: string;
}

export interface IOrder extends Document {
  orderNumber: string;
  checkoutRequestId: string;
  checkoutPayloadHash?: string;
  userId?: Types.ObjectId;
  guestEmail?: string;
  items: IOrderItem[];
  subtotal: number;
  discount: number;
  shipping: number;
  tax: number;
  total: number;
  shippingAddress: {
    fullName: string;
    phone: string;
    addressLine1: string;
    addressLine2?: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
  };
  paymentStatus: 'pending' | 'completed' | 'failed' | 'refunded' | 'refund_required';
  orderStatus: 'placed' | 'confirmed' | 'shipped' | 'delivered' | 'cancelled';
  trackingNumber?: string;
  paymentProviderOrderId?: string;
  paymentId?: string;
  reservationReleased: boolean;
  reservationExpiresAt?: Date;
  paymentInitStartedAt?: Date;
  customerRequests: Array<{
    type: 'cancellation' | 'return' | 'exchange' | 'refund';
    status: 'requested' | 'approved' | 'rejected' | 'completed';
    reason: string;
    adminNote?: string;
    createdAt: Date;
    updatedAt: Date;
  }>;
  createdAt: Date;
  updatedAt: Date;
}

const OrderSchema = new Schema<IOrder>(
  {
    orderNumber: { type: String, required: true, unique: true },
    checkoutRequestId: { type: String, required: true, unique: true, maxlength: 80 },
    checkoutPayloadHash: { type: String, maxlength: 64 },
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    guestEmail: { type: String },
    items: [
      {
        productId: { type: Schema.Types.ObjectId, ref: 'Product' },
        sku: String,
        name: String,
        price: Number,
        quantity: Number,
        selectedColor: String,
        selectedSize: String,
        image: String,
      },
    ],
    subtotal: { type: Number, required: true },
    discount: { type: Number, default: 0 },
    shipping: { type: Number, default: 0 },
    tax: { type: Number, default: 0, min: 0 },
    total: { type: Number, required: true },
    shippingAddress: {
      fullName: String,
      phone: String,
      addressLine1: String,
      addressLine2: String,
      city: String,
      state: String,
      postalCode: String,
      country: { type: String, default: 'India' },
    },
    paymentStatus: {
      type: String,
      enum: ['pending', 'completed', 'failed', 'refunded', 'refund_required'],
      default: 'pending',
    },
    orderStatus: {
      type: String,
      enum: ['placed', 'confirmed', 'shipped', 'delivered', 'cancelled'],
      default: 'placed',
    },
    trackingNumber: String,
    paymentProviderOrderId: { type: String, index: true },
    paymentId: String,
    reservationReleased: { type: Boolean, default: false },
    reservationExpiresAt: { type: Date, index: true },
    paymentInitStartedAt: Date,
    customerRequests: [{
      type: { type: String, enum: ['cancellation', 'return', 'exchange', 'refund'], required: true },
      status: { type: String, enum: ['requested', 'approved', 'rejected', 'completed'], default: 'requested' },
      reason: { type: String, required: true, maxlength: 1000 },
      adminNote: { type: String, maxlength: 1000 },
      createdAt: { type: Date, default: Date.now },
      updatedAt: { type: Date, default: Date.now },
    }],
  },
  { timestamps: true }
);

export const Order = model<IOrder>('Order', OrderSchema);
