import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { LogOut, MapPin, PackageCheck, Plus, ShieldCheck, Trash2, UserRound } from 'lucide-react';
import { Container } from '../components/ui/Container';
import { useAuth, type AccountAddress } from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import { apiRequest } from '../lib/api';
import { formatINR } from '../data/catalog';

interface AccountOrder {
  _id: string;
  orderNumber: string;
  total: number;
  paymentStatus: string;
  orderStatus: string;
  createdAt: string;
  trackingNumber?: string;
  customerRequests?: Array<{
    _id?: string;
    type: 'cancellation' | 'return' | 'exchange' | 'refund';
    status: 'requested' | 'approved' | 'rejected' | 'completed';
    reason: string;
    adminNote?: string;
  }>;
  items: Array<{ name: string; quantity: number; selectedSize?: string }>;
}

type CustomerRequestType = 'cancellation' | 'return' | 'exchange' | 'refund';

const emptyAddress: AccountAddress = {
  street: '',
  city: '',
  state: '',
  postalCode: '',
  isDefault: false,
};

function isValidAddress(address: AccountAddress): boolean {
  return address.street.trim().length >= 5 &&
    address.street.trim().length <= 200 &&
    address.city.trim().length > 0 &&
    address.city.trim().length <= 100 &&
    address.state.trim().length > 0 &&
    address.state.trim().length <= 100 &&
    /^\d{6}$/.test(address.postalCode.trim());
}

