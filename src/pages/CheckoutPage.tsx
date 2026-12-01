
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
    ArrowLeft,
    ArrowRight,
    CheckCircle2,
    CreditCard,
    MapPin,
    ShieldCheck,
    ShoppingBag,
    AlertCircle,
    PackageCheck,
} from 'lucide-react';

import { Container } from '../components/ui/Container';
import { useStore } from '../context/StoreContext';
import { formatINR } from '../data/catalog';
import { ProductImage } from '../components/product/ProductImage';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';

const CHECKOUT_SELECTION_KEY = '2427-checkout-selection';

type CheckoutDetails = {
    fullName: string;
    email: string;
    phone: string;
    address: string;
    city: string;
    state: string;
    pincode: string;
};

interface CheckoutConfig {
    enabled: boolean;
    currency: string;
    razorpayKeyId?: string;
    message?: string;
}

interface CheckoutOrder {
    _id?: string;
    id?: string;
    orderNumber: string;
    subtotal: number;
    shipping: number;
    tax: number;
    total: number;
    items: Array<{
        name: string;
        price: number;
        quantity: number;
        selectedColor: string;
        selectedSize: string;
    }>;
}

interface RazorpayPaymentResponse {
    razorpay_order_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
}

interface RazorpayOptions {
    key: string;
    amount: number;
    currency: string;
    name: string;
    description: string;
    order_id: string;
    handler: (response: RazorpayPaymentResponse) => void;
    modal: { ondismiss: () => void };
    theme: { color: string };
}

interface RazorpayCheckout {
    open: () => void;
    on: (event: 'payment.failed', callback: (response: { error?: { description?: string } }) => void) => void;
}

declare global {
    interface Window {
        Razorpay?: new (options: RazorpayOptions) => RazorpayCheckout;
    }
}

const initialDetails: CheckoutDetails = {
    fullName: '',
    email: '',
    phone: '',
    address: '',
    city: '',
    state: '',
    pincode: '',
};

function loadRazorpayCheckout(): Promise<boolean> {
    if (window.Razorpay) return Promise.resolve(true);
    const existing = document.querySelector<HTMLScriptElement>('script[data-razorpay-checkout]');
    if (existing) {
        return new Promise((resolve) => {
            existing.addEventListener('load', () => resolve(Boolean(window.Razorpay)), { once: true });
            existing.addEventListener('error', () => resolve(false), { once: true });
        });
    }
    return new Promise((resolve) => {
        const script = document.createElement('script');
        script.src = 'https://checkout.razorpay.com/v1/checkout.js';
        script.async = true;
        script.dataset.razorpayCheckout = 'true';
        script.onload = () => resolve(Boolean(window.Razorpay));
        script.onerror = () => resolve(false);
        document.head.appendChild(script);
    });
}

function getItemKey(
    productId: string,
    color: string,
    size: string
) {
    return JSON.stringify([productId, color, size]);
}

function loadCheckoutSelection(): string[] | null {
    try {
        const saved = sessionStorage.getItem(
            CHECKOUT_SELECTION_KEY
        );

        if (!saved) return null;

        const parsed: unknown = JSON.parse(saved);

        if (
            Array.isArray(parsed) &&
            parsed.every(
                (item): item is string =>
                    typeof item === 'string'
            )
        ) {
            return parsed;
        }

        return null;
    } catch {
        return null;
    }
}

