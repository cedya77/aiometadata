// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import React, { createContext, useContext, useState, useEffect } from 'react';

export interface AuthSession {
  accountId: string;
  username: string;
  email: string | null;
  permissions: string[];
}

const DEFAULT_LOG_VIEWER_MAX_ENTRIES = 10000;

interface AdminContextType {
  isAdmin: boolean;
  isGuest: boolean;
  adminKey: string | null;
  /** Set when signed in through the identity provider. */
  session: AuthSession | null;
  /** Signed in with the admin key; the browser holds a session cookie, not the key. */
  keySession: boolean;
  ssoEnabled: boolean;
  signOut: () => Promise<void>;
  /** Signs out every device signed in with the admin key, this one included. */
  signOutEverywhere: () => Promise<boolean>;
  login: (key: string, remember?: boolean) => Promise<boolean>;
  loginAsGuest: () => void;
  logout: () => void;
  isLoading: boolean;
  adminKeyConfigured: boolean;  // Indicates if ADMIN_KEY is set on server
  logViewerMaxEntries: number;  // Most log entries the viewer keeps in the browser
  guestModeEnabled: boolean;    // Indicates if guest mode is available
  jellyfinEnabled: boolean;     // The Jellyfin server is switched on for this instance
}

export const AdminContext = createContext<AdminContextType | undefined>(undefined);

const ADMIN_KEY_STORAGE = 'admin-key';
const ADMIN_SESSION_STORAGE = 'admin-session';
const GUEST_SESSION_STORAGE = 'guest-session';
const SESSION_ENDPOINT = '/api/dashboard/auth/session';

function readGuest(): boolean {
  try {
    return localStorage.getItem(GUEST_SESSION_STORAGE) === 'true' || sessionStorage.getItem(GUEST_SESSION_STORAGE) === 'true';
  } catch {
    return false;
  }
}

function writeGuest(on: boolean): void {
  try {
    if (on) localStorage.setItem(GUEST_SESSION_STORAGE, 'true');
    else localStorage.removeItem(GUEST_SESSION_STORAGE);
    sessionStorage.removeItem(GUEST_SESSION_STORAGE);
  } catch {
    // storage may be unavailable
  }
}

/** Opens a cookie session for the key; whether the server took it, and whether it has a key at all. */
async function openSession(key: string, remember: boolean): Promise<{ ok: boolean; configured: boolean }> {
  const response = await fetch(SESSION_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key, remember }),
  });
  if (response.ok) return { ok: true, configured: true };
  const body = await response.json().catch(() => null);
  return { ok: false, configured: !String(body?.message || '').includes('ADMIN_KEY environment variable must be configured') };
}


