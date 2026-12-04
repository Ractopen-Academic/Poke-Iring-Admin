import "server-only";
import { cert, getApp, getApps, initializeApp, type App } from "firebase-admin/app";
import type { Auth } from "firebase-admin/auth";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

function formatPrivateKey(key?: string): string | undefined {
  if (!key) return undefined;
  let formatted = key.trim();
  // Strip enclosing quotes if present from dotenv / Vercel UI copy-paste
  if (
    (formatted.startsWith('"') && formatted.endsWith('"')) ||
    (formatted.startsWith("'") && formatted.endsWith("'"))
  ) {
    formatted = formatted.slice(1, -1);
  }
  return formatted.replace(/\\\\n/g, "\n").replace(/\\n/g, "\n");
}

function parseServiceAccountJson(): {
  projectId?: string;
  clientEmail?: string;
  privateKey?: string;
} | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  try {
    const jsonText = raw.startsWith("{")
      ? raw
      : Buffer.from(raw, "base64").toString("utf8");
    const parsed = JSON.parse(jsonText) as {
      project_id?: string;
      client_email?: string;
      private_key?: string;
    };
    if (parsed.project_id && parsed.client_email && parsed.private_key) {
      return {
        projectId: parsed.project_id,
        clientEmail: parsed.client_email,
        privateKey: formatPrivateKey(parsed.private_key),
      };
    }
  } catch (err) {
    console.error("Failed to parse FIREBASE_SERVICE_ACCOUNT_JSON:", err);
  }
  return null;
}

export function getMissingFirebaseAdminVars(): string[] {
  if (parseServiceAccountJson()) return [];
  if (process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.K_SERVICE) {
    return [];
  }
  const missing: string[] = [];
  if (!process.env.FIREBASE_ADMIN_PROJECT_ID?.trim()) {
    missing.push("FIREBASE_ADMIN_PROJECT_ID");
  }
  if (!process.env.FIREBASE_ADMIN_CLIENT_EMAIL?.trim()) {
    missing.push("FIREBASE_ADMIN_CLIENT_EMAIL");
  }
  if (!process.env.FIREBASE_ADMIN_PRIVATE_KEY?.trim()) {
    missing.push("FIREBASE_ADMIN_PRIVATE_KEY");
  }
  return missing;
}

export function isFirebaseAdminConfigured(): boolean {
  return getMissingFirebaseAdminVars().length === 0;
}

function initializeFirebaseAdmin(): App | null {
  try {
    const existingApps = getApps();
    if (existingApps.length > 0) {
      return getApp();
    }

    const jsonCreds = parseServiceAccountJson();
    const projectId =
      jsonCreds?.projectId || process.env.FIREBASE_ADMIN_PROJECT_ID?.trim();
    const clientEmail =
      jsonCreds?.clientEmail || process.env.FIREBASE_ADMIN_CLIENT_EMAIL?.trim();
    const privateKey =
      jsonCreds?.privateKey ||
      formatPrivateKey(process.env.FIREBASE_ADMIN_PRIVATE_KEY);
    const storageBucket =
      process.env.FIREBASE_STORAGE_BUCKET ||
      process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET ||
      (projectId ? `${projectId}.firebasestorage.app` : undefined);

    if (projectId && clientEmail && privateKey) {
      return initializeApp({
        credential: cert({
          projectId,
          clientEmail,
          privateKey,
        }),
        ...(storageBucket ? { storageBucket } : {}),
      });
    }

    // If in cloud environment with default credentials
    if (process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.K_SERVICE) {
      return initializeApp(storageBucket ? { storageBucket } : undefined);
    }

    return null;
  } catch (error) {
    console.error("Firebase Admin initialization error:", error);
    return null;
  }
}

let appInstance: App | null = null;
function getOrInitAdminApp(): App | null {
  if (appInstance) return appInstance;
  try {
    appInstance = initializeFirebaseAdmin();
  } catch (err) {
    console.error("Failed to execute initializeFirebaseAdmin:", err);
    appInstance = null;
  }
  return appInstance;
}

getOrInitAdminApp();

export const adminApp = appInstance;
export async function getAdminAuth(): Promise<Auth | null> {
  const app = getOrInitAdminApp();
  if (!app) return null;
  try {
    const { getAuth } = await import("firebase-admin/auth");
    return getAuth(app);
  } catch (error) {
    console.error("Failed to load firebase-admin/auth:", error);
    return null;
  }
}
export const adminDb = appInstance
  ? getFirestore(appInstance)
  : (null as unknown as Firestore);

export async function getStorageUploadContext(): Promise<{
  bucketName: string;
  accessToken: string;
} | null> {
  if (!appInstance || !appInstance.options.credential) {
    return null;
  }

  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID;
  const bucketName =
    process.env.FIREBASE_STORAGE_BUCKET ||
    process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET ||
    (projectId ? `${projectId}.firebasestorage.app` : "");

  if (!bucketName) {
    return null;
  }

  const tokenResult = await appInstance.options.credential.getAccessToken();
  if (!tokenResult?.access_token) {
    return null;
  }

  return {
    bucketName,
    accessToken: tokenResult.access_token,
  };
}
