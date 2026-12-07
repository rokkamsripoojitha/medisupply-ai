import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { api, getStoredToken, setStoredToken } from "../api/client";
import type { AuthUser } from "../types";

interface AuthContextValue {
  user: AuthUser | null;
  loadingAuth: boolean;
  loginModalOpen: boolean;
  openLoginModal: () => void;
  closeLoginModal: () => void;
  login: (identifier: string, password: string) => Promise<AuthUser>;
  logout: () => void;
  canMutateFacility: (facilityId?: number | null) => boolean;
  canManageCatalog: boolean;
  isNetworkAdmin: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loadingAuth, setLoadingAuth] = useState(true);
  const [loginModalOpen, setLoginModalOpen] = useState(false);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setLoadingAuth(false);
      return;
    }
    api
      .me()
      .then((u) => setUser(u))
      .catch(() => {
        setStoredToken(null);
        setUser(null);
      })
      .finally(() => setLoadingAuth(false));
  }, []);

  const login = useCallback(async (identifier: string, password: string) => {
    const res = await api.login(identifier, password);
    setStoredToken(res.access_token);
    setUser(res.user);
    setLoginModalOpen(false);
    return res.user;
  }, []);

  const logout = useCallback(() => {
    setStoredToken(null);
    setUser(null);
  }, []);

  const canMutateFacility = useCallback(
    (facilityId?: number | null) => {
      if (!user) return false;
      if (user.role === "network_admin") return true;
      if (user.role === "hospital_admin" || user.role === "inventory_manager") {
        if (facilityId === undefined || facilityId === null) return true;
        return user.facility_id === facilityId;
      }
      return false;
    },
    [user]
  );

  const canManageCatalog = Boolean(
    user && (user.role === "network_admin" || user.role === "hospital_admin")
  );
  const isNetworkAdmin = Boolean(user && user.role === "network_admin");

  return (
    <AuthContext.Provider
      value={{
        user,
        loadingAuth,
        loginModalOpen,
        openLoginModal: () => setLoginModalOpen(true),
        closeLoginModal: () => setLoginModalOpen(false),
        login,
        logout,
        canMutateFacility,
        canManageCatalog,
        isNetworkAdmin,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
