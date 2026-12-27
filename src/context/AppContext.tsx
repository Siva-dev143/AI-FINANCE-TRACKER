import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, logOut, signInWithGoogle } from '../lib/firebase.ts';
import { api } from '../services/api.ts';
import type { DateRange, UserProfile } from '../types/finance.ts';
import {
  formatRangeLabel,
  getCurrentMonth,
  getMonthStartISO,
  getTodayISO,
} from '../shared/financeConstants.ts';

export interface ToastMessage {
  id: number;
  type: 'success' | 'error' | 'info';
  message: string;
}

interface AppContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  authLoading: boolean;
  selectedMonth: string;
  setSelectedMonth: (m: string) => void;
  dateRange: DateRange;
  setDateRange: (range: DateRange) => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  currency: 'INR' | 'USD' | 'EUR' | 'GBP';
  refreshProfile: () => Promise<void>;
  signIn: (rememberMe?: boolean) => Promise<void>;
  signOutUser: () => Promise<void>;
  toasts: ToastMessage[];
  notify: (type: ToastMessage['type'], message: string) => void;
  dismissToast: (id: number) => void;
  dataVersion: number;
  bumpDataVersion: () => void;
  quickAddOpen: boolean;
  setQuickAddOpen: (open: boolean) => void;
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [selectedMonth, setSelectedMonth] = useState<string>(getCurrentMonth());
  const [dateRange, setDateRangeState] = useState<DateRange>(() => {
    const startDate = getMonthStartISO();
    const endDate = getTodayISO();
    return {
      startDate,
      endDate,
      label: formatRangeLabel(startDate, endDate),
    };
  });

  const setDateRange = useCallback((range: DateRange) => {
    setDateRangeState(range);
    if (range.endDate && /^\d{4}-\d{2}-\d{2}$/.test(range.endDate)) {
      setSelectedMonth(range.endDate.slice(0, 7));
    } else if (range.startDate && /^\d{4}-\d{2}-\d{2}$/.test(range.startDate)) {
      setSelectedMonth(range.startDate.slice(0, 7));
    } else {
      setSelectedMonth(getCurrentMonth());
    }
  }, []);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem('finwise_theme');
      if (saved === 'dark' || saved === 'light') return saved;
    }
    return 'light';
  });
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [dataVersion, setDataVersion] = useState(0);
  const [quickAddOpen, setQuickAddOpen] = useState(false);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (type: ToastMessage['type'], message: string) => {
      const id = Date.now() + Math.floor(Math.random() * 1000);
      setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
    },
    [],
  );

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    window.localStorage.setItem('finwise_theme', theme);
  }, [theme]);

  const refreshProfile = useCallback(async () => {
    if (!auth.currentUser) {
      setProfile(null);
      return;
    }
    try {
      const { user } = await api.getProfile();
      setProfile(user);
      if (user.themePreference === 'dark' || user.themePreference === 'light') {
        setTheme(user.themePreference);
      }
    } catch (err) {
      console.error('Failed to load profile:', err);
      notify('error', err instanceof Error ? err.message : 'Unable to load profile');
    }
  }, [notify]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        await refreshProfile();
      } else {
        setProfile(null);
      }
      setAuthLoading(false);
    });
    return () => unsub();
  }, [refreshProfile]);

  const signIn = useCallback(
    async (rememberMe = true) => {
      try {
        await signInWithGoogle(rememberMe);
        notify('success', 'Signed in to FinWise AI.');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Sign-in cancelled.';
        if (!msg.includes('popup-closed-by-user')) {
          notify('error', msg);
        }
        throw err;
      }
    },
    [notify],
  );

  const signOutUser = useCallback(async () => {
    try {
      await logOut();
      setProfile(null);
      notify('info', 'Signed out.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to sign out');
    }
  }, [notify]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === 'light' ? 'dark' : 'light';
      if (auth.currentUser) {
        api.updateProfile({ themePreference: next }).catch(() => undefined);
      }
      return next;
    });
  }, []);

  const bumpDataVersion = useCallback(() => {
    setDataVersion((v) => v + 1);
  }, []);

  const currency = profile?.currency ?? 'INR';

  return (
    <AppContext.Provider
      value={{
        firebaseUser,
        profile,
        authLoading,
        selectedMonth,
        setSelectedMonth,
        dateRange,
        setDateRange,
        theme,
        toggleTheme,
        currency,
        refreshProfile,
        signIn,
        signOutUser,
        toasts,
        notify,
        dismissToast,
        dataVersion,
        bumpDataVersion,
        quickAddOpen,
        setQuickAddOpen,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
