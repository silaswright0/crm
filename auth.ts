import { eq } from "drizzle-orm";
import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";

// Compared against when the email has no account, so a miss takes as long as a wrong password
// and response time does not reveal which emails have accounts. It matches no password.
const MISSING_USER_HASH = "$2b$10$H6iAH7E19/fDroV0uThMGuqmzF87zseM6QdqwYimpPNo23BbpH9ne";

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  logger: {
    error(error) {
      if (error instanceof CredentialsSignin) return;
      console.error(error);
    },
  },
  providers: [
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      authorize: async (credentials) => {
        const email = String(credentials?.email ?? "").trim().toLowerCase();
        const password = String(credentials?.password ?? "");
        if (!email || !password) return null;

        const [user] = await db.select().from(users).where(eq(users.email, email));
        const matches = await bcrypt.compare(password, user?.passwordHash ?? MISSING_USER_HASH);
        if (!user || !matches) return null;

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          workspaceId: user.workspaceId,
        };
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user?.workspaceId) {
        token.workspaceId = user.workspaceId;
        // When this sign-in happened. Kept as its own claim because Auth.js refreshes iat whenever it
        // re-issues the cookie; lib/session.ts compares it with users.password_changed_at.
        token.signedInAt = Date.now();
      }
      return token;
    },
    session({ session, token }) {
      if (session.user) {
        session.user.id = token.sub ?? "";
        session.user.workspaceId = typeof token.workspaceId === "string" ? token.workspaceId : "";
        session.user.signedInAt = typeof token.signedInAt === "number" ? token.signedInAt : 0;
      }
      return session;
    },
  },
});
