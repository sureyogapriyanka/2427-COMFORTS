import { NextFunction, Request, Response, Router } from 'express';
import { User } from '../models/User';
import { authenticate } from '../middleware/authMiddleware';
import { hashPassword, isStrongPassword, verifyPassword } from '../security/password';
import { signSession } from '../security/jwt';
import { createHash, randomBytes } from 'node:crypto';
import { AccountToken, type AccountTokenPurpose } from '../models/AccountToken';
import { isTransactionalEmailConfigured, sendTransactionalEmail } from '../services/notifications';

export const authRouter = Router();
const SESSION_COOKIE = 'elan_session';
const ACCOUNT_TOKEN_TTL_MS = 30 * 60 * 1000;

function hashOpaqueToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function createAccountActionUrl(route: 'verify-email' | 'reset-password', token: string): string {
  const configuredOrigin = process.env.FRONTEND_ORIGIN;
  if (!configuredOrigin) throw new Error('FRONTEND_ORIGIN must be configured for account email links.');
  const origin = new URL(configuredOrigin);
  if (origin.protocol !== 'https:' && process.env.NODE_ENV === 'production') {
    throw new Error('FRONTEND_ORIGIN must use HTTPS in production.');
  }
  const basePath = origin.pathname.replace(/\/+$/, '');
  return `${origin.origin}${basePath}/#/${route}?token=${encodeURIComponent(token)}`;
}

async function issueAccountToken(
  userId: string,
  email: string,
  purpose: AccountTokenPurpose
): Promise<void> {
  const token = randomBytes(32).toString('base64url');
  await AccountToken.deleteMany({ userId, purpose });
  await AccountToken.create({
    userId,
    tokenHash: hashOpaqueToken(token),
    purpose,
    expiresAt: new Date(Date.now() + ACCOUNT_TOKEN_TTL_MS),
  });
  try {
    const route = purpose === 'verify_email' ? 'verify-email' : 'reset-password';
    const actionUrl = createAccountActionUrl(route, token);
    await sendTransactionalEmail({
      to: email,
      subject: purpose === 'verify_email' ? 'Verify your 2427 ÉLAN email' : 'Reset your 2427 ÉLAN password',
      text: `Use this one-time link within 30 minutes: ${actionUrl}`,
    });
  } catch (error) {
    await AccountToken.deleteOne({ tokenHash: hashOpaqueToken(token) });
    throw error;
  }
}

function setSessionCookie(res: Response, token: string) {
  const secure = process.env.NODE_ENV === 'production';
  res.append('Set-Cookie', `${SESSION_COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800${secure ? '; Secure' : ''}`);
}

function clearSessionCookie(res: Response) {
  const secure = process.env.NODE_ENV === 'production';
  res.append('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`);
}

authRouter.post('/register', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (name.length < 2 || name.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ success: false, message: 'Enter a valid name and email address.' });
      return;
    }
    if (!isStrongPassword(password)) {
      res.status(400).json({ success: false, message: 'Password must be 12–128 characters and include letters and numbers.' });
      return;
    }
    if (process.env.EMAIL_VERIFICATION_REQUIRED === 'true' &&
      (!process.env.EMAIL_DELIVERY_URL || !process.env.EMAIL_DELIVERY_API_KEY || !process.env.EMAIL_FROM || !process.env.FRONTEND_ORIGIN)) {
      res.status(503).json({ success: false, message: 'Email verification is required but delivery is not configured.' });
      return;
    }
    const user = await User.create({
      name,
      email,
      passwordHash: await hashPassword(password),
      role: 'customer',
    });
    if (process.env.EMAIL_VERIFICATION_REQUIRED === 'true') {
      try {
        await issueAccountToken(user.id, user.email, 'verify_email');
      } catch (error) {
        await User.deleteOne({ _id: user._id });
        throw error;
      }
    }
    if (process.env.EMAIL_VERIFICATION_REQUIRED !== 'true') {
      setSessionCookie(res, signSession(user.id, user.tokenVersion));
    }
    res.status(201).json({
      success: true,
      data: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        emailVerified: user.emailVerified,
        requiresEmailVerification: process.env.EMAIL_VERIFICATION_REQUIRED === 'true',
      },
    });
  } catch (error) {
    next(error);
  }
});

