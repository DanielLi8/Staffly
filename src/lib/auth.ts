import type { NextAuthOptions, Session } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { db } from "./db";
import { getServerSession } from "next-auth";
import type { Role } from "@prisma/client";
import type { Actor } from "./authz";
import { portalAccepts } from "./roles/access-role";
import { loginThrottle } from "./login-throttle";

// Fail fast with an actionable message. Left to NextAuth's own handling, a
// missing/empty secret doesn't crash - it silently auto-derives a dev secret
// that differs between the API route bundle and the page bundle in the App
// Router, so a login appears to succeed and then silently fails to survive
// the first navigation (bounced back to /login, no error). Never rely on
// that fallback here.
if (!process.env.NEXTAUTH_SECRET) {
  throw new Error(
    "NEXTAUTH_SECRET is not set. Generate one with `openssl rand -base64 32` and set it in .env - see .env.example."
  );
}

export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
        portalRole: { label: "Portal role", type: "text" },
        remember: { label: "Remember", type: "text" },
      },
      async authorize(credentials, request) {
        if (!credentials?.email || !credentials?.password) return null;

        const forwardedFor = request.headers?.["x-forwarded-for"]?.split(",")[0]?.trim();
        const key = `${forwardedFor || "unknown"}:${credentials.email.toLowerCase()}`;
        if (!loginThrottle.isAllowed(key)) return null;

        const user = await db.user.findUnique({
          where: { email: credentials.email },
        });
        if (!user) {
          loginThrottle.recordFailure(key);
          return null;
        }

        // An admin-added account has no password until its set-password
        // invite is used: refused like a wrong password.
        const isValid = user.password ? await bcrypt.compare(credentials.password, user.password) : false;
        if (!isValid) {
          loginThrottle.recordFailure(key);
          return null;
        }

        const portal = credentials.portalRole;
        if (portal && !portalAccepts(portal, user.role)) {
          loginThrottle.recordFailure(key);
          return null;
        }

        // Same generic failure as a wrong password: never confirm to a
        // stranger that an account exists but is deactivated.
        if (user.deactivatedAt) {
          loginThrottle.recordFailure(key);
          return null;
        }

        loginThrottle.reset(key);

        return {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          remember: credentials.remember === "true",
        };
      },
    }),
  ],
  session: {
    strategy: "jwt",
    maxAge: 30 * 24 * 60 * 60,
  },
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.role = (user as { role: Role }).role;
        const remember = (user as { remember?: boolean }).remember === true;
        token.exp = Math.floor(Date.now() / 1000) + (remember ? 30 : 2) * 24 * 60 * 60;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.id as string;
        session.user.role = token.role as Role;
      }
      return session;
    },
  },
  pages: {
    signIn: "/login",
  },
  secret: process.env.NEXTAUTH_SECRET,
};

/**
 * Whether the account behind a session may still use the app. Sessions are
 * stateless JWTs that live for days, so deactivating someone would otherwise
 * leave them signed in until theirs expired. One primary-key read.
 */
async function accountIsActive(userId: string): Promise<boolean> {
  const user = await db.user.findUnique({ where: { id: userId }, select: { deactivatedAt: true } });
  return user !== null && user.deactivatedAt === null;
}

/**
 * The signed-in session, or null. A session whose account has since been
 * deactivated (or deleted) counts as signed out everywhere: pages redirect to
 * /login and server actions refuse it, on their very next request.
 */
export async function getSession(): Promise<Session | null> {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return session;
  return (await accountIsActive(session.user.id)) ? session : null;
}

/** Require a signed-in user, holding one of `roles` when any are given. */
export async function requireAuth(...roles: Role[]): Promise<Session> {
  const session = await getSession();
  if (!session?.user) {
    throw new Error("UNAUTHORIZED");
  }
  if (roles.length > 0 && !roles.includes(session.user.role)) {
    throw new Error("FORBIDDEN");
  }
  return session;
}

/** Build the typed {@link Actor} used by the authorization layer from a session. */
export function actorFromSession(session: Session): Actor {
  return {
    id: session.user.id,
    role: session.user.role,
  };
}

/** Require a signed-in user (optionally holding one of `roles`) and return them as an {@link Actor}. */
export async function requireActor(...roles: Role[]): Promise<Actor> {
  const session = await requireAuth(...roles);
  return actorFromSession(session);
}
