interface RazorpayOrderResponse {
  id: string;
  amount: number;
  currency: string;
  receipt: string;
  status: string;
}

export async function createRazorpayOrder(input: {
  amountInRupees: number;
  receipt: string;
}): Promise<RazorpayOrderResponse> {
  if (process.env.RAZORPAY_MODE !== 'test') {
    throw new Error('Only Razorpay test mode is supported by this preview integration.');
  }
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) throw new Error('Razorpay test credentials are not configured.');
  if (!keyId.startsWith('rzp_test_')) {
    throw new Error('Only Razorpay test key IDs are accepted; live keys are blocked.');
  }
  const amount = input.amountInRupees * 100;
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('Razorpay amount is invalid.');

  const response = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ amount, currency: 'INR', receipt: input.receipt, payment_capture: 1 }),
  });
  if (!response.ok) {
    throw new Error(`Razorpay order creation failed with HTTP ${response.status}.`);
  }
  const result = await response.json() as RazorpayOrderResponse;
  if (!result.id || result.amount !== amount || result.currency !== 'INR' ||
    result.receipt !== input.receipt || result.status !== 'created') {
    throw new Error('Razorpay returned an unexpected order response.');
  }
  return result;
}
