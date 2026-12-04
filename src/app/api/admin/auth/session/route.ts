import { NextResponse } from "next/server";
import {
  getAdminAuth,
  getFirebaseAdminDiagnostics,
  getFirebaseAdminInitError,
  getMissingFirebaseAdminVars,
  isFirebaseAdminConfigured,
} from "@/lib/firebase/admin";
import {
  ADMIN_SESSION_COOKIE,
  isAdminEmail,
  isPreVerifiedAdminEmail,
} from "@/lib/security/auth-guard";

const SESSION_DURATION_MS = 1000 * 60 * 60 * 24 * 5; // 5 days

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { idToken?: unknown };
    const idToken = typeof body.idToken === "string" ? body.idToken.trim() : "";

    if (!idToken) {
      return NextResponse.json(
        { error: "Missing Firebase ID token." },
        { status: 400 }
      );
    }

    const adminAuth = await getAdminAuth();
    if (!isFirebaseAdminConfigured() || !adminAuth) {
      const missing = getMissingFirebaseAdminVars();
      const initErr = getFirebaseAdminInitError();
      const diag = getFirebaseAdminDiagnostics();
      const diagNote = `[commit=${diag.commitSha ?? "local"}, pkLen=${diag.pkLength}, hasBegin=${diag.hasBeginHeader}, hasEnd=${diag.hasEndFooter}]`;
      const hint =
        missing.length > 0
          ? ` Missing environment variables: ${missing.join(", ")}.`
          : initErr
            ? ` Firebase Admin init error: ${initErr} ${diagNote}`
            : ` Check FIREBASE_ADMIN_PRIVATE_KEY formatting on the server. ${diagNote}`;
      return NextResponse.json(
        { error: `Firebase Admin SDK is not configured on the server.${hint}` },
        { status: 503 }
      );
    }

    const decoded = await adminAuth.verifyIdToken(idToken, true);
    const hasAdminClaim = Boolean(
      decoded.admin === true || decoded.role === "admin"
    );
    const hasVerifiedAdminEmail =
      isAdminEmail(decoded.email) &&
      (Boolean(decoded.email_verified) ||
        isPreVerifiedAdminEmail(decoded.email));
    if (!hasAdminClaim && !hasVerifiedAdminEmail) {
      return NextResponse.json(
        {
          error:
            "Forbidden: Account lacks verified administrative privileges (@iring.ph or admin@pokeiring.app).",
        },
        { status: 403 }
      );
    }

    const sessionCookie = await adminAuth.createSessionCookie(idToken, {
      expiresIn: SESSION_DURATION_MS,
    });

    const response = NextResponse.json({ ok: true });
    response.cookies.set(ADMIN_SESSION_COOKIE, sessionCookie, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: Math.floor(SESSION_DURATION_MS / 1000),
      path: "/",
    });
    return response;
  } catch (error) {
    console.error("Admin session creation failed", error);
    const errCode =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { code?: unknown }).code ?? "")
        : "";
    const errMsg = error instanceof Error ? error.message : String(error);
    const adminProj = process.env.FIREBASE_ADMIN_PROJECT_ID?.trim() || "unset";
    const pubProj =
      process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() || "unset";
    return NextResponse.json(
      {
        error: `Authentication failed. Invalid or expired token. [${errCode || "err"}: ${errMsg}] (adminProject=${adminProj}, clientProject=${pubProj})`,
      },
      { status: 401 }
    );
  }
}

export async function DELETE() {
  const response = NextResponse.json({ ok: true });
  response.cookies.delete(ADMIN_SESSION_COOKIE);
  return response;
}