export function CheckoutPage() {
    const navigate = useNavigate();
    const { user } = useAuth();

    const {
        cart,
        openOverlay,
    } = useStore();

    const [selectedKeys] = useState<string[] | null>(
        loadCheckoutSelection
    );

    const [details, setDetails] =
        useState<CheckoutDetails>(initialDetails);

    const [error, setError] = useState('');
    const [successMessage, setSuccessMessage] =
        useState('');
    const [checkoutConfig, setCheckoutConfig] = useState<CheckoutConfig | null>(null);
    const [configError, setConfigError] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [paymentComplete, setPaymentComplete] = useState(false);
    const [checkoutRequestId, setCheckoutRequestId] = useState(() => crypto.randomUUID());
    const [lastCheckoutFingerprint, setLastCheckoutFingerprint] = useState('');
    const [serverQuote, setServerQuote] = useState<CheckoutOrder | null>(null);

    useEffect(() => {
        let active = true;
        apiRequest<CheckoutConfig>('/orders/config')
            .then((config) => {
                if (active) setCheckoutConfig(config);
            })
            .catch((requestError: unknown) => {
                if (active) {
                    setConfigError(requestError instanceof Error
                        ? requestError.message
                        : 'Checkout status could not be verified.');
                }
            });
        return () => {
            active = false;
        };
    }, []);

    // Products selected from Cart Drawer
    const checkoutItems = useMemo(() => {
        if (selectedKeys === null) {
            return cart;
        }

        return cart.filter((item) =>
            selectedKeys.includes(
                getItemKey(
                    item.product.id,
                    item.selectedColor,
                    item.selectedSize
                )
            )
        );
    }, [cart, selectedKeys]);
    const checkoutFingerprint = JSON.stringify({
        items: checkoutItems.map((item) => ({
            productId: item.product.id,
            selectedColor: item.selectedColor,
            selectedSize: item.selectedSize,
            quantity: item.quantity,
        })),
        shippingAddress: {
            fullName: details.fullName.trim(),
            phone: details.phone.trim(),
            addressLine1: details.address.trim(),
            city: details.city.trim(),
            state: details.state.trim(),
            postalCode: details.pincode.trim(),
            country: 'India',
        },
    });
    const activeServerQuote = checkoutFingerprint === lastCheckoutFingerprint ? serverQuote : null;

    // Calculations
    const subtotal = useMemo(
        () =>
            checkoutItems.reduce(
                (total, item) =>
                    total +
                    item.product.price * item.quantity,
                0
            ),
        [checkoutItems]
    );

    const itemCount = checkoutItems.reduce(
        (total, item) => total + item.quantity,
        0
    );

    const updateField = (
        field: keyof CheckoutDetails,
        value: string
    ) => {
        setDetails((previous) => ({
            ...previous,
            [field]: value,
        }));

        setError('');
        setSuccessMessage('');
        setPaymentComplete(false);
        setServerQuote(null);
    };

    const handleSubmit = async (
        event: FormEvent<HTMLFormElement>
    ) => {
        event.preventDefault();

        setError('');
        setSuccessMessage('');

        if (paymentComplete) {
            setError('This payment has already been verified. Check your account order history.');
            return;
        }
        if (checkoutItems.length === 0) {
            setError(
                'No products are selected for checkout.'
            );
            return;
        }

        if (details.fullName.trim().length < 2) {
            setError('Please enter your full name.');
            return;
        }

        if (
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
                details.email.trim()
            )
        ) {
            setError('Please enter a valid email address.');
            return;
        }

        if (
            !/^[6-9]\d{9}$/.test(
                details.phone.trim()
            )
        ) {
            setError(
                'Please enter a valid 10-digit Indian mobile number.'
            );
            return;
        }

        if (
            details.address.trim().length < 10
        ) {
            setError(
                'Please enter a complete delivery address.'
            );
            return;
        }

        if (
            !/^\d{6}$/.test(
                details.pincode.trim()
            )
        ) {
            setError(
                'Please enter a valid 6-digit PIN code.'
            );
            return;
        }

        if (
            !details.city.trim() ||
            !details.state.trim()
        ) {
            setError(
                'Please enter your city and state.'
            );
            return;
        }

        if (configError) {
            setError(`Checkout availability could not be verified: ${configError}`);
            return;
        }
        if (!checkoutConfig) {
            setError('Checking checkout availability. Please try again in a moment.');
            return;
        }

        if (!checkoutConfig?.enabled) {
            setSuccessMessage(
                'Your details are valid for this demo. Checkout is disabled, so no order was placed and no payment was collected.'
            );
            return;
        }
        if (!user) {
            setError('Sign in to continue with the owner-enabled test checkout.');
            openOverlay('auth');
            return;
        }
        if (!checkoutConfig.razorpayKeyId) {
            setError('Test payment configuration is incomplete. No order was placed.');
            return;
        }

        setIsSubmitting(true);
        try {
            const checkoutPayload = {
                items: checkoutItems.map((item) => ({
                    productId: item.product.id,
                    selectedColor: item.selectedColor,
                    selectedSize: item.selectedSize,
                    quantity: item.quantity,
                })),
                shippingAddress: {
                    fullName: details.fullName.trim(),
                    phone: details.phone.trim(),
                    addressLine1: details.address.trim(),
                    city: details.city.trim(),
                    state: details.state.trim(),
                    postalCode: details.pincode.trim(),
                    country: 'India',
                },
            };
            const fingerprint = JSON.stringify(checkoutPayload);
            const requestId = fingerprint === lastCheckoutFingerprint
                ? checkoutRequestId
                : crypto.randomUUID();
            setCheckoutRequestId(requestId);
            setLastCheckoutFingerprint(fingerprint);
            const order = await apiRequest<CheckoutOrder>('/orders', {
                method: 'POST',
                headers: { 'Idempotency-Key': requestId },
                body: JSON.stringify({
                    ...checkoutPayload,
                    checkoutRequestId: requestId,
                }),
            });
            setServerQuote(order);
            const orderId = order._id ?? order.id;
            if (!orderId) throw new Error('The server did not return an order reference.');
            const payment = await apiRequest<{
                orderId: string;
                amount: number;
                currency: string;
                keyId: string;
            }>(`/orders/${encodeURIComponent(orderId)}/payment`, { method: 'POST' });
            if (!window.Razorpay && !(await loadRazorpayCheckout())) {
                throw new Error('The Razorpay test checkout could not be loaded.');
            }
            if (!window.Razorpay) throw new Error('The Razorpay test checkout is unavailable.');

            const checkout = new window.Razorpay({
                key: payment.keyId || checkoutConfig.razorpayKeyId,
                amount: payment.amount,
                currency: payment.currency,
                name: '2427 ÉLAN',
                description: `Order ${order.orderNumber}`,
                order_id: payment.orderId,
                theme: { color: '#343a35' },
                modal: {
                    ondismiss: () => setError('Payment was cancelled. The reservation will expire automatically if payment is not completed.'),
                },
                handler: async (response) => {
                    try {
                        await apiRequest(`/orders/${encodeURIComponent(orderId)}/payment/verify`, {
                            method: 'POST',
                            body: JSON.stringify(response),
                        });
                        setSuccessMessage(`Test payment verified for order ${order.orderNumber}.`);
                        setPaymentComplete(true);
                    } catch (verificationError) {
                        setError(verificationError instanceof Error
                            ? `Payment verification failed: ${verificationError.message}`
                            : 'Payment verification failed. Contact the store owner before retrying.');
                    }
                },
            });
            checkout.on('payment.failed', (response) => {
                setError(response.error?.description || 'Test payment failed. No successful payment was recorded.');
            });
            checkout.open();
        } catch (checkoutError) {
            setError(checkoutError instanceof Error
                ? checkoutError.message
                : 'Checkout could not be completed.');
        } finally {
            setIsSubmitting(false);
        }
    };

    // Empty Cart or No Selected Products
    if (checkoutItems.length === 0) {
        return (
            <div className="min-h-screen bg-elan-ivory py-16">
                <Container>
                    <div className="mx-auto max-w-xl rounded-3xl border border-[#E8E1D7] bg-white px-6 py-16 text-center shadow-sm">
                        <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-[#F2F4EF]">
                            <ShoppingBag
                                size={36}
                                className="text-elan-sage"
                            />
                        </div>

                        <h1 className="mt-6 font-display text-3xl font-medium text-elan-ink">
                            No Products Selected
                        </h1>

                        <p className="mx-auto mt-3 max-w-sm text-sm leading-6 text-elan-muted">
                            Your checkout is empty. Add products
                            to your bag or select items to
                            continue.
                        </p>

                        <div className="mt-7 flex flex-wrap justify-center gap-3">
                            <button
                                type="button"
                                onClick={() => openOverlay('cart')}
                                className="rounded-xl bg-elan-ink px-6 py-3 text-sm font-semibold text-elan-ivory hover:bg-elan-ink-hover"
                            >
                                Open Shopping Bag
                            </button>

                            <Link
                                to="/"
                                className="rounded-xl border border-[#E8E1D7] px-6 py-3 text-sm font-semibold text-elan-sage hover:border-[#637666]"
                            >
                                Continue Shopping
                            </Link>
                        </div>
                    </div>
                </Container>
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-elan-ivory py-8 sm:py-12">
            <Container>
                {/* Back Button */}
                <button
                    type="button"
                    onClick={() => navigate(-1)}
                    className="mb-7 inline-flex items-center gap-2 text-xs font-semibold text-elan-sage hover:text-elan-ink"
                >
                    <ArrowLeft size={16} />
                    Back to Shopping
                </button>

                {/* Page Header */}
                <div className="mb-9">
                    <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-elan-sage">
                        2427 ÉLAN
                    </p>

                    <h1 className="mt-2 font-display text-3xl font-medium text-elan-ink sm:text-4xl">
                        {checkoutConfig?.enabled ? 'Secure Checkout' : 'Checkout Preview'}
                    </h1>

                    <p className="mt-3 text-sm text-elan-muted">
                        Complete your delivery details and
                        review your selected products.
                    </p>
                    <p className="mt-3 rounded-xl border border-[#E8E1D7] bg-white p-4 text-xs leading-5 text-[#6B5425]">
                        {checkoutConfig?.enabled
                            ? 'Test-mode checkout is owner-enabled. Prices, inventory and policy settings must be approved before commercial use. Payments are limited to Razorpay test mode.'
                            : configError
                                ? 'Checkout status could not be verified. No order or payment can be submitted.'
                                : 'Client demo only. Prices and inventory are sample data; shipping, taxes, delivery and returns are not confirmed. No order is placed and no payment is collected.'}
                    </p>
                </div>

                <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
                    {/* Left: Checkout Form */}
                    <form
                        onSubmit={handleSubmit}
                        className="space-y-6"
                    >
                        {/* Delivery Details */}
                        <section className="rounded-2xl border border-[#E8E1D7] bg-white p-5 sm:p-7">
                            <div className="mb-6 flex items-center gap-3">
                                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#F2F4EF] text-elan-sage">
                                    <MapPin size={21} />
                                </div>

                                <div>
                                    <h2 className="font-display text-xl font-medium text-elan-ink">
                                        Delivery Information
                                    </h2>

                                    <p className="mt-1 text-xs text-elan-muted">
                                        Enter your shipping address
                                    </p>
                                </div>
                            </div>

                            <div className="grid gap-4 sm:grid-cols-2">
                                {/* Full Name */}
                                <div>
                                    <label
                                        htmlFor="checkout-name"
                                        className="mb-2 block text-xs font-semibold text-elan-ink"
                                    >
                                        Full Name *
                                    </label>

                                    <input
                                        id="checkout-name"
                                        type="text"
                                        autoComplete="name"
                                        required
                                        value={details.fullName}
                                        onChange={(event) =>
                                            updateField(
                                                'fullName',
                                                event.target.value
                                            )
                                        }
                                        placeholder="Enter full name"
                                        className="h-12 w-full rounded-xl border border-[#E8E1D7] bg-elan-ivory px-4 text-sm outline-none focus:border-elan-sage"
                                    />
                                </div>

                                {/* Email */}
                                <div>
                                    <label
                                        htmlFor="checkout-email"
                                        className="mb-2 block text-xs font-semibold text-elan-ink"
                                    >
                                        Email Address *
                                    </label>

                                    <input
                                        id="checkout-email"
                                        type="email"
                                        autoComplete="email"
                                        required
                                        value={details.email}
                                        onChange={(event) =>
                                            updateField(
                                                'email',
                                                event.target.value
                                            )
                                        }
                                        placeholder="you@example.com"
                                        className="h-12 w-full rounded-xl border border-[#E8E1D7] bg-elan-ivory px-4 text-sm outline-none focus:border-elan-sage"
                                    />
                                </div>

                                {/* Phone */}
                                <div>
                                    <label
                                        htmlFor="checkout-phone"
                                        className="mb-2 block text-xs font-semibold text-elan-ink"
                                    >
                                        Mobile Number *
                                    </label>

                                    <input
                                        id="checkout-phone"
                                        type="tel"
                                        autoComplete="tel"
                                        inputMode="numeric"
                                        required
                                        maxLength={10}
                                        value={details.phone}
                                        onChange={(event) =>
                                            updateField(
                                                'phone',
                                                event.target.value
                                            )
                                        }
                                        placeholder="10-digit mobile number"
                                        className="h-12 w-full rounded-xl border border-[#E8E1D7] bg-elan-ivory px-4 text-sm outline-none focus:border-elan-sage"
                                    />
                                </div>

                                {/* PIN Code */}
                                <div>
                                    <label
                                        htmlFor="checkout-pincode"
                                        className="mb-2 block text-xs font-semibold text-elan-ink"
                                    >
                                        PIN Code *
                                    </label>

                                    <input
                                        id="checkout-pincode"
                                        type="text"
                                        autoComplete="postal-code"
                                        inputMode="numeric"
                                        required
                                        maxLength={6}
                                        value={details.pincode}
                                        onChange={(event) =>
                                            updateField(
                                                'pincode',
                                                event.target.value
                                            )
                                        }
                                        placeholder="6-digit PIN code"
                                        className="h-12 w-full rounded-xl border border-[#E8E1D7] bg-elan-ivory px-4 text-sm outline-none focus:border-elan-sage"
                                    />
                                </div>

                                {/* City */}
                                <div>
                                    <label
                                        htmlFor="checkout-city"
                                        className="mb-2 block text-xs font-semibold text-elan-ink"
                                    >
                                        City *
                                    </label>

                                    <input
                                        id="checkout-city"
                                        type="text"
                                        autoComplete="address-level2"
                                        required
                                        value={details.city}
                                        onChange={(event) =>
                                            updateField(
                                                'city',
                                                event.target.value
                                            )
                                        }
                                        placeholder="Enter city"
                                        className="h-12 w-full rounded-xl border border-[#E8E1D7] bg-elan-ivory px-4 text-sm outline-none focus:border-elan-sage"
                                    />
                                </div>

                                {/* State */}
                                <div>
                                    <label
                                        htmlFor="checkout-state"
                                        className="mb-2 block text-xs font-semibold text-elan-ink"
                                    >
                                        State *
                                    </label>

                                    <input
                                        id="checkout-state"
                                        type="text"
                                        autoComplete="address-level1"
                                        required
                                        value={details.state}
                                        onChange={(event) =>
                                            updateField(
                                                'state',
                                                event.target.value
                                            )
                                        }
                                        placeholder="Enter state"
                                        className="h-12 w-full rounded-xl border border-[#E8E1D7] bg-elan-ivory px-4 text-sm outline-none focus:border-elan-sage"
                                    />
                                </div>

                                {/* Address */}
                                <div className="sm:col-span-2">
                                    <label
                                        htmlFor="checkout-address"
                                        className="mb-2 block text-xs font-semibold text-elan-ink"
                                    >
                                        Complete Address *
                                    </label>

                                    <textarea
                                        id="checkout-address"
                                        required
                                        rows={3}
                                        autoComplete="street-address"
                                        value={details.address}
                                        onChange={(event) =>
                                            updateField(
                                                'address',
                                                event.target.value
                                            )
                                        }
                                        placeholder="House number, street, area, landmark"
                                        className="w-full rounded-xl border border-[#E8E1D7] bg-elan-ivory px-4 py-3 text-sm outline-none focus:border-elan-sage"
                                    />
                                </div>
                            </div>
                        </section>

                        {/* Payment Method */}
                        <section className="rounded-2xl border border-[#E8E1D7] bg-white p-5 sm:p-7">
                            <div className="mb-5 flex items-center gap-3">
                                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#F2F4EF] text-elan-sage">
                                    <CreditCard size={21} />
                                </div>

                                <div>
                                    <h2 className="font-display text-xl font-medium text-elan-ink">
                                        Payment Method
                                    </h2>

                                    <p className="mt-1 text-xs text-elan-muted">
                                        {checkoutConfig?.enabled ? 'Razorpay test mode only' : 'Unavailable in this demo'}
                                    </p>
                                </div>
                            </div>

                            <div className="rounded-xl border border-[#E8E1D7] bg-elan-ivory p-4">
                                <p className="text-sm font-semibold text-elan-ink">
                                    {checkoutConfig?.enabled ? 'Razorpay TEST MODE' : 'Checkout is disabled'}
                                </p>
                                <p className="mt-1 text-xs leading-5 text-elan-muted">
                                    {checkoutConfig?.enabled
                                        ? 'Only the backend-calculated INR amount is sent to the test gateway. Live payments and Cash on Delivery are not available.'
                                        : configError || checkoutConfig?.message || 'Commercial checkout and all payments remain disabled for this preview.'}
                                </p>
                            </div>

                            <div className="mt-4 flex items-start gap-2 rounded-xl bg-elan-ivory p-3">
                                <ShieldCheck
                                    size={16}
                                    className="mt-0.5 shrink-0 text-elan-sage"
                                />

                                <p className="text-xs leading-5 text-elan-muted">
                                    Checkout is disabled unless the server explicitly enables the fully configured test-mode flow. Live payments are not supported.
                                </p>
                            </div>
                        </section>

                        {/* Place Order Demo */}
                        <section className="rounded-2xl border border-[#E8E1D7] bg-white p-5 sm:p-7">
                            <div className="mb-4 flex items-center gap-2">
                                <PackageCheck
                                    size={19}
                                    className="text-elan-sage"
                                />

                                <h2 className="font-display text-lg font-medium text-elan-ink">
                                    Review Your Checkout
                                </h2>
                            </div>

                            <button
                                type="submit"
                                disabled={isSubmitting || paymentComplete || !checkoutConfig || Boolean(configError)}
                                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-elan-ink px-5 py-3.5 text-sm font-semibold text-elan-ivory transition-colors hover:bg-elan-ink-hover disabled:cursor-not-allowed disabled:opacity-60"
                            >
                                {isSubmitting ? 'Preparing secure checkout…' : checkoutConfig?.enabled ? 'Continue to Test Payment' : 'Review Demo Details'}
                                <ArrowRight size={18} />
                            </button>

                            {error && (
                                <div
                                    role="alert"
                                    className="mt-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-xs leading-6 text-red-700"
                                >
                                    <AlertCircle
                                        size={18}
                                        className="mt-0.5 shrink-0"
                                    />

                                    <span>{error}</span>
                                </div>
                            )}

                            {successMessage && (
                                <div
                                    role="status"
                                    className="mt-4 flex items-start gap-2 rounded-xl border border-[#CBD8CA] bg-[#F2F4EF] p-4 text-xs leading-6 text-elan-sage"
                                >
                                    <CheckCircle2
                                        size={18}
                                        className="mt-0.5 shrink-0"
                                    />

                                    <span>{successMessage}</span>
                                </div>
                            )}

                            <p className="mt-4 text-center text-xs text-elan-muted">
                                {checkoutConfig?.enabled ? 'Razorpay test mode only — no live payment.' : 'Demo checkout only — no real order or payment.'}
                            </p>
                        </section>
                    </form>

                    {/* Right: Order Summary */}
                    <aside className="rounded-2xl border border-[#E8E1D7] bg-white p-5 sm:p-6 lg:sticky lg:top-24">
                        <div className="flex items-center justify-between">
                            <h2 className="font-display text-xl font-medium text-elan-ink">
                                Order Summary
                            </h2>

                            <span className="rounded-full bg-[#F2F4EF] px-3 py-1 text-xs font-semibold text-elan-sage">
                                {itemCount} items
                            </span>
                        </div>

                        {/* Products */}
                        <div className="mt-5 max-h-[350px] space-y-4 overflow-y-auto">
                            {checkoutItems.map((item) => {
                                const key = getItemKey(
                                    item.product.id,
                                    item.selectedColor,
                                    item.selectedSize
                                );
                                const serverItem = activeServerQuote?.items.find((entry) =>
                                    entry.name === item.product.name &&
                                    entry.selectedColor === item.selectedColor &&
                                    entry.selectedSize === item.selectedSize
                                );

                                return (
                                    <div
                                        key={key}
                                        className="flex gap-3 border-b border-[#EEE7DE] pb-4"
                                    >
                                        <Link
                                            to={`/product/${item.product.slug}`}
                                            className="flex h-24 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-elan-ivory p-2"
                                        >
                                            <ProductImage
                                                src={item.product.image}
                                                alt={item.product.name}
                                                className="h-full w-full object-contain"
                                            />
                                        </Link>

                                        <div className="min-w-0 flex-1">
                                            <Link
                                                to={`/product/${item.product.slug}`}
                                                className="line-clamp-2 text-sm font-semibold text-elan-ink hover:text-elan-sage"
                                            >
                                                {serverItem?.name ?? item.product.name}
                                            </Link>

                                            <p className="mt-1 text-xs text-elan-muted">
                                                Size: {item.selectedSize}
                                            </p>

                                            <p className="mt-1 text-xs text-elan-muted">
                                                Color: {item.selectedColor}
                                            </p>

                                            <p className="mt-1 text-xs text-elan-muted">
                                                Quantity: {item.quantity}
                                            </p>

                                            <p className="mt-2 text-sm font-bold text-elan-ink">
                                                {formatINR((serverItem?.price ?? item.product.price) * item.quantity)}
                                            </p>
                                            {!serverItem && item.product.isDemoPrice && (
                                                <p className="mt-1 text-[11px] text-elan-muted">Sample price — not approved for sale</p>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        {/* Price Breakdown */}
                        <div className="mt-5 space-y-3 text-sm">
                            <div className="flex justify-between text-elan-muted">
                                <span>Subtotal</span>
                                <span>{formatINR(activeServerQuote?.subtotal ?? subtotal)}</span>
                            </div>

                            <div className="flex justify-between text-elan-muted">
                                <span>Shipping</span>
                                <span>{activeServerQuote ? formatINR(activeServerQuote.shipping) : 'Not calculated'}</span>
                            </div>

                            <div className="flex justify-between text-elan-muted">
                                <span>Tax</span>
                                <span>{activeServerQuote ? formatINR(activeServerQuote.tax) : 'Not calculated'}</span>
                            </div>

                            {!activeServerQuote && <p className="rounded-lg bg-[#F2F4EF] p-3 text-xs leading-5 text-elan-sage">
                                {checkoutConfig?.enabled
                                    ? 'The server will calculate payable prices, shipping and tax before sending the amount to Razorpay.'
                                    : 'Shipping rates and payment processing are unavailable until store policies are approved.'}
                            </p>}

                            <div className="flex justify-between border-t border-[#EEE7DE] pt-4 text-base font-bold text-elan-ink">
                                <span>{activeServerQuote ? 'Server-calculated total' : 'Merchandise subtotal'}</span>

                                <span>{formatINR(activeServerQuote?.total ?? subtotal)}</span>
                            </div>
                        </div>

                        <button
                            type="button"
                            onClick={() => openOverlay('cart')}
                            className="mt-6 w-full rounded-xl border border-[#E8E1D7] px-4 py-3 text-xs font-semibold text-elan-sage transition-colors hover:border-[#637666]"
                        >
                            Edit Shopping Bag
                        </button>

                        <div className="mt-5 flex items-center justify-center gap-2 text-xs text-elan-muted">
                            <ShieldCheck
                                size={16}
                                className="text-elan-sage"
                            />

                            Checkout preview only
                        </div>
                    </aside>
                </div>
            </Container>
        </div>
    );
}
