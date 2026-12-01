import { useEffect, useState, type FormEvent } from 'react';
import { apiRequest } from '../../lib/api';

interface ProductRecord {
  _id: string;
  catalogId?: string;
  sku: string;
  name: string;
  subtitle: string;
  slug: string;
  gender: 'men' | 'women' | 'unisex';
  category: string;
  price: number;
  compareAt?: number;
  fabric: string;
  fabricDetails: string;
  colors: string[];
  sizes: string[];
  badge?: string;
  images: string[];
  description: string;
  features: string[];
  isDemoContent: boolean;
  isActive: boolean;
}

interface CategoryRecord {
  _id: string;
  title: string;
  slug: string;
  gender: 'men' | 'women' | 'both';
  tagline: string;
  description: string;
  image: string;
  orderIndex: number;
  isActive: boolean;
}

interface Page<T> {
  data: T[];
}

interface ProductForm {
  catalogId: string;
  sku: string;
  name: string;
  subtitle: string;
  slug: string;
  gender: ProductRecord['gender'];
  category: string;
  price: string;
  compareAt: string;
  fabric: string;
  fabricDetails: string;
  colors: string;
  sizes: string;
  badge: string;
  images: string;
  description: string;
  features: string;
  isDemoContent: boolean;
  isActive: boolean;
}

interface CategoryForm {
  title: string;
  slug: string;
  gender: CategoryRecord['gender'];
  tagline: string;
  description: string;
  image: string;
  orderIndex: string;
  isActive: boolean;
}

const blankProduct = {
  catalogId: '',
  sku: '',
  name: '',
  subtitle: '',
  slug: '',
  gender: 'unisex' as const,
  category: '',
  price: '',
  compareAt: '',
  fabric: '',
  fabricDetails: '',
  colors: '',
  sizes: '',
  badge: '',
  images: '',
  description: '',
  features: '',
  isDemoContent: true,
  isActive: true,
};

const blankCategory = {
  title: '',
  slug: '',
  gender: 'both' as const,
  tagline: '',
  description: '',
  image: '',
  orderIndex: '0',
  isActive: true,
};

function splitList(value: string): string[] {
  return value.split(',').map((entry) => entry.trim()).filter(Boolean);
}