export function AccountPage() {
  const { user, isLoading, authError, updateProfile, signOut } = useAuth();
  const { openOverlay } = useStore();
  const [name, setName] = useState(user?.name ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [addresses, setAddresses] = useState<AccountAddress[]>(user?.addresses ?? []);
  const [newAddress, setNewAddress] = useState<AccountAddress>(emptyAddress);
  const [orders, setOrders] = useState<AccountOrder[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [isError, setIsError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [requestTypes, setRequestTypes] = useState<Record<string, CustomerRequestType>>({});
  const [requestReasons, setRequestReasons] = useState<Record<string, string>>({});
  const [requestSubmitting, setRequestSubmitting] = useState('');

  useEffect(() => {
    setName(user?.name ?? '');
    setPhone(user?.phone ?? '');
    setAddresses(user?.addresses ?? []);
  }, [user?.id, user?.name, user?.phone, user?.addresses]);

  useEffect(() => {
    if (!user) {
      setOrders([]);
      return;
    }

    let active = true;
    setOrdersLoading(true);
    apiRequest<AccountOrder[]>('/orders?page=1&limit=20')
      .then((result) => {
        if (active) setOrders(result);
      })
      .catch((error: unknown) => {
        if (active) {
          setIsError(true);
          setMessage(error instanceof Error ? `Order history could not be loaded: ${error.message}` : 'Order history could not be loaded.');
        }
      })
      .finally(() => {
        if (active) setOrdersLoading(false);
      });

    return () => {
      active = false;
    };
  }, [user?.id]);

  const saveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setMessage('');
    setIsError(false);
    try {
      await updateProfile({ name, phone: phone.trim() });
      setMessage('Profile updated.');
    } catch (error) {
      setIsError(true);
      setMessage(error instanceof Error ? error.message : 'Profile update failed.');
    } finally {
      setSaving(false);
    }
  };

  const saveAddresses = async (nextAddresses: AccountAddress[]) => {
    setSaving(true);
    setMessage('');
    setIsError(false);
    try {
      await updateProfile({ addresses: nextAddresses });
      setAddresses(nextAddresses);
      setMessage('Saved addresses updated.');
    } catch (error) {
      setIsError(true);
      setMessage(error instanceof Error ? error.message : 'Address update failed.');
    } finally {
      setSaving(false);
    }
  };

  const addAddress = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isValidAddress(newAddress)) {
      setIsError(true);
      setMessage('Enter a complete address and a valid six-digit Indian PIN code.');
      return;
    }
    if (addresses.length >= 10) {
      setIsError(true);
      setMessage('You can save up to 10 addresses.');
      return;
    }
    const nextAddresses = [
      ...addresses.map((address) => ({ ...address, isDefault: newAddress.isDefault ? false : address.isDefault })),
      { ...newAddress, isDefault: newAddress.isDefault || addresses.length === 0 },
    ];
    await saveAddresses(nextAddresses);
    setNewAddress(emptyAddress);
  };

  const handleSignOut = async () => {
    setMessage('');
    setIsError(false);
    try {
      await signOut();
      setMessage('You have been signed out.');
    } catch (error) {
      setIsError(true);
      setMessage(error instanceof Error ? error.message : 'Sign out failed.');
    }
  };

  const submitOrderRequest = async (order: AccountOrder) => {
    const type = requestTypes[order._id] ?? 'cancellation';
    const reason = requestReasons[order._id]?.trim() ?? '';
    setRequestSubmitting(order._id);
    setMessage('');
    setIsError(false);
    try {
      const response = await apiRequest<{ orderNumber: string; requests: NonNullable<AccountOrder['customerRequests']> }>(
        `/orders/${encodeURIComponent(order._id)}/requests`,
        { method: 'POST', body: JSON.stringify({ type, reason }) },
      );
      setOrders((previous) => previous.map((entry) => entry._id === order._id
        ? { ...entry, customerRequests: response.requests }
        : entry));
      setRequestReasons((previous) => ({ ...previous, [order._id]: '' }));
      setMessage(`${type} request submitted for ${response.orderNumber}. It is pending owner review; no refund or shipment change is automatic.`);
    } catch (requestError) {
      setIsError(true);
      setMessage(requestError instanceof Error ? requestError.message : 'Order request could not be submitted.');
    } finally {
      setRequestSubmitting('');
    }
  };

  return (
    <div className="min-h-[60vh] bg-elan-ivory py-12">
      <Container>
        <div className="mx-auto max-w-4xl space-y-6">
          <section className="rounded-3xl border border-[#E8E1D7] bg-white p-6 sm:p-9">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#F2F4EF] text-elan-sage">
                <UserRound size={21} />
              </span>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-elan-sage">2427 COMFORTS</p>
                <h1 className="font-display text-2xl text-elan-ink">Your account</h1>
              </div>
            </div>

            {isLoading ? (
              <p role="status" className="mt-8 text-sm text-elan-muted">Checking your account…</p>
            ) : !user ? (
              <div className="mt-8">
                {authError && <p role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{authError}</p>}
                <p className="text-sm leading-6 text-elan-muted">Sign in or create an account to manage your profile, addresses, and saved shopping data.</p>
                <button type="button" onClick={() => openOverlay('auth')} className="mt-5 min-h-11 rounded-xl bg-elan-ink px-5 text-sm font-semibold text-elan-ivory">
                  Sign in or create account
                </button>
              </div>
            ) : (
              <>
                <p className="mt-6 text-sm text-elan-muted">{user.email} · {user.role}</p>
                <form onSubmit={saveProfile} className="mt-6 grid gap-4 sm:grid-cols-2">
                  <label htmlFor="account-name" className="text-xs font-semibold text-elan-ink">
                    Name
                    <input id="account-name" required minLength={2} maxLength={100} value={name} onChange={(event) => setName(event.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-[#E8E1D7] px-4 text-sm" />
                  </label>
                  <label htmlFor="account-phone" className="text-xs font-semibold text-elan-ink">
                    Phone (optional)
                    <input id="account-phone" type="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="Add a phone number" className="mt-2 min-h-12 w-full rounded-xl border border-[#E8E1D7] px-4 text-sm" />
                  </label>
                  <button type="submit" disabled={saving} className="min-h-11 w-fit rounded-xl bg-elan-ink px-5 text-sm font-semibold text-elan-ivory disabled:opacity-60">
                    {saving ? 'Saving…' : 'Save profile'}
                  </button>
                </form>

                <div className="mt-7 flex flex-wrap gap-3 border-t border-[#EEE7DE] pt-5">
                  {user.role === 'admin' && (
                    <Link to="/admin" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#D8D0C5] px-4 text-sm font-semibold text-elan-ink">
                      <ShieldCheck size={17} /> Admin dashboard
                    </Link>
                  )}
                  <button type="button" onClick={() => void handleSignOut()} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#D8D0C5] px-4 text-sm font-semibold text-elan-ink">
                    <LogOut size={17} /> Sign out
                  </button>
                </div>
              </>
            )}
          </section>

          {user && (
            <>
              <section aria-labelledby="account-addresses-heading" className="rounded-3xl border border-[#E8E1D7] bg-white p-6 sm:p-9">
                <div className="flex items-center gap-3">
                  <MapPin size={20} className="text-elan-sage" />
                  <h2 id="account-addresses-heading" className="font-display text-xl text-elan-ink">Saved addresses</h2>
                </div>
                {addresses.length === 0 ? (
                  <p className="mt-4 text-sm text-elan-muted">No addresses saved yet.</p>
                ) : (
                  <ul className="mt-4 divide-y divide-[#EEE7DE]">
                    {addresses.map((address, index) => (
                      <li key={`${address.postalCode}-${index}`} className="flex flex-wrap items-start justify-between gap-3 py-4">
                        <div className="text-sm text-elan-ink">
                          <p>{address.street}</p>
                          <p className="mt-1 text-elan-muted">{address.city}, {address.state} {address.postalCode}</p>
                          {address.isDefault && <span className="mt-2 inline-block rounded-full bg-[#F2F4EF] px-2.5 py-1 text-[10px] font-semibold text-elan-sage">Default address</span>}
                        </div>
                        <div className="flex gap-2">
                          {!address.isDefault && (
                            <button type="button" disabled={saving} onClick={() => void saveAddresses(addresses.map((item, itemIndex) => ({ ...item, isDefault: itemIndex === index })))} className="min-h-10 rounded-lg border border-[#D8D0C5] px-3 text-xs font-semibold text-elan-ink disabled:opacity-60">
                              Make default
                            </button>
                          )}
                          <button type="button" disabled={saving} aria-label={`Remove saved address ${index + 1}`} onClick={() => {
                            const remaining = addresses.filter((_, itemIndex) => itemIndex !== index);
                            if (address.isDefault && remaining.length > 0) remaining[0] = { ...remaining[0], isDefault: true };
                            void saveAddresses(remaining);
                          }} className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-[#D8D0C5] px-3 text-xs font-semibold text-elan-ink disabled:opacity-60">
                            <Trash2 size={14} /> Remove
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {addresses.length < 10 && (
                  <form onSubmit={addAddress} className="mt-5 grid gap-3 border-t border-[#EEE7DE] pt-5 sm:grid-cols-2">
                    <label className="text-xs font-semibold text-elan-ink sm:col-span-2">Street address
                      <input required maxLength={200} value={newAddress.street} onChange={(event) => setNewAddress((previous) => ({ ...previous, street: event.target.value }))} autoComplete="street-address" className="mt-2 min-h-11 w-full rounded-xl border border-[#E8E1D7] px-4 text-sm" />
                    </label>
                    <label className="text-xs font-semibold text-elan-ink">City
                      <input required maxLength={100} value={newAddress.city} onChange={(event) => setNewAddress((previous) => ({ ...previous, city: event.target.value }))} autoComplete="address-level2" className="mt-2 min-h-11 w-full rounded-xl border border-[#E8E1D7] px-4 text-sm" />
                    </label>
                    <label className="text-xs font-semibold text-elan-ink">State
                      <input required maxLength={100} value={newAddress.state} onChange={(event) => setNewAddress((previous) => ({ ...previous, state: event.target.value }))} autoComplete="address-level1" className="mt-2 min-h-11 w-full rounded-xl border border-[#E8E1D7] px-4 text-sm" />
                    </label>
                    <label className="text-xs font-semibold text-elan-ink">PIN code
                      <input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={newAddress.postalCode} onChange={(event) => setNewAddress((previous) => ({ ...previous, postalCode: event.target.value.replace(/\D/g, '').slice(0, 6) }))} autoComplete="postal-code" className="mt-2 min-h-11 w-full rounded-xl border border-[#E8E1D7] px-4 text-sm" />
                    </label>
                    <label className="flex min-h-11 items-center gap-2 self-end text-xs text-elan-ink">
                      <input type="checkbox" checked={newAddress.isDefault} onChange={(event) => setNewAddress((previous) => ({ ...previous, isDefault: event.target.checked }))} />
                      Make this my default address
                    </label>
                    <button type="submit" disabled={saving} className="inline-flex min-h-11 w-fit items-center gap-2 rounded-xl bg-elan-ink px-4 text-sm font-semibold text-elan-ivory disabled:opacity-60">
                      <Plus size={16} /> Save address
                    </button>
                  </form>
                )}
              </section>

              <section aria-labelledby="account-orders-heading" className="rounded-3xl border border-[#E8E1D7] bg-white p-6 sm:p-9">
                <div className="flex items-center gap-3">
                  <PackageCheck size={20} className="text-elan-sage" />
                  <h2 id="account-orders-heading" className="font-display text-xl text-elan-ink">Order history</h2>
                </div>
                {ordersLoading ? (
                  <p role="status" className="mt-4 text-sm text-elan-muted">Loading order history…</p>
                ) : orders.length === 0 ? (
                  <p className="mt-4 text-sm leading-6 text-elan-muted">No orders are associated with this account. Checkout remains a preview and does not create orders.</p>
                ) : (
                  <ul className="mt-4 divide-y divide-[#EEE7DE]">
                    {orders.map((order) => (
                      <li key={order._id} className="py-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <p className="text-sm font-semibold text-elan-ink">{order.orderNumber}</p>
                            <p className="mt-1 text-xs text-elan-muted">{new Date(order.createdAt).toLocaleDateString()} · {order.items.reduce((sum, item) => sum + item.quantity, 0)} item(s)</p>
                          </div>
                          <p className="text-sm font-semibold text-elan-ink">{formatINR(order.total)}</p>
                        </div>
                        <p className="mt-2 text-xs capitalize text-elan-muted">Order: {order.orderStatus.replaceAll('_', ' ')} · Payment: {order.paymentStatus}</p>
                        <ul className="mt-2 space-y-1 text-xs text-elan-muted">
                          {order.items.map((item, index) => <li key={`${order._id}-${index}`}>{item.name} × {item.quantity}{item.selectedSize ? ` · Size ${item.selectedSize}` : ''}</li>)}
                        </ul>
                        {order.trackingNumber && <p className="mt-2 text-xs text-elan-muted">Tracking reference: {order.trackingNumber}</p>}
                        {order.customerRequests?.length ? (
                          <ul className="mt-3 space-y-2 border-t border-[#EEE7DE] pt-3">
                            {order.customerRequests.map((request, index) => (
                              <li key={request._id ?? `${order._id}-request-${index}`} className="rounded-lg bg-elan-ivory p-3 text-xs">
                                <p className="font-semibold capitalize text-elan-ink">{request.type} · {request.status}</p>
                                <p className="mt-1 text-elan-muted">{request.reason}</p>
                                {request.adminNote && <p className="mt-1 text-elan-muted">Store response: {request.adminNote}</p>}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                        {((order.orderStatus === 'placed' || order.orderStatus === 'confirmed') ||
                          order.orderStatus === 'delivered' ||
                          order.paymentStatus === 'completed' || order.orderStatus === 'cancelled') && (
                          <div className="mt-4 grid gap-2 border-t border-[#EEE7DE] pt-4 sm:grid-cols-[minmax(0,180px)_1fr_auto]">
                            <label className="text-xs font-semibold text-elan-ink">
                              Request type
                              <select
                                aria-label={`Request type for ${order.orderNumber}`}
                                value={requestTypes[order._id] ?? (
                                  order.orderStatus === 'delivered'
                                    ? 'return'
                                    : order.paymentStatus === 'completed' || order.paymentStatus === 'refund_required' || order.orderStatus === 'cancelled'
                                      ? 'refund'
                                      : 'cancellation'
                                )}
                                onChange={(event) => setRequestTypes((previous) => ({ ...previous, [order._id]: event.target.value as CustomerRequestType }))}
                                className="mt-1 min-h-10 w-full rounded-lg border border-[#D8D0C5] bg-white px-2 text-xs"
                              >
                                {(order.orderStatus === 'placed' || order.orderStatus === 'confirmed') && order.paymentStatus !== 'completed' && <option value="cancellation">Cancellation</option>}
                                {order.orderStatus === 'delivered' && <><option value="return">Return</option><option value="exchange">Exchange</option></>}
                                {                                (order.paymentStatus === 'completed' || order.paymentStatus === 'refund_required' || order.orderStatus === 'cancelled') && <option value="refund">Refund review</option>}
                              </select>
                            </label>
                            <label className="text-xs font-semibold text-elan-ink">
                              Reason
                              <input
                                value={requestReasons[order._id] ?? ''}
                                onChange={(event) => setRequestReasons((previous) => ({ ...previous, [order._id]: event.target.value }))}
                                maxLength={1000}
                                minLength={5}
                                placeholder="Describe your request"
                                className="mt-1 min-h-10 w-full rounded-lg border border-[#D8D0C5] bg-white px-3 text-xs"
                              />
                            </label>
                            <button
                              type="button"
                              disabled={requestSubmitting === order._id || (requestReasons[order._id]?.trim().length ?? 0) < 5}
                              onClick={() => void submitOrderRequest(order)}
                              className="mt-4 min-h-10 rounded-lg border border-[#D8D0C5] px-3 text-xs font-semibold text-elan-ink disabled:opacity-50 sm:mt-0 sm:self-end"
                            >
                              {requestSubmitting === order._id ? 'Sending…' : 'Submit request'}
                            </button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}

          {message && <p role={isError ? 'alert' : 'status'} className={`rounded-xl border bg-white p-4 text-sm ${isError ? 'border-red-200 text-red-700' : 'border-[#E8E1D7] text-elan-sage'}`}>{message}</p>}
        </div>
      </Container>
    </div>
  );
}
