import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { apiRequest, ApiRequestError } from '../lib/api';

export interface AccountUser {
  id: string;
  name: string;
  email: string;
  role: 'customer' | 'admin';
  emailVerified?: boolean;
  requiresEmailVerification?: boolean;
  phone?: string;
  addresses?: AccountAddress[];
}

export interface AccountAddress {
  street: string;
  city: string;
  state: string;
  postalCode: string;
  isDefault: boolean;
}

interface AuthContextValue {
  user: AccountUser | null;
  isLoading: boolean;
  authError: string | null;
  shouldMergeGuestShopping: boolean;
  signIn: (email: string, password: string) => Promise<AccountUser>;
  signUp: (name: string, email: string, password: string) => Promise<AccountUser>;
  refreshUser: () => Promise<AccountUser>;
  updateProfile: (updates: { name?: string; phone?: string; addresses?: AccountAddress[] }) => Promise<void>;
  completeShoppingSync: () => void;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AccountUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [shouldMergeGuestShopping, setShouldMergeGuestShopping] = useState(false);
  const authRevision = useRef(0);
  const userRef = useRef(user);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    let active = true;
    const revision = authRevision.current;
    apiRequest<AccountUser>('/auth/me')
      .then((account) => {
        if (active && revision === authRevision.current) {
          setUser(account);
          setAuthError(null);
        }
      })
      .catch((error: unknown) => {
        if (active && revision === authRevision.current) {
          setUser(null);
          if (error instanceof ApiRequestError && error.status === 401) {
            setAuthError(null);
          } else {
            setAuthError(error instanceof Error ? `Account status could not be checked: ${error.message}` : 'Account status could not be checked.');
          }
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const account = await apiRequest<AccountUser>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    authRevision.current += 1;
    setAuthError(null);
    setShouldMergeGuestShopping(!user);
    setUser(account);
    return account;
  }, [user]);

  const signUp = useCallback(async (name: string, email: string, password: string) => {
    const account = await apiRequest<AccountUser>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name, email, password }),
    });
    authRevision.current += 1;
    setAuthError(null);
    setShouldMergeGuestShopping(!user);
    setUser(account.requiresEmailVerification ? null : account);
    return account;
  }, [user]);

  const refreshUser = useCallback(async () => {
    authRevision.current += 1;
    const revision = authRevision.current;
    setIsLoading(true);
    try {
      const account = await apiRequest<AccountUser>('/auth/me');
      if (revision === authRevision.current) {
        setAuthError(null);
        setShouldMergeGuestShopping(!userRef.current);
        setUser(account);
      }
      return account;
    } catch (error) {
      if (revision === authRevision.current) {
        setUser(null);
        setAuthError(error instanceof ApiRequestError && error.status === 401
          ? null
          : error instanceof Error ? `Account status could not be checked: ${error.message}` : 'Account status could not be checked.');
      }
      throw error;
    } finally {
      if (revision === authRevision.current) setIsLoading(false);
    }
  }, []);

  const signOut = useCallback(async () => {
    await apiRequest('/auth/logout', { method: 'POST' });
    authRevision.current += 1;
    setShouldMergeGuestShopping(false);
    setUser(null);
    setAuthError(null);
  }, []);

  const updateProfile = useCallback(async (updates: {
    name?: string;
    phone?: string;
    addresses?: AccountAddress[];
  }) => {
    const account = await apiRequest<AccountUser>('/auth/me', {
      method: 'PATCH',
      body: JSON.stringify(updates),
    });
    authRevision.current += 1;
    setAuthError(null);
    setUser(account);
  }, []);

  const completeShoppingSync = useCallback(() => {
    setShouldMergeGuestShopping(false);
  }, []);

  return (
    <AuthContext.Provider value={{
      user,
      isLoading,
      authError,
      shouldMergeGuestShopping,
      signIn,
      signUp,
      refreshUser,
      updateProfile,
      completeShoppingSync,
      signOut,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider.');
  return context;
}
