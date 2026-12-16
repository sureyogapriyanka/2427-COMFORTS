import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Container } from '../components/ui/Container';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';

type Action = 'verify-email' | 'reset-password';

export function AuthActionPage({ action }: { action: Action }) {
  const { refreshUser } = useAuth();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(action === 'verify-email');
  const verificationRequest = useRef<{ token: string; promise: Promise<'ready' | 'session-refresh-failed'> } | null>(null);

  useEffect(() => {
    if (action !== 'verify-email') return;
    if (!token) {
      setLoading(false);
      setError('This verification link is incomplete.');
      return;
    }

    let active = true;
    if (verificationRequest.current?.token !== token) {
      const promise = apiRequest('/auth/email-verification/confirm', {
        method: 'POST',
        body: JSON.stringify({ token }),
      }).then(async (): Promise<'ready' | 'session-refresh-failed'> => {
        try {
          await refreshUser();
          return 'ready';
        } catch {
          return 'session-refresh-failed';
        }
      });
      verificationRequest.current = { token, promise };
    }

    verificationRequest.current.promise
      .then((result) => {
        if (!active) return;
        if (result === 'ready') setMessage('Your email is verified. You can continue to your account.');
        else setError('Your email is verified, but your account session could not be refreshed. Please sign in to continue.');
      })
      .catch((requestError: unknown) => {
        if (active) setError(requestError instanceof Error ? requestError.message : 'Email verification failed.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [action, refreshUser, token]);

  const resetPassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setMessage('');
    if (password !== confirmation) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const result = await apiRequest<{ message: string }>('/auth/password-reset/confirm', {
        method: 'POST',
        body: JSON.stringify({ token, password }),
      });
      setMessage(result.message);
      setPassword('');
      setConfirmation('');
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Password reset failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[60vh] bg-elan-ivory py-12">
      <Container>
        <section className="mx-auto max-w-lg rounded-3xl border border-[#E8E1D7] bg-white p-6 sm:p-9">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-elan-sage">2427 COMFORTS · Account security</p>
          <h1 className="mt-2 font-display text-2xl text-elan-ink">
            {action === 'verify-email' ? 'Verify your email' : 'Choose a new password'}
          </h1>
          {action === 'reset-password' && (
            <form onSubmit={resetPassword} className="mt-6 space-y-4">
              <label className="block text-xs font-semibold text-elan-ink">
                New password
                <input type="password" autoComplete="new-password" minLength={12} maxLength={128} required value={password} onChange={(event) => setPassword(event.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-[#E8E1D7] px-4 text-sm" />
              </label>
              <label className="block text-xs font-semibold text-elan-ink">
                Confirm new password
                <input type="password" autoComplete="new-password" minLength={12} maxLength={128} required value={confirmation} onChange={(event) => setConfirmation(event.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-[#E8E1D7] px-4 text-sm" />
              </label>
              <p className="text-xs text-elan-muted">Use 12–128 characters, including letters and numbers. This one-time link expires after 30 minutes.</p>
              <button type="submit" disabled={loading || !token} className="min-h-11 rounded-xl bg-elan-ink px-5 text-sm font-semibold text-elan-ivory disabled:opacity-50">
                {loading ? 'Updating…' : 'Update password'}
              </button>
            </form>
          )}
          {loading && action === 'verify-email' && <p role="status" className="mt-5 text-sm text-elan-muted">Verifying your email…</p>}
          {error && <p role="alert" className="mt-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>}
          {message && <p role="status" className="mt-5 rounded-xl border border-[#CBD8CA] bg-[#F2F4EF] p-4 text-sm text-elan-sage">{message}</p>}
          <Link to="/account" className="mt-6 inline-block text-sm font-semibold text-elan-sage underline">Continue to account</Link>
        </section>
      </Container>
    </div>
  );
}
