import { Schema, model, Document, Types } from 'mongoose';

export type AccountTokenPurpose = 'verify_email' | 'password_reset';

export interface IAccountToken extends Document {
  userId: Types.ObjectId;
  tokenHash: string;
  purpose: AccountTokenPurpose;
  expiresAt: Date;
  createdAt: Date;
}

const AccountTokenSchema = new Schema<IAccountToken>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  tokenHash: { type: String, required: true, unique: true },
  purpose: { type: String, enum: ['verify_email', 'password_reset'], required: true },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
}, { timestamps: { createdAt: true, updatedAt: false } });

export const AccountToken = model<IAccountToken>('AccountToken', AccountTokenSchema);