export function AdminProvider({ children }: { children: React.ReactNode }) {
  const [isAdmin, setIsAdmin] = useState(false);
  const [isGuest, setIsGuest] = useState(false);
  const [adminKey, setAdminKey] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [adminKeyConfigured, setAdminKeyConfigured] = useState(true);  // Assume configured until proven otherwise
  const [guestModeEnabled, setGuestModeEnabled] = useState(false);     // Guest mode disabled by default
  const [logViewerMaxEntries, setLogViewerMaxEntries] = useState(DEFAULT_LOG_VIEWER_MAX_ENTRIES);
  const [jellyfinEnabled, setJellyfinEnabled] = useState(false);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [keySession, setKeySession] = useState(false);
  const [ssoEnabled, setSsoEnabled] = useState(false);

  // Fetch dashboard config to determine guest mode availability
  const fetchDashboardConfig = async (): Promise<{ guestModeEnabled: boolean; adminKeyConfigured: boolean; logViewerMaxEntries: number; jellyfinEnabled: boolean }> => {
    try {
      const response = await fetch('/api/dashboard/config', {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json'
        }
      });
      
      if (response.ok) {
        const data = await response.json();
        return {
          guestModeEnabled: data.guestModeEnabled ?? false,
          adminKeyConfigured: data.adminKeyConfigured ?? true,
          logViewerMaxEntries: Number(data.logViewerMaxEntries) > 0
            ? Number(data.logViewerMaxEntries)
            : DEFAULT_LOG_VIEWER_MAX_ENTRIES,
          jellyfinEnabled: data.jellyfinEnabled === true
        };
      }
      
      // If config endpoint fails, fall back to defaults
      return { guestModeEnabled: false, adminKeyConfigured: true, logViewerMaxEntries: DEFAULT_LOG_VIEWER_MAX_ENTRIES, jellyfinEnabled: false };
    } catch (error) {
      console.error('Error fetching dashboard config:', error);
      return { guestModeEnabled: false, adminKeyConfigured: true, logViewerMaxEntries: DEFAULT_LOG_VIEWER_MAX_ENTRIES, jellyfinEnabled: false };
    }
  };

  const fetchAuthState = async (): Promise<{ ssoEnabled: boolean; session: AuthSession | null }> => {
    try {
      const statusResponse = await fetch('/api/auth/status');
      const status = statusResponse.ok ? await statusResponse.json() : {};
      if (!status.signedIn) {
        return { ssoEnabled: Boolean(status.oidcEnabled), session: null };
      }
      const sessionResponse = await fetch('/api/auth/session');
      if (!sessionResponse.ok) {
        return { ssoEnabled: Boolean(status.oidcEnabled), session: null };
      }
      return { ssoEnabled: Boolean(status.oidcEnabled), session: await sessionResponse.json() };
    } catch {
      return { ssoEnabled: false, session: null };
    }
  };

  /** Whether the key check answered for a signed-in cookie, and whether the server has a key to sign in with. */
  const readKeyCheck = async (): Promise<{ signedIn: boolean; configured: boolean }> => {
    try {
      const response = await fetch('/api/dashboard/auth/check');
      if (response.ok) return { signedIn: true, configured: true };
      const data = await response.json().catch(() => null);
      return { signedIn: false, configured: !String(data?.message || '').includes('ADMIN_KEY environment variable must be configured') };
    } catch {
      return { signedIn: false, configured: true };
    }
  };

  // Check for existing admin session on mount
  useEffect(() => {
    const checkExistingSession = async () => {
      try {
        // First fetch dashboard config to determine guest mode availability
        const config = await fetchDashboardConfig();
        setGuestModeEnabled(config.guestModeEnabled);
        setAdminKeyConfigured(config.adminKeyConfigured);
        setLogViewerMaxEntries(config.logViewerMaxEntries);
        setJellyfinEnabled(config.jellyfinEnabled);

        // A provider session outranks a pasted key, and carries its own
        // permissions, so it is checked before anything is restored.
        const auth = await fetchAuthState();
        setSsoEnabled(auth.ssoEnabled);
        if (auth.session) {
          setSession(auth.session);
          setIsAdmin(auth.session.permissions.includes('admin'));
          setIsGuest(false);
          setIsLoading(false);
          return;
        }

        // A key sign-in lives in an HttpOnly cookie, so the server is asked whether it still holds.
        const keyCheck = await readKeyCheck();
        if (keyCheck.signedIn) {
          setKeySession(true);
          setIsAdmin(true);
          setIsGuest(false);
          setAdminKey(null);
          setIsLoading(false);
          return;
        }

        // A key kept in this tab by an earlier version is traded for a cookie session and dropped.
        const legacyKey = sessionStorage.getItem(ADMIN_KEY_STORAGE);
        sessionStorage.removeItem(ADMIN_KEY_STORAGE);
        sessionStorage.removeItem(ADMIN_SESSION_STORAGE);
        if (legacyKey && (await openSession(legacyKey, false).catch(() => ({ ok: false }))).ok) {
          setKeySession(true);
          setIsAdmin(true);
          setIsGuest(false);
          setIsLoading(false);
          return;
        }

        // Check for existing guest session
        if (readGuest() && config.guestModeEnabled) {
          // Restore guest session
          setIsGuest(true);
          setIsAdmin(false);
          setAdminKey(null);
          setIsLoading(false);
          return;
        }

        if (!keyCheck.configured) setAdminKeyConfigured(false);
      } catch (error) {
        console.error('Error checking admin session:', error);
        // Clear any invalid session data
        sessionStorage.removeItem(ADMIN_KEY_STORAGE);
        sessionStorage.removeItem(ADMIN_SESSION_STORAGE);
        writeGuest(false);
      } finally {
        setIsLoading(false);
      }
    };

    checkExistingSession();
  }, []);

  const login = async (key: string, remember = true): Promise<boolean> => {
    try {
      setIsLoading(true);
      const { ok, configured } = await openSession(key, remember);
      if (!configured) {
        setAdminKeyConfigured(false);
        return false;
      }
      if (!ok) return false;
      setKeySession(true);
      setIsAdmin(true);
      setIsGuest(false);
      setAdminKey(null);
      writeGuest(false);
      return true;
    } catch (error) {
      console.error('Error during admin login:', error);
      return false;
    } finally {
      setIsLoading(false);
    }
  };

  const logout = () => {
    if (keySession) void fetch(SESSION_ENDPOINT, { method: 'DELETE' }).catch(() => undefined);
    setKeySession(false);
    setAdminKey(null);
    setIsAdmin(false);
    setIsGuest(false);
    sessionStorage.removeItem(ADMIN_KEY_STORAGE);
    sessionStorage.removeItem(ADMIN_SESSION_STORAGE);
    writeGuest(false);
  };

  const signOutEverywhere = async (): Promise<boolean> => {
    const response = await fetch('/api/dashboard/auth/sessions/close-all', { method: 'POST' }).catch(() => null);
    if (!response?.ok) return false;
    setKeySession(false);
    setAdminKey(null);
    setIsAdmin(false);
    setIsGuest(false);
    return true;
  };

  const loginAsGuest = () => {
    // Only allow guest login if guest mode is enabled
    if (!guestModeEnabled) {
      return;
    }
    
    setIsGuest(true);
    setIsAdmin(false);
    setAdminKey(null);
    writeGuest(true);
  };

  const signOut = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // The cookie is cleared server side; nothing useful to do here.
    }
    setSession(null);
    setIsAdmin(false);
    setIsGuest(false);
  };

  const value: AdminContextType = {
    isAdmin,
    isGuest,
    adminKey,
    session,
    keySession,
    ssoEnabled,
    signOut,
    signOutEverywhere,
    login,
    loginAsGuest,
    logout,
    isLoading,
    adminKeyConfigured,
    guestModeEnabled,
    logViewerMaxEntries,
    jellyfinEnabled
  };

  return (
    <AdminContext.Provider value={value}>
      {children}
    </AdminContext.Provider>
  );
}

export function useAdmin() {
  const context = useContext(AdminContext);
  if (context === undefined) {
    throw new Error('useAdmin must be used within an AdminProvider');
  }
  return context;
}
