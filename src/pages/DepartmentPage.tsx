import { ArrowRight, ChevronRight } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { Container } from '../components/ui/Container';
import { MenCategories } from '../components/home/MenCategories';
import { WomenCategories } from '../components/home/WomenCategories';
import { useCatalog } from '../context/CatalogContext';
import { ProductCard } from '../components/product/ProductCard';

const assetUrl = (path: string): string =>
  `${import.meta.env.BASE_URL}${path.replace(/^\/+/, '')}`;

export function DepartmentPage() {
  const { gender } = useParams<{ gender: 'men' | 'women' }>();
  const isMen = gender === 'men';
  const { products } = useCatalog();
  const featured = products
    .filter((product) => product.gender === (isMen ? 'men' : 'women'))
    .slice(0, 4);

  return (
    <main className="min-h-screen bg-white">
      <Container>
        <nav aria-label="Breadcrumb" className="flex items-center gap-2 py-5 text-xs text-elan-muted">
          <Link to="/" className="hover:text-elan-ink">Home</Link>
          <ChevronRight size={13} />
          <span className="font-medium text-elan-ink">{isMen ? 'Men' : 'Women'}</span>
        </nav>
      </Container>

      <section className="overflow-hidden border-y border-[#E8E5E0] bg-[#F4F0EA]">
        <Container size="full" className="!px-0">
          <div className="grid lg:grid-cols-[1fr_1.15fr]">
            <div className="flex min-h-[330px] flex-col justify-center px-6 py-10 sm:px-10 lg:min-h-[420px] lg:px-[clamp(2.5rem,7vw,7rem)]">
              <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-elan-sage">
                2427 COMFORTS
              </p>
              <h1 className="mt-4 font-display text-4xl font-medium leading-tight text-elan-ink sm:text-5xl">
                {isMen ? "Men's Collection" : "Women's Collection"}
              </h1>
              <p className="mt-4 max-w-md text-sm leading-7 text-elan-muted sm:text-base">
                {isMen
                  ? 'Everyday underwear and essentials designed for ease, support and all-day comfort.'
                  : 'Soft, considered innerwear and lounge essentials made for effortless everyday confidence.'}
              </p>
              <Link
                to={isMen ? '/category/men-underwear' : '/category/women-bras'}
                className="mt-7 inline-flex min-h-12 w-fit items-center gap-2 bg-elan-ink px-6 text-xs font-bold tracking-wide text-elan-ivory hover:bg-elan-ink-hover"
              >
                SHOP {isMen ? 'MEN' : 'WOMEN'}
                <ArrowRight size={16} />
              </Link>
            </div>
            <div className="h-[300px] overflow-hidden sm:h-[380px] lg:h-[420px]">
              <img
                src={assetUrl(isMen ? 'images/home/men-collection.webp' : 'images/home/women-collection.webp')}
                alt={isMen ? 'Men’s collection campaign' : 'Women’s collection campaign'}
                className="h-full w-full object-cover"
                loading="eager"
              />
            </div>
          </div>
        </Container>
      </section>

      {isMen ? <MenCategories /> : <WomenCategories />}

      <section className="bg-elan-ivory py-10 sm:py-14">
        <Container>
          <div className="mb-7 flex items-end justify-between gap-4">
            <div>
              <p className="eyebrow mb-2">Featured edit</p>
              <h2 className="font-display text-3xl font-medium text-elan-ink">Popular now</h2>
            </div>
          </div>
          {featured.length > 0 ? (
            <div className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4">
              {featured.map((product) => <ProductCard key={product.id} product={product} />)}
            </div>
          ) : (
            <p className="rounded-xl border border-[#E8E5E0] bg-white p-5 text-sm text-elan-muted">
              No featured products are available from the catalog yet.
            </p>
          )}
        </Container>
      </section>
    </main>
  );
}
