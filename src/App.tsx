```tsx
import { lazy, Suspense, useEffect } from 'react';
import {
    HashRouter,
    Routes,
    Route,
    Navigate,
    useLocation
} from 'react-router-dom';

import { StoreProvider } from './context/StoreContext';
import { AuthProvider } from './context/AuthContext';
import { CatalogProvider } from './context/CatalogContext';

import { AnnouncementBar } from './components/layout/AnnouncementBar';
import { Header } from './components/layout/Header';
import { Footer } from './components/layout/Footer';

import { CartDrawer } from './components/overlays/CartDrawer';
import { SearchModal } from './components/overlays/SearchModal';
import { MobileNav } from './components/overlays/MobileNav';
import { QuickViewModal } from './components/overlays/QuickViewModal';
import { AuthModal } from './components/overlays/AuthModal';
import { NotificationToast } from './components/overlays/NotificationToast';

import { HomePage } from './pages/HomePage';
import { CategoryPage } from './pages/CategoryPage';
import { ProductDetailPage } from './pages/ProductDetailPage';

const WishlistPage = lazy(() =>
    import('./pages/WishlistPage').then(({ WishlistPage: page }) => ({ default: page }))
);

const AboutPage = lazy(() =>
    import('./pages/AboutPage').then(({ AboutPage: page }) => ({ default: page }))
);

const ContactPage = lazy(() =>
    import('./pages/ContactPage').then(({ ContactPage: page }) => ({ default: page }))
);

const CheckoutPage = lazy(() =>
    import('./pages/CheckoutPage').then(({ CheckoutPage: page }) => ({ default: page }))
);

const AccountPage = lazy(() =>
    import('./pages/AccountPage').then(({ AccountPage: page }) => ({ default: page }))
);

const VerifyEmailPage = lazy(() =>
    import('./pages/AuthActionPage').then(({ AuthActionPage }) => ({
        default: function VerifyEmailPage() {
            return <AuthActionPage action="verify-email" />;
        },
    }))
);

const ResetPasswordPage = lazy(() =>
    import('./pages/AuthActionPage').then(({ AuthActionPage }) => ({
        default: function ResetPasswordPage() {
            return <AuthActionPage action="reset-password" />;
        },
    }))
);

const AdminPage = lazy(() =>
    import('./pages/AdminPage').then(({ AdminPage: page }) => ({ default: page }))
);

// Automatically scroll to the top whenever the route changes
function ScrollToTop() {
    const { pathname } = useLocation();

    useEffect(() => {
        window.scrollTo({
            top: 0,
            left: 0,
            behavior: 'instant'
        });
    }, [pathname]);

    return null;
}

export function App() {
    return (
        <HashRouter>
            <ScrollToTop />

            <AuthProvider>
                <CatalogProvider>
                    <StoreProvider>
                        <div className="flex min-h-screen flex-col bg-white font-sans text-elan-ink selection:bg-elan-sage selection:text-elan-ivory">

                            <AnnouncementBar />

                            <Header />

                            <main className="flex-1">
                                <Routes>
                                    <Route
                                        path="/"
                                        element={<HomePage />}
                                    />

                                    <Route
                                        path="/category/:slug"
                                        element={<CategoryPage />}
                                    />

                                    <Route
                                        path="/product/:slug"
                                        element={<ProductDetailPage />}
                                    />

                                    <Route
                                        path="/wishlist"
                                        element={
                                            <Suspense fallback={<p role="status" className="mx-auto w-full max-w-7xl px-4 py-16 text-center text-sm text-elan-muted">Loading wishlist…</p>}>
                                                <WishlistPage />
                                            </Suspense>
                                        }
                                    />

                                    <Route
                                        path="/checkout"
                                        element={
                                            <Suspense fallback={<p role="status" className="mx-auto w-full max-w-7xl px-4 py-16 text-center text-sm text-elan-muted">Loading checkout…</p>}>
                                                <CheckoutPage />
                                            </Suspense>
                                        }
                                    />

                                    <Route
                                        path="/admin"
                                        element={
                                            <Suspense fallback={<p role="status" className="mx-auto w-full max-w-7xl px-4 py-16 text-center text-sm text-elan-muted">Loading administrator dashboard…</p>}>
                                                <AdminPage />
                                            </Suspense>
                                        }
                                    />

                                    <Route
                                        path="/account"
                                        element={
                                            <Suspense fallback={<p role="status" className="mx-auto w-full max-w-7xl px-4 py-16 text-center text-sm text-elan-muted">Loading account…</p>}>
                                                <AccountPage />
                                            </Suspense>
                                        }
                                    />

                                    <Route
                                        path="/verify-email"
                                        element={
                                            <Suspense fallback={<p role="status" className="mx-auto w-full max-w-7xl px-4 py-16 text-center text-sm text-elan-muted">Verifying email…</p>}>
                                                <VerifyEmailPage />
                                            </Suspense>
                                        }
                                    />

                                    <Route
                                        path="/reset-password"
                                        element={
                                            <Suspense fallback={<p role="status" className="mx-auto w-full max-w-7xl px-4 py-16 text-center text-sm text-elan-muted">Loading password reset…</p>}>
                                                <ResetPasswordPage />
                                            </Suspense>
                                        }
                                    />

                                    <Route
                                        path="/about"
                                        element={
                                            <Suspense fallback={<p role="status" className="mx-auto w-full max-w-7xl px-4 py-16 text-center text-sm text-elan-muted">Loading…</p>}>
                                                <AboutPage />
                                            </Suspense>
                                        }
                                    />

                                    <Route
                                        path="/contact"
                                        element={
                                            <Suspense fallback={<p role="status" className="mx-auto w-full max-w-7xl px-4 py-16 text-center text-sm text-elan-muted">Loading support information…</p>}>
                                                <ContactPage />
                                            </Suspense>
                                        }
                                    />

                                    <Route
                                        path="*"
                                        element={<Navigate to="/" replace />}
                                    />
                                </Routes>
                            </main>

                            <Footer />

                            <CartDrawer />
                            <SearchModal />
                            <MobileNav />
                            <QuickViewModal />
                            <AuthModal />
                            <NotificationToast />

                        </div>
                    </StoreProvider>
                </CatalogProvider>
            </AuthProvider>
        </HashRouter>
    );
}

export default App;
```
