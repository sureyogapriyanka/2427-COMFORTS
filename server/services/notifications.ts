interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export function isTransactionalEmailConfigured(): boolean {
  return Boolean(process.env.EMAIL_DELIVERY_URL && process.env.EMAIL_DELIVERY_API_KEY &&
    process.env.EMAIL_FROM && process.env.FRONTEND_ORIGIN);
}

export async function sendTransactionalEmail(message: EmailMessage): Promise<void> {
  const endpoint = process.env.EMAIL_DELIVERY_URL;
  const apiKey = process.env.EMAIL_DELIVERY_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!endpoint || !apiKey || !from) {
    throw new Error('Transactional email delivery is not configured.');
  }
  const providerUrl = new URL(endpoint);
  if (process.env.NODE_ENV === 'production' && providerUrl.protocol !== 'https:') {
    throw new Error('Transactional email delivery must use HTTPS in production.');
  }

  const response = await fetch(providerUrl, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ from, to: message.to, subject: message.subject, text: message.text }),
  });
  if (!response.ok) {
    throw new Error(`Transactional email provider returned HTTP ${response.status}.`);
  }
}

export async function sendShippingNotification(
  email: string,
  orderNumber: string,
  trackingNumber?: string
): Promise<void> {
  const tracking = trackingNumber ? ` Tracking reference: ${trackingNumber}.` : '';
  await sendTransactionalEmail({
    to: email,
    subject: `Shipping update for order ${orderNumber}`,
    text: `Your order ${orderNumber} has been marked as shipped.${tracking}`,
  });
}