authRouter.post('/login', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length === 0 || password.length > 128) {
      res.status(400).json({ success: false, message: 'Enter a valid email and password.' });
      return;
    }
    const user = await User.findOne({ email }).select('+passwordHash');
    if (!user?.passwordHash || !(await verifyPassword(password, user.passwordHash))) {
      res.status(401).json({ success: false, message: 'Email or password is incorrect.' });
      return;
    }
    if (process.env.EMAIL_VERIFICATION_REQUIRED === 'true' && !user.emailVerified) {
      res.status(403).json({ success: false, message: 'Verify your email address before signing in.' });
      return;
    }
    setSessionCookie(res, signSession(user.id, user.tokenVersion));
    res.json({
      success: true,
      data: { id: user.id, name: user.name, email: user.email, role: user.role },
    });
  } catch (error) {
    next(error);
  }
});

authRouter.get('/me', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = await User.findById(req.authUser?.id).select('_id name email role phone addresses');
    if (!user) {
      res.status(401).json({ success: false, message: 'Account not found.' });
      return;
    }
    res.json({
      success: true,
      data: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        phone: user.phone,
        addresses: user.addresses,
      },
    });
  } catch (error) {
    next(error);
  }
});

authRouter.patch('/me', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const updates: Record<string, unknown> = {};
    if (req.body?.name !== undefined) {
      if (typeof req.body.name !== 'string' || req.body.name.trim().length < 2 || req.body.name.trim().length > 100) {
        res.status(400).json({ success: false, message: 'Name must be between 2 and 100 characters.' });
        return;
      }
      updates.name = req.body.name.trim();
    }
    if (req.body?.phone !== undefined) {
      if (
        typeof req.body.phone !== 'string' ||
        (req.body.phone.trim() !== '' && !/^[+0-9 ()-]{7,20}$/.test(req.body.phone.trim()))
      ) {
        res.status(400).json({ success: false, message: 'Enter a valid phone number.' });
        return;
      }
      updates.phone = req.body.phone.trim();
    }
    if (req.body?.addresses !== undefined) {
      const addresses = req.body.addresses;
      const validAddresses = Array.isArray(addresses) && addresses.length <= 10 &&
        addresses.every((address: unknown) =>
          typeof address === 'object' && address !== null && !Array.isArray(address) &&
          ['street', 'city', 'state'].every((key) =>
            typeof (address as Record<string, unknown>)[key] === 'string' &&
            ((address as Record<string, unknown>)[key] as string).trim().length > 0 &&
            ((address as Record<string, unknown>)[key] as string).trim().length <= 200
          ) &&
          typeof (address as Record<string, unknown>).postalCode === 'string' &&
          /^\d{6}$/.test(((address as Record<string, unknown>).postalCode as string).trim()) &&
          ((address as Record<string, unknown>).isDefault === undefined ||
            typeof (address as Record<string, unknown>).isDefault === 'boolean')
        ) &&
        addresses.filter((address: Record<string, unknown>) => address.isDefault === true).length <= 1;
      if (!validAddresses) {
        res.status(400).json({ success: false, message: 'Address data is invalid. Use six-digit PIN codes and at most one default address.' });
        return;
      }
      const defaultIndex = addresses.findIndex((address: Record<string, unknown>) => address.isDefault === true);
      updates.addresses = addresses.map((address: Record<string, unknown>, index: number) => ({
        street: (address.street as string).trim(),
        city: (address.city as string).trim(),
        state: (address.state as string).trim(),
        postalCode: (address.postalCode as string).trim(),
        isDefault: index === (defaultIndex === -1 && addresses.length > 0 ? 0 : defaultIndex),
      }));
    }
    if (!Object.keys(updates).length) {
      res.status(400).json({ success: false, message: 'No profile fields were provided.' });
      return;
    }
    const user = await User.findByIdAndUpdate(req.authUser?.id, { $set: updates }, { returnDocument: 'after', runValidators: true })
      .select('_id name email role phone addresses');
    if (!user) {
      res.status(404).json({ success: false, message: 'Account not found.' });
      return;
    }
    res.json({ success: true, data: { id: user.id, name: user.name, email: user.email, role: user.role, phone: user.phone, addresses: user.addresses } });
  } catch (error) {
    next(error);
  }
});

