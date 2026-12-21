
import {
  useEffect,
  useState,
  type FormEvent,
} from 'react';

import { useLocation } from 'react-router-dom';

import {
  Mail,
  MessageSquare,
  ChevronDown,
  CheckCircle2,
  ShieldCheck,
  Ruler,
  Truck,
  RotateCcw,
  CreditCard,
  FileText,
  LockKeyhole,
  ArrowRight,
  Info,
} from 'lucide-react';

import { Container } from '../components/ui/Container';
import { apiRequest } from '../lib/api';

type Tab =
  | 'contact'
  | 'size-guide'
  | 'faq'
  | 'policies';

type PolicyId =
  | 'shipping-policy'
  | 'returns'
  | 'exchanges'
  | 'refunds'
  | 'cancellations'
  | 'privacy'
  | 'terms'
  | 'support';

type ContactDetails = {
  name: string;
  email: string;
  topic: string;
  message: string;
};

const initialContact: ContactDetails = {
  name: '',
  email: '',
  topic: 'Sizing & Fit',
  message: '',
};

const FAQS = [
  {
    question: 'How do I choose the correct size?',
    answer:
      'Use the size guide on this page as a general reference. Exact measurements may vary by product. Confirm the product-specific size chart before ordering.',
  },
  {
    question: 'How should I care for my garments?',
    answer:
      'Always follow the care label attached to your garment. Gentle washing and avoiding excessive heat may help preserve fabric quality.',
  },
  {
    question: 'How can I check delivery availability?',
    answer:
      'Delivery availability, charges and estimated timelines are not yet confirmed.',
  },
  {
    question: 'Can I return or exchange innerwear?',
    answer:
      'Returns and exchanges depend on the store’s confirmed policy and hygiene requirements. No specific return terms have been established.',
  },
  {
    question: 'Can I pay online?',
    answer:
      'Online payments are currently unavailable.',
  },
];

const MEN_SIZES = [
  ['S', '28–30', '71–76'],
  ['M', '31–33', '79–84'],
  ['L', '34–36', '86–91'],
  ['XL', '37–39', '94–99'],
  ['XXL', '40–43', '102–109'],
];

const WOMEN_SIZES = [
  ['XS', '28–30', '71–76'],
  ['S', '30–32', '76–81'],
  ['M', '32–34', '81–86'],
  ['L', '34–36', '86–91'],
  ['XL', '36–38', '91–97'],
];

const POLICY_IDS: PolicyId[] = [
  'shipping-policy',
  'returns',
  'exchanges',
  'refunds',
  'cancellations',
  'privacy',
  'terms',
  'support',
];

function isPolicyId(value: string): value is PolicyId {
  return POLICY_IDS.includes(value as PolicyId);
}

