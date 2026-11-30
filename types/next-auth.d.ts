import { type DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      workspaceId: string;
      signedInAt: number;
    } & DefaultSession["user"];
  }

  interface User {
    workspaceId: string;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    workspaceId?: string;
    signedInAt?: number;
  }
}