authRouter.post('/logout', authenticate, async (req: Request, res: Response, next: NextFunction) => {
  try {
    await User.updateOne({ _id: req.authUser?.id }, { $inc: { tokenVersion: 1 } });
    clearSessionCookie(res);
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

authRouter.post('/email-verification/request', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ success: false, message: 'Enter a valid email address.' });
      return;
    }
    if (!isTransactionalEmailConfigured()) {
      res.status(503).json({ success: false, message: 'Account email delivery is not configured.' });
      return;
    }
    const user = await User.findOne({ email }).select('_id email emailVerified');
    if (user && !user.emailVerified) await issueAccountToken(user.id, user.email, 'verify_email');
    res.status(202).json({ success: true, message: 'If this account can be verified, an email will be sent.' });
  } catch (error) {
    next(error);
  }
});

authRouter.post('/email-verification/confirm', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    if (token.length < 32 || token.length > 128) {
      res.status(400).json({ success: false, message: 'Verification link is invalid or expired.' });
      return;
    }
    const accountToken = await AccountToken.findOneAndDelete({
      tokenHash: hashOpaqueToken(token),
      purpose: 'verify_email',
      expiresAt: { $gt: new Date() },
    });
    if (!accountToken) {
      res.status(400).json({ success: false, message: 'Verification link is invalid or expired.' });
      return;
    }
    const user = await User.findByIdAndUpdate(
      accountToken.userId,
      { $set: { emailVerified: true } },
      { returnDocument: 'after' },
    ).select('_id name email role tokenVersion');
    if (!user) {
      res.status(400).json({ success: false, message: 'Verification link is invalid or expired.' });
      return;
    }
    setSessionCookie(res, signSession(user.id, user.tokenVersion));
    res.json({ success: true, data: { id: user.id, name: user.name, email: user.email, role: user.role, emailVerified: true } });
  } catch (error) {
    next(error);
  }
});

authRouter.post('/password-reset/request', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ success: false, message: 'Enter a valid email address.' });
      return;
    }
    if (!isTransactionalEmailConfigured()) {
      res.status(503).json({ success: false, message: 'Account email delivery is not configured.' });
      return;
    }
    const user = await User.findOne({ email }).select('_id email');
    if (user) await issueAccountToken(user.id, user.email, 'password_reset');
    res.status(202).json({ success: true, message: 'If this account exists, password reset instructions will be sent.' });
  } catch (error) {
    next(error);
  }
});

authRouter.post('/password-reset/confirm', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (token.length < 32 || token.length > 128 || !isStrongPassword(password)) {
      res.status(400).json({ success: false, message: 'Reset link or new password is invalid.' });
      return;
    }
    const accountToken = await AccountToken.findOneAndDelete({
      tokenHash: hashOpaqueToken(token),
      purpose: 'password_reset',
      expiresAt: { $gt: new Date() },
    });
    if (!accountToken) {
      res.status(400).json({ success: false, message: 'Reset link or new password is invalid.' });
      return;
    }
    const user = await User.findByIdAndUpdate(accountToken.userId, {
      $set: { passwordHash: await hashPassword(password) },
      $inc: { tokenVersion: 1 },
    }).select('_id');
    if (!user) {
      res.status(400).json({ success: false, message: 'Reset link or new password is invalid.' });
      return;
    }
    clearSessionCookie(res);
    res.json({ success: true, message: 'Password updated. Sign in with your new password.' });
  } catch (error) {
    next(error);
  }
});