export function ContactPage() {
  const location = useLocation();

  const [activeTab, setActiveTab] =
    useState<Tab>('contact');

  const [openFaq, setOpenFaq] =
    useState<number | null>(0);

  const [details, setDetails] =
    useState<ContactDetails>(initialContact);

  const [formMessage, setFormMessage] =
    useState('');
  const [formStatus, setFormStatus] =
    useState<'success' | 'error' | ''>('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [activePolicy, setActivePolicy] =
    useState<PolicyId>('shipping-policy');

  useEffect(() => {
    if (location.pathname === '/contact') {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }

    const hash = location.hash.replace(/^#/, '');

    if (isPolicyId(hash)) {
      setActiveTab('policies');
      setActivePolicy(hash);
    } else if (hash === 'size-guide') {
      setActiveTab('size-guide');
    } else if (hash === 'faq') {
      setActiveTab('faq');
    } else if (hash === 'contact') {
      setActiveTab('contact');
    }
  }, [location.hash, location.pathname]);

  const updateField = (
    field: keyof ContactDetails,
    value: string
  ) => {
    setDetails((previous) => ({
      ...previous,
      [field]: value,
    }));

    setFormMessage('');
    setFormStatus('');
  };

  const handleSubmit = async (
    event: FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();

    if (
      details.name.trim().length < 2 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
        details.email.trim()
      ) ||
      details.message.trim().length < 10
    ) {
      setFormMessage(
        'Please enter your name, a valid email, and a message of at least 10 characters.'
      );
      setFormStatus('error');
      return;
    }

    setIsSubmitting(true);
    try {
      await apiRequest('/contact', {
        method: 'POST',
        body: JSON.stringify(details),
      });
      setFormMessage('Your inquiry was saved for review. It has not been emailed, and no response timeline is provided.');
      setFormStatus('success');
      setDetails(initialContact);
    } catch (error) {
      setFormMessage(error instanceof Error
        ? `Your inquiry was not saved: ${error.message}`
        : 'Your inquiry was not saved. Please try again later.');
      setFormStatus('error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const tabs: { id: Tab; label: string }[] = [
    { id: 'contact', label: 'Contact Us' },
    { id: 'size-guide', label: 'Size Guide' },
    { id: 'faq', label: 'FAQs' },
    { id: 'policies', label: 'Policies' },
  ];

  const inputClass =
    'min-h-12 w-full rounded-xl border border-[#E8E1D7] bg-elan-ivory px-4 text-sm text-elan-ink outline-none focus:border-elan-sage';

  return (
    <div className="min-h-screen bg-elan-ivory py-10 sm:py-16">
      <Container>
        {/* Header */}
        <div className="mx-auto mb-10 max-w-2xl text-center">
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-elan-sage">
            2427 ÉLAN
          </p>

          <h1 className="mt-3 font-display text-3xl font-medium text-elan-ink sm:text-5xl">
            How Can We Help?
          </h1>

          <p className="mt-4 text-sm leading-7 text-elan-muted">
            Explore sizing guidance, frequently asked
            questions, customer support information,
            and store policies.
          </p>
        </div>

        {/* Tabs */}
        <div className="mb-9 overflow-x-auto">
          <div className="mx-auto flex w-max min-w-full justify-center gap-2 rounded-2xl border border-[#E8E1D7] bg-white p-2 sm:min-w-0">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                aria-pressed={activeTab === tab.id}
                className={`min-h-11 whitespace-nowrap rounded-xl px-4 text-xs font-semibold transition-colors sm:px-6 ${activeTab === tab.id
                    ? 'bg-elan-ink text-elan-ivory'
                    : 'text-elan-muted hover:bg-elan-ivory hover:text-elan-ink'
                  }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Contact */}
        {activeTab === 'contact' && (
          <div className="grid gap-7 lg:grid-cols-12">
            {/* Contact Info */}
            <div className="flex flex-col justify-between rounded-3xl bg-elan-ink p-7 text-elan-ivory sm:p-9 lg:col-span-5">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-elan-gold">
                  Customer Care
                </p>

                <h2 className="mt-3 font-display text-3xl font-medium">
                  We're Here to Help
                </h2>

                <p className="mt-4 text-sm leading-7 text-elan-inverse-muted">
                  Need help choosing a product,
                  understanding sizes or learning
                  about our collections?
                </p>

                <div className="mt-8 space-y-6">
                  <div className="flex items-start gap-3">
                    <Mail
                      size={21}
                      className="shrink-0 text-elan-gold"
                    />

                    <div>
                      <p className="text-sm font-semibold">
                        Email Support
                      </p>

                      <p className="mt-1 text-xs leading-6 text-elan-inverse-muted">
                        Official support email will
                        be added after verification.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3">
                    <MessageSquare
                      size={21}
                      className="shrink-0 text-elan-gold"
                    />

                    <div>
                      <p className="text-sm font-semibold">
                        Product Inquiries
                      </p>

                      <p className="mt-1 text-xs leading-6 text-elan-inverse-muted">
                        Contact details and customer
                        support hours will be published
                        once confirmed.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-10 flex items-start gap-2 border-t border-white/15 pt-5">
                <ShieldCheck
                  size={17}
                  className="shrink-0 text-elan-gold"
                />

                <p className="text-xs leading-6 text-elan-inverse-muted">
                  Please do not include sensitive personal information in your message.
                </p>
              </div>
            </div>

            {/* Contact Form */}
            <div className="rounded-3xl border border-[#E8E1D7] bg-white p-6 sm:p-9 lg:col-span-7">
              <h2 className="font-display text-2xl font-medium text-elan-ink">
                Send an Inquiry
              </h2>

              <p className="mt-2 text-xs leading-6 text-elan-muted">
                Inquiries are stored for review. They are not emailed
                or routed to a support team.
              </p>

              <form
                onSubmit={handleSubmit}
                className="mt-7 space-y-5"
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="contact-name"
                      className="mb-2 block text-xs font-semibold text-elan-ink"
                    >
                      Your Name *
                    </label>

                    <input
                      id="contact-name"
                      type="text"
                      autoComplete="name"
                      required
                      value={details.name}
                      onChange={(event) =>
                        updateField(
                          'name',
                          event.target.value
                        )
                      }
                      placeholder="Full name"
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="contact-email"
                      className="mb-2 block text-xs font-semibold text-elan-ink"
                    >
                      Email Address *
                    </label>

                    <input
                      id="contact-email"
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
                      className={inputClass}
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="contact-topic"
                    className="mb-2 block text-xs font-semibold text-elan-ink"
                  >
                    Topic
                  </label>

                  <select
                    id="contact-topic"
                    value={details.topic}
                    onChange={(event) =>
                      updateField(
                        'topic',
                        event.target.value
                      )
                    }
                    className={inputClass}
                  >
                    <option>Sizing & Fit</option>
                    <option>Product Information</option>
                    <option>Shipping Information</option>
                    <option>Returns & Exchanges</option>
                    <option>General Inquiry</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="contact-message"
                    className="mb-2 block text-xs font-semibold text-elan-ink"
                  >
                    Your Message *
                  </label>

                  <textarea
                    id="contact-message"
                    rows={5}
                    required
                    minLength={10}
                    value={details.message}
                    onChange={(event) =>
                      updateField(
                        'message',
                        event.target.value
                      )
                    }
                    placeholder="Tell us how we can help..."
                    className="w-full rounded-xl border border-[#E8E1D7] bg-elan-ivory px-4 py-3 text-sm outline-none focus:border-elan-sage"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-elan-ink px-5 text-sm font-semibold text-elan-ivory transition-colors hover:bg-elan-ink-hover disabled:cursor-wait disabled:opacity-60"
                >
                  {isSubmitting ? 'Saving inquiry…' : 'Send Inquiry'}
                  <ArrowRight size={17} />
                </button>

                {formMessage && (
                  <div
                    role={formStatus === 'error' ? 'alert' : 'status'}
                    className={`flex items-start gap-2 rounded-xl border p-4 ${formStatus === 'error' ? 'border-red-200 bg-red-50' : 'border-[#CBD8CA] bg-[#F2F4EF]'}`}
                  >
                    <Info
                      size={18}
                      className="mt-0.5 shrink-0 text-elan-sage"
                    />

                    <p className={`text-xs leading-6 ${formStatus === 'error' ? 'text-red-800' : 'text-elan-sage'}`}>
                      {formMessage}
                    </p>
                  </div>
                )}
              </form>
            </div>
          </div>
        )}

        {/* Size Guide */}
        {activeTab === 'size-guide' && (
          <div className="space-y-7">
            <div className="rounded-2xl border border-[#CBD8CA] bg-[#F2F4EF] p-5">
              <div className="flex items-start gap-3">
                <Info
                  size={20}
                  className="shrink-0 text-elan-sage"
                />

                <p className="text-xs leading-6 text-elan-sage">
                  These measurements are illustrative
                  sizing references, not verified
                  2427 ÉLAN product specifications.
                  Always check the actual product
                  measurements before purchasing.
                </p>
              </div>
            </div>

            {/* Men's Sizes */}
            <div className="rounded-3xl border border-[#E8E1D7] bg-white p-6 sm:p-8">
              <div className="mb-5 flex items-center gap-3">
                <Ruler
                  size={22}
                  className="text-elan-sage"
                />

                <h2 className="font-display text-xl font-medium text-elan-ink sm:text-2xl">
                  Men's Underwear & Boxers
                </h2>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px] text-left text-xs">
                  <thead className="bg-elan-ivory text-elan-sage">
                    <tr>
                      <th className="p-4">Size</th>
                      <th className="p-4">
                        Waist (inches)
                      </th>
                      <th className="p-4">
                        Waist (cm)
                      </th>
                    </tr>
                  </thead>

                  <tbody>
                    {MEN_SIZES.map((size) => (
                      <tr
                        key={size[0]}
                        className="border-t border-[#E8E1D7]"
                      >
                        <td className="p-4 font-semibold">
                          {size[0]}
                        </td>
                        <td className="p-4">
                          {size[1]}
                        </td>
                        <td className="p-4">
                          {size[2]}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Women's Sizes */}
            <div className="rounded-3xl border border-[#E8E1D7] bg-white p-6 sm:p-8">
              <div className="mb-5 flex items-center gap-3">
                <Ruler
                  size={22}
                  className="text-elan-sage"
                />

                <h2 className="font-display text-xl font-medium text-elan-ink sm:text-2xl">
                  Women's General Size Reference
                </h2>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px] text-left text-xs">
                  <thead className="bg-elan-ivory text-elan-sage">
                    <tr>
                      <th className="p-4">Size</th>
                      <th className="p-4">
                        Reference (inches)
                      </th>
                      <th className="p-4">
                        Reference (cm)
                      </th>
                    </tr>
                  </thead>

                  <tbody>
                    {WOMEN_SIZES.map((size) => (
                      <tr
                        key={size[0]}
                        className="border-t border-[#E8E1D7]"
                      >
                        <td className="p-4 font-semibold">
                          {size[0]}
                        </td>
                        <td className="p-4">
                          {size[1]}
                        </td>
                        <td className="p-4">
                          {size[2]}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* FAQ */}
        {activeTab === 'faq' && (
          <div className="mx-auto max-w-3xl space-y-4">
            {FAQS.map((faq, index) => (
              <div
                key={faq.question}
                className="rounded-2xl border border-[#E8E1D7] bg-white p-5 sm:p-6"
              >
                <button
                  type="button"
                  onClick={() =>
                    setOpenFaq(
                      openFaq === index
                        ? null
                        : index
                    )
                  }
                  aria-expanded={openFaq === index}
                  className="flex w-full items-center justify-between gap-4 text-left"
                >
                  <span className="font-display text-base font-medium text-elan-ink sm:text-lg">
                    {faq.question}
                  </span>

                  <ChevronDown
                    size={19}
                    className={`shrink-0 text-elan-sage transition-transform ${openFaq === index
                        ? 'rotate-180'
                        : ''
                      }`}
                  />
                </button>

                {openFaq === index && (
                  <p className="mt-4 border-t border-[#E8E1D7] pt-4 text-sm leading-7 text-elan-muted">
                    {faq.answer}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Policies */}
        {activeTab === 'policies' && (
          <div className="mx-auto max-w-4xl">
            <div className="mb-6 flex flex-wrap gap-2">
              {[
                {
                  id: 'shipping-policy' as const,
                  label: 'Shipping',
                },
                {
                  id: 'returns' as const,
                  label: 'Returns',
                },
                {
                  id: 'exchanges' as const,
                  label: 'Exchanges',
                },
                {
                  id: 'refunds' as const,
                  label: 'Refunds',
                },
                {
                  id: 'cancellations' as const,
                  label: 'Cancellations',
                },
                {
                  id: 'privacy' as const,
                  label: 'Privacy',
                },
                {
                  id: 'terms' as const,
                  label: 'Terms',
                },
                {
                  id: 'support' as const,
                  label: 'Support',
                },
              ].map((policy) => (
                <button
                  key={policy.id}
                  type="button"
                  onClick={() =>
                    setActivePolicy(policy.id)
                  }
                  className={`rounded-xl px-4 py-2.5 text-xs font-semibold ${activePolicy === policy.id
                      ? 'bg-elan-ink text-elan-ivory'
                      : 'border border-[#E8E1D7] bg-white text-elan-sage'
                    }`}
                >
                  {policy.label}
                </button>
              ))}
            </div>

            <div
              id={activePolicy}
              className="rounded-3xl border border-[#E8E1D7] bg-white p-6 sm:p-9"
            >
              {activePolicy === 'shipping-policy' && (
                <>
                  <div className="flex items-center gap-3">
                    <Truck
                      size={24}
                      className="text-elan-sage"
                    />

                    <h2 className="font-display text-2xl font-medium text-elan-ink">
                      Shipping Policy
                    </h2>
                  </div>

                  <p className="mt-5 text-sm leading-7 text-elan-muted">
                    Shipping across India is planned for future live operations, subject to courier availability at the delivery address. Shipping, order processing and delivery are not currently available through this website.
                  </p>

                  <ul className="mt-5 space-y-3 text-sm leading-7 text-elan-muted">
                    <li><strong className="font-semibold text-elan-ink">Order processing:</strong> If live ordering becomes available, orders are intended to be processed after successful payment confirmation.</li>
                    <li><strong className="font-semibold text-elan-ink">Delivery timelines:</strong> Estimates may be provided for live orders after courier and fulfilment arrangements are confirmed. No delivery estimate is currently available.</li>
                    <li><strong className="font-semibold text-elan-ink">Shipping charges:</strong> Any applicable charges are not yet confirmed and would be shown before payment for a live order.</li>
                    <li><strong className="font-semibold text-elan-ink">Tracking:</strong> Tracking may be provided for live shipments where supported by the courier selected for fulfilment.</li>
                    <li><strong className="font-semibold text-elan-ink">Delivery issues:</strong> A support process for delayed, missing, incorrectly marked or damaged deliveries will be published when live delivery services are established.</li>
                  </ul>
                </>
              )}

              {activePolicy === 'returns' && (
                <>
                  <div className="flex items-center gap-3">
                    <RotateCcw
                      size={24}
                      className="text-elan-sage"
                    />

                    <h2 className="font-display text-2xl font-medium text-elan-ink">
                      Returns Policy
                    </h2>
                  </div>

                  <p className="mt-5 text-sm leading-7 text-elan-muted">
                    If sales become available, return requests must be submitted within 7 days of delivery and will be subject to the conditions below. The current website does not accept orders or process returns.
                  </p>

                  <ul className="mt-5 list-disc space-y-3 pl-5 text-sm leading-7 text-elan-muted">
                    <li>Return requests must be submitted within <strong className="font-semibold text-elan-ink">7 days of delivery</strong>.</li>
                    <li>Products must be unused, unworn, unwashed and in their original condition.</li>
                    <li>Original packaging, tags and hygiene seals must remain intact wherever applicable.</li>
                    <li>Innerwear and other hygiene-sensitive products that have been opened, worn or used are not eligible for change-of-mind returns.</li>
                    <li>Damaged, defective, incorrect or incomplete orders should be reported with supporting photographs.</li>
                    <li>All requests are subject to verification and approval under the applicable return conditions.</li>
                  </ul>
                </>
              )}

              {activePolicy === 'exchanges' && (
                <>
                  <div className="flex items-center gap-3">
                    <RotateCcw size={24} className="text-elan-sage" />
                    <h2 className="font-display text-2xl font-medium text-elan-ink">Exchange Policy</h2>
                  </div>
                  <p className="mt-5 text-sm leading-7 text-elan-muted">
                    If sales become available, exchanges may be requested within 7 days of delivery for eligible products, subject to replacement availability. The current website does not accept orders or process exchanges.
                  </p>
                  <ul className="mt-5 list-disc space-y-3 pl-5 text-sm leading-7 text-elan-muted">
                    <li>Exchange requests must be submitted within <strong className="font-semibold text-elan-ink">7 days of delivery</strong>.</li>
                    <li>Size exchanges may be requested for eligible products.</li>
                    <li>Products must be unused, unwashed and in their original packaging with applicable tags and hygiene seals intact.</li>
                    <li>Exchanges are subject to replacement size and product availability.</li>
                    <li>If the requested replacement is unavailable, the customer will be informed about the available resolution.</li>
                    <li>Damaged, defective or incorrect products will be reviewed separately.</li>
                  </ul>
                </>
              )}

              {activePolicy === 'refunds' && (
                <>
                  <div className="flex items-center gap-3">
                    <CreditCard size={24} className="text-elan-sage" />
                    <h2 className="font-display text-2xl font-medium text-elan-ink">Refund Policy</h2>
                  </div>
                  <p className="mt-5 text-sm leading-7 text-elan-muted">
                    For eligible purchases after live sales begin, approved refunds are intended to be issued to the original payment method, subject to payment-provider support. The current website does not accept payments or process refunds.
                  </p>
                  <ul className="mt-5 list-disc space-y-3 pl-5 text-sm leading-7 text-elan-muted">
                    <li>Refund eligibility will be assessed after a returned product or reported issue is reviewed under the final policy.</li>
                    <li>Any refund timing will depend on the payment provider and the customer’s bank; no processing period has been confirmed.</li>
                    <li>How shipping or other charges are treated in a refund remains to be confirmed before live sales.</li>
                  </ul>
                </>
              )}

              {activePolicy === 'cancellations' && (
                <>
                  <div className="flex items-center gap-3">
                    <RotateCcw size={24} className="text-elan-sage" />
                    <h2 className="font-display text-2xl font-medium text-elan-ink">Cancellation Policy</h2>
                  </div>
                  <p className="mt-5 text-sm leading-7 text-elan-muted">
                    Cancellation rules are not yet confirmed. Before live orders begin, the store will publish whether and how requests can be made, including any deadline, fulfilment-status limitation and approved refund process.
                  </p>
                  <p className="mt-4 text-sm leading-7 text-elan-muted">
                    The website does not currently accept or process real orders or cancellations.
                  </p>
                </>
              )}

              {activePolicy === 'privacy' && (
                <>
                  <div className="flex items-center gap-3">
                    <LockKeyhole
                      size={24}
                      className="text-elan-sage"
                    />

                    <h2 className="font-display text-2xl font-medium text-elan-ink">
                      Privacy Policy
                    </h2>
                  </div>

                  <p className="mt-5 text-sm leading-7 text-elan-muted">
                    24|27 ÉLAN respects customer privacy and aims to handle personal information responsibly.
                  </p>

                  <p className="mt-4 text-sm leading-7 text-elan-muted">
                    Current website features store the following information in the browser or account database:
                  </p>

                  <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-7 text-elan-muted">
                    <li>Cart and wishlist selections are saved in this browser.</li>
                    <li>For signed-in accounts, account details, saved cart and wishlist data, and saved addresses are stored by the service.</li>
                    <li>Contact inquiry details and consented newsletter email addresses are stored by the service. Inquiries are not emailed or routed to a support team, and newsletter emails are not sent.</li>
                    <li>The demo checkout form does not submit the entered delivery details or create an order.</li>
                  </ul>

                  <p className="mt-5 text-sm leading-7 text-elan-muted">
                    Account information is used for account and saved-shopping features. Contact and newsletter submissions are recorded for review.
                  </p>

                  <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-7 text-elan-muted">
                    <li>The current checkout does not request or submit online payment credentials.</li>
                  </ul>

                  <p className="mt-5 text-sm leading-7 text-elan-muted">
                    Do not share passwords, OTPs or other confidential authentication details through website forms. Delivery and billing data practices for live commercial operations have not yet been published.
                  </p>

                  <p className="mt-4 text-sm leading-7 text-elan-muted">
                    A complete privacy notice, including confirmed data retention periods, service providers and customer rights, will be published before live commercial operations.
                  </p>
                </>
              )}

              {activePolicy === 'terms' && (
                <>
                  <div className="flex items-center gap-3">
                    <FileText
                      size={24}
                      className="text-elan-sage"
                    />

                    <h2 className="font-display text-2xl font-medium text-elan-ink">
                      Terms & Conditions
                    </h2>
                  </div>

                  <p className="mt-5 text-sm leading-7 text-elan-muted">
                    These terms describe intended conditions for future live operations and remain subject to confirmation. The current demo does not accept or process real orders or payments.
                  </p>

                  <ul className="mt-5 list-disc space-y-3 pl-5 text-sm leading-7 text-elan-muted">
                    <li>Product descriptions, images, prices and availability are subject to confirmation.</li>
                    <li>Product colours may vary slightly depending on screen settings.</li>
                    <li>If live ordering is enabled, orders will be subject to successful online payment, stock availability and order confirmation.</li>
                    <li>Customers placing a live order will need to provide accurate contact and delivery details.</li>
                    <li>Website content, branding, images and other materials may not be copied or misused without permission.</li>
                    <li>Applicable consumer protection and other laws will govern customer transactions.</li>
                    <li>These terms will be updated when the store’s commercial operations and policies are finalized.</li>
                  </ul>
                  <p className="mt-5 text-sm leading-7 text-elan-muted">
                    Online payments are planned for future live operations but are not currently available on this website.
                  </p>
                </>
              )}

              {activePolicy === 'support' && (
                <>
                  <div className="flex items-center gap-3">
                    <MessageSquare size={24} className="text-elan-sage" />
                    <h2 className="font-display text-2xl font-medium text-elan-ink">Customer Support Policy</h2>
                  </div>
                  <p className="mt-5 text-sm leading-7 text-elan-muted">
                    Support channels for live operations are being confirmed and are not currently published.
                  </p>
                  <p className="mt-5 text-sm leading-7 text-elan-muted">
                    Once support is available, customers will be able to request assistance with:
                  </p>
                  <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-7 text-elan-muted">
                    <li>Product information and availability.</li>
                    <li>Shipping and delivery questions.</li>
                    <li>Return and exchange requests.</li>
                    <li>Refund and cancellation enquiries.</li>
                    <li>Website-related issues.</li>
                  </ul>
                  <p className="mt-5 text-sm leading-7 text-elan-muted">
                    For a future support request, include the order reference, registered contact details and a clear description of the issue. Do not send sensitive authentication or payment information.
                  </p>
                  <p className="mt-4 text-sm leading-7 text-elan-muted">
                    Support contact details and operating hours will be published once officially confirmed.
                  </p>
                </>
              )}
            </div>
          </div>
        )}

        {/* Bottom Help */}
        <div className="mt-12 rounded-2xl border border-[#E8E1D7] bg-white p-6 text-center sm:p-8">
          <CheckCircle2
            size={26}
            className="mx-auto text-elan-sage"
          />

          <h3 className="mt-3 font-display text-xl font-medium text-elan-ink">
            Explore with Confidence
          </h3>

          <p className="mx-auto mt-2 max-w-xl text-xs leading-6 text-elan-muted">
            Browse the collections, compare products and review sizing information.
          </p>
        </div>
      </Container>
    </div>
  );
}
