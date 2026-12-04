import "server-only";
import { cookies } from "next/headers";
import { getAdminAuth, isFirebaseAdminConfigured } from "@/lib/firebase/admin";

export const ADMIN_SESSION_COOKIE = "admin_session";

export interface AdminUser {
  uid: string;
  email: string;
  name?: string;
}

export interface AuthVerificationResult {
  ok: boolean;
  user?: AdminUser;
  error?: string;
}

export function isAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  return (
    normalized.endsWith("@iring.ph") ||
    normalized === "admin@pokeiring.app" ||
    normalized.endsWith("@admin.pokeiring.com")
  );
}

export function isPreVerifiedAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  return (
    normalized === "admin@iring.ph" ||
    normalized === "admin@pokeiring.app" ||
    normalized.endsWith("@iring.ph")
  );
}

export async function verifyAdminSession(): Promise<AuthVerificationResult> {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(ADMIN_SESSION_COOKIE)?.value;
  const isProduction = process.env.NODE_ENV === "production";

  if (!sessionCookie) {
    // Allow local dev fallback ONLY outside production when Firebase Admin is unconfigured
    if (!isProduction && !isFirebaseAdminConfigured()) {
      return {
        ok: true,
        user: {
          uid: "dev-admin-uid",
          email: "admin@pokeiring.app",
          name: "Local Dev Admin",
        },
      };
    }
    return { ok: false, error: "Authentication required. Please log in." };
  }

  const adminAuth = await getAdminAuth();
  if (!isFirebaseAdminConfigured() || !adminAuth) {
    if (!isProduction) {
      return {
        ok: true,
        user: {
          uid: "dev-admin-uid",
          email: "admin@pokeiring.app",
          name: "Local Dev Admin",
        },
      };
    }
    return {
      ok: false,
      error: "Server authentication is not configured.",
    };
  }

  try {
    const decoded = await adminAuth.verifySessionCookie(sessionCookie, true);
    const email = decoded.email || "";

    const hasAdminClaim = Boolean(
      decoded.admin === true || decoded.role === "admin"
    );
    const hasVerifiedAdminEmail =
      isAdminEmail(email) &&
      (Boolean(decoded.email_verified) || isPreVerifiedAdminEmail(email));

    if (!hasAdminClaim && !hasVerifiedAdminEmail) {
      return {
        ok: false,
        error:
          "Forbidden: Account lacks verified administrative privileges (@iring.ph or admin@pokeiring.app).",
      };
    }

    return {
      ok: true,
      user: {
        uid: decoded.uid,
        email,
        name: decoded.name,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Invalid or expired session.",
    };
  }
}