export function AdminCatalogManager() {
  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [productForm, setProductForm] = useState<ProductForm>(blankProduct);
  const [categoryForm, setCategoryForm] = useState<CategoryForm>(blankCategory);
  const [editingProductId, setEditingProductId] = useState('');
  const [editingCategoryId, setEditingCategoryId] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const loadCatalog = async () => {
    setLoading(true);
    setError('');
    try {
      const [productPage, categoryPage] = await Promise.all([
        apiRequest<Page<ProductRecord>>('/admin/products?limit=100'),
        apiRequest<CategoryRecord[]>('/admin/categories'),
      ]);
      setProducts(productPage.data);
      setCategories(categoryPage);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Catalog management data could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadCatalog();
  }, []);

  const saveProduct = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setMessage('');
    const body = {
      ...productForm,
      catalogId: productForm.catalogId.trim() || undefined,
      price: Number(productForm.price),
      compareAt: productForm.compareAt.trim() ? Number(productForm.compareAt) : undefined,
      colors: splitList(productForm.colors),
      sizes: splitList(productForm.sizes),
      images: splitList(productForm.images),
      features: splitList(productForm.features),
      badge: productForm.badge || undefined,
    };
    try {
      await apiRequest(editingProductId ? `/admin/products/${editingProductId}` : '/admin/products', {
        method: editingProductId ? 'PATCH' : 'POST',
        body: JSON.stringify(body),
      });
      setProductForm(blankProduct);
      setEditingProductId('');
      setMessage(editingProductId ? 'Product changes saved.' : 'Demo product created.');
      await loadCatalog();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Product could not be saved.');
    }
  };

  const beginProductEdit = (product: ProductRecord) => {
    setEditingProductId(product._id);
    setProductForm({
      catalogId: product.catalogId ?? '',
      sku: product.sku,
      name: product.name,
      subtitle: product.subtitle ?? '',
      slug: product.slug,
      gender: product.gender,
      category: product.category,
      price: String(product.price),
      compareAt: product.compareAt === undefined ? '' : String(product.compareAt),
      fabric: product.fabric,
      fabricDetails: product.fabricDetails ?? '',
      colors: product.colors.join(', '),
      sizes: product.sizes.join(', '),
      badge: product.badge ?? '',
      images: product.images.join(', '),
      description: product.description,
      features: product.features.join(', '),
      isDemoContent: product.isDemoContent,
      isActive: product.isActive,
    });
  };

  const saveCategory = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setMessage('');
    const body = { ...categoryForm, orderIndex: Number(categoryForm.orderIndex) };
    try {
      await apiRequest(editingCategoryId ? `/admin/categories/${editingCategoryId}` : '/admin/categories', {
        method: editingCategoryId ? 'PATCH' : 'POST',
        body: JSON.stringify(body),
      });
      setCategoryForm(blankCategory);
      setEditingCategoryId('');
      setMessage(editingCategoryId ? 'Category changes saved.' : 'Category created.');
      await loadCatalog();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Category could not be saved.');
    }
  };

  const beginCategoryEdit = (category: CategoryRecord) => {
    setEditingCategoryId(category._id);
    setCategoryForm({
      title: category.title,
      slug: category.slug,
      gender: category.gender,
      tagline: category.tagline ?? '',
      description: category.description ?? '',
      image: category.image,
      orderIndex: String(category.orderIndex),
      isActive: category.isActive,
    });
  };

  return (
    <section className="mt-8 grid gap-8 xl:grid-cols-2" aria-label="Catalog management">
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 xl:col-span-2">{error}</p>}
      {message && <p role="status" className="rounded-xl border border-[#CBD8CA] bg-[#F2F4EF] p-4 text-sm text-elan-sage xl:col-span-2">{message}</p>}
      <section className="rounded-2xl border border-[#E8E1D7] bg-white p-5 sm:p-7" aria-labelledby="product-management-heading">
        <h2 id="product-management-heading" className="font-display text-2xl text-elan-ink">Product management</h2>
        <p className="mt-1 text-xs leading-5 text-elan-muted">Create and edit catalog records. New records remain demo content; image paths must use the existing `/images/` assets.</p>
        <form onSubmit={saveProduct} className="mt-5 grid gap-3 sm:grid-cols-2">
          {([
            ['name', 'Product name'], ['sku', 'SKU'], ['slug', 'URL slug'], ['catalogId', 'Catalog ID (optional)'],
            ['category', 'Category'], ['price', 'Price in INR (whole rupees)'], ['compareAt', 'Compare-at price (optional)'],
            ['fabric', 'Fabric'], ['fabricDetails', 'Fabric details'], ['colors', 'Colors (comma-separated)'],
            ['sizes', 'Sizes (comma-separated)'], ['images', 'Image asset paths (comma-separated)'],
            ['subtitle', 'Subtitle'], ['features', 'Features (comma-separated)'],
          ] as const).map(([field, label]) => (
            <label key={field} className={`text-xs font-semibold text-elan-ink ${field === 'images' || field === 'features' ? 'sm:col-span-2' : ''}`}>
              {label}
              <input required={!['catalogId', 'compareAt', 'fabricDetails', 'subtitle', 'features'].includes(field)} type={field === 'price' || field === 'compareAt' ? 'number' : 'text'} min={field === 'price' || field === 'compareAt' ? 0 : undefined} step={field === 'price' || field === 'compareAt' ? 1 : undefined} value={productForm[field]} onChange={(event) => setProductForm((previous) => ({ ...previous, [field]: event.target.value }))} className="mt-1.5 min-h-10 w-full rounded-lg border border-[#D8D0C5] px-3 text-sm font-normal" />
            </label>
          ))}
          <label className="text-xs font-semibold text-elan-ink">Gender
            <select value={productForm.gender} onChange={(event) => setProductForm((previous) => ({ ...previous, gender: event.target.value as typeof previous.gender }))} className="mt-1.5 min-h-10 w-full rounded-lg border border-[#D8D0C5] px-3 text-sm font-normal">
              <option value="men">Men</option><option value="women">Women</option><option value="unisex">Unisex</option>
            </select>
          </label>
          <label className="text-xs font-semibold text-elan-ink">Badge (optional)
            <input value={productForm.badge} onChange={(event) => setProductForm((previous) => ({ ...previous, badge: event.target.value }))} className="mt-1.5 min-h-10 w-full rounded-lg border border-[#D8D0C5] px-3 text-sm font-normal" />
          </label>
          <label className="text-xs font-semibold text-elan-ink sm:col-span-2">Description
            <textarea required maxLength={5000} rows={3} value={productForm.description} onChange={(event) => setProductForm((previous) => ({ ...previous, description: event.target.value }))} className="mt-1.5 w-full rounded-lg border border-[#D8D0C5] p-3 text-sm font-normal" />
          </label>
          {editingProductId && <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={productForm.isDemoContent} onChange={(event) => setProductForm((previous) => ({ ...previous, isDemoContent: event.target.checked }))} />Demo product (not eligible for checkout)</label>}
          {editingProductId && <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={productForm.isActive} onChange={(event) => setProductForm((previous) => ({ ...previous, isActive: event.target.checked }))} />Active in public catalog</label>}
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <button type="submit" className="min-h-10 rounded-lg bg-elan-ink px-4 text-xs font-semibold text-elan-ivory">{editingProductId ? 'Save product' : 'Create demo product'}</button>
            {editingProductId && <button type="button" onClick={() => { setEditingProductId(''); setProductForm(blankProduct); }} className="min-h-10 rounded-lg border border-[#D8D0C5] px-4 text-xs font-semibold">Cancel edit</button>}
          </div>
        </form>
        <div className="mt-6 max-h-96 divide-y divide-[#EEE7DE] overflow-auto">
          {loading && <p role="status" className="py-4 text-sm text-elan-muted">Loading catalog…</p>}
          {products.map((product) => <article key={product._id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0"><p className="break-words text-sm font-semibold text-elan-ink">{product.name}</p><p className="text-xs text-elan-muted">{product.sku} · ₹{product.price} · {product.isDemoContent ? 'Demo' : 'Owner-approved'}</p></div>
            <button type="button" onClick={() => beginProductEdit(product)} className="min-h-9 rounded-lg border border-[#D8D0C5] px-3 text-xs font-semibold">Edit</button>
          </article>)}
        </div>
      </section>

      <section className="rounded-2xl border border-[#E8E1D7] bg-white p-5 sm:p-7" aria-labelledby="category-management-heading">
        <h2 id="category-management-heading" className="font-display text-2xl text-elan-ink">Category management</h2>
        <form onSubmit={saveCategory} className="mt-5 grid gap-3 sm:grid-cols-2">
          {([
            ['title', 'Category title'], ['slug', 'URL slug'], ['image', 'Image asset path'],
            ['tagline', 'Tagline'], ['orderIndex', 'Display order'],
          ] as const).map(([field, label]) => <label key={field} className="text-xs font-semibold text-elan-ink">{label}
            <input required={!['tagline'].includes(field)} type={field === 'orderIndex' ? 'number' : 'text'} min={field === 'orderIndex' ? 0 : undefined} value={categoryForm[field]} onChange={(event) => setCategoryForm((previous) => ({ ...previous, [field]: event.target.value }))} className="mt-1.5 min-h-10 w-full rounded-lg border border-[#D8D0C5] px-3 text-sm font-normal" />
          </label>)}
          <label className="text-xs font-semibold text-elan-ink">Gender
            <select value={categoryForm.gender} onChange={(event) => setCategoryForm((previous) => ({ ...previous, gender: event.target.value as typeof previous.gender }))} className="mt-1.5 min-h-10 w-full rounded-lg border border-[#D8D0C5] px-3 text-sm font-normal"><option value="both">Both</option><option value="men">Men</option><option value="women">Women</option></select>
          </label>
          <label className="text-xs font-semibold text-elan-ink sm:col-span-2">Description
            <textarea rows={3} value={categoryForm.description} onChange={(event) => setCategoryForm((previous) => ({ ...previous, description: event.target.value }))} className="mt-1.5 w-full rounded-lg border border-[#D8D0C5] p-3 text-sm font-normal" />
          </label>
          {editingCategoryId && <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={categoryForm.isActive} onChange={(event) => setCategoryForm((previous) => ({ ...previous, isActive: event.target.checked }))} />Active in public catalog</label>}
          <div className="flex gap-2 sm:col-span-2"><button type="submit" className="min-h-10 rounded-lg bg-elan-ink px-4 text-xs font-semibold text-elan-ivory">{editingCategoryId ? 'Save category' : 'Create category'}</button>{editingCategoryId && <button type="button" onClick={() => { setEditingCategoryId(''); setCategoryForm(blankCategory); }} className="min-h-10 rounded-lg border border-[#D8D0C5] px-4 text-xs font-semibold">Cancel edit</button>}</div>
        </form>
        <ul className="mt-6 divide-y divide-[#EEE7DE]">
          {categories.map((category) => <li key={category._id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <span className="text-sm text-elan-ink">{category.title} <small className="text-elan-muted">· {category.slug}</small></span>
            <button type="button" onClick={() => beginCategoryEdit(category)} className="min-h-9 rounded-lg border border-[#D8D0C5] px-3 text-xs font-semibold">Edit</button>
          </li>)}
        </ul>
      </section>
    </section>
  );
}
