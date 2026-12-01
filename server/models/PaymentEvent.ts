import { Schema, model, Document } from 'mongoose';

export interface IPaymentEvent extends Document {
  eventId: string;
  eventType: string;
  processedAt: Date;
}

const PaymentEventSchema = new Schema<IPaymentEvent>({
  eventId: { type: String, required: true, unique: true },
  eventType: { type: String, required: true },
  processedAt: { type: Date, default: Date.now },
});

export const PaymentEvent = model<IPaymentEvent>('PaymentEvent', PaymentEventSchema);
