import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Info } from 'lucide-react';
import { Container } from '../components/ui/Container';
import { ProductImage } from '../components/product/ProductImage';
import { productImageUrl } from '../lib/productImages';

const assetUrl = (path: string): string =>
  productImageUrl(path);

export function AboutPage() {
  return (
    <main className="bg-elan-ivory py-12 sm:py-20">
      <Container>
        <header className="mx-auto max-w-3xl text-center">
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-elan-sage">
            2427 COMFORTS
          </p>
          <h1 className="mt-3 font-display text-4xl font-medium leading-tight tracking-tight text-elan-ink sm:text-6xl">
            Everyday Comfort.
            <span className="block italic font-normal text-elan-sage">
              Elevated.
            </span>
          </h1>
          <p className="mt-6 text-sm leading-7 text-elan-muted sm:text-base">
            Explore the current 2427 COMFORTS catalog of everyday essentials for
            Men and Women. This page describes the storefront preview, not
            verified company history or product-performance claims.
          </p>
        </header>

        <div className="mx-auto mt-12 grid max-w-5xl gap-5 sm:grid-cols-2">
          <Link
            to="/category/men-underwear"
            className="group overflow-hidden rounded-3xl border border-[#E8E1D7] bg-white"
          >
            <div className="flex h-64 items-center justify-center bg-[#F1EFEB] p-5 sm:h-80">
              <ProductImage
                src={assetUrl('images/products/underwear/m-ub01-front.jpg')}
                alt="Black 2427 everyday brief, front view"
                className="h-full w-full object-contain"
              />
            </div>
            <div className="flex items-center justify-between p-5 sm:p-6">
              <span className="font-display text-xl font-medium text-elan-ink">
                Men&apos;s essentials
              </span>
              <ArrowRight className="h-4 w-4 text-elan-sage transition-transform group-hover:translate-x-1" />
            </div>
          </Link>

          <Link
            to="/category/women-bras"
            className="group overflow-hidden rounded-3xl border border-[#E8E1D7] bg-white"
          >
            <div className="flex h-64 items-center justify-center bg-[#F1EFEB] p-5 sm:h-80">
              <ProductImage
                src={assetUrl('images/products/bras/w-b01-front.jpg')}
                alt="Rose 2427 everyday bra, front view"
                className="h-full w-full scale-[2] object-contain sm:scale-[2.2]"
              />
            </div>
            <div className="flex items-center justify-between p-5 sm:p-6">
              <span className="font-display text-xl font-medium text-elan-ink">
                Women&apos;s essentials
              </span>
              <ArrowRight className="h-4 w-4 text-elan-sage transition-transform group-hover:translate-x-1" />
            </div>
          </Link>
        </div>

        <section className="mx-auto mt-10 max-w-5xl rounded-3xl border border-[#CBD8CA] bg-[#F2F4EF] p-6 sm:p-8">
          <div className="flex items-start gap-3">
            <Info
              size={20}
              className="mt-0.5 shrink-0 text-elan-sage"
              aria-hidden="true"
            />
            <div>
              <h2 className="font-display text-xl font-medium text-elan-ink">
                Store preview
              </h2>
              <p className="mt-2 text-sm leading-6 text-elan-sage">
                Product, pricing, delivery and policy information shown here
                must be confirmed by the store before launch. Customer account
                features require owner-approved testing, contact messages are
                not sent, and this website does not process orders or payments.
              </p>
            </div>
          </div>
        </section>
      </Container>
    </main>
  );
}
