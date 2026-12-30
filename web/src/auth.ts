import type { AccountInfo } from "@azure/msal-browser";
import { messages } from "../../shared/i18n";

type Session = {
  name: string;
  headers(): Promise<Record<string, string>>;
  logout(): Promise<void>;
  expire?(): void;
};

type ClientAuth = { current: Session | null; login(): Promise<void>; redirectFailed: boolean };
type ApiConfig = { strategy: "entra"; tenantId: string; authority?: string; clientId: string; chatScope: string };

export class SessionExpired extends Error {}
export class LoginError extends Error {}

async function entraAuth(config: ApiConfig): Promise<ClientAuth> {
  const { PublicClientApplication, BrowserCacheLocation, InteractionRequiredAuthError } = await import("@azure/msal-browser");
  const app = new PublicClientApplication({
    auth: {
      clientId: config.clientId,
      authority: config.authority ?? `https://login.microsoftonline.com/${config.tenantId}`,
      ...(config.authority?.includes(".ciamlogin.com") && {
        knownAuthorities: [new URL(config.authority).hostname],
      }),
      redirectUri: `${window.location.origin}/redirect.html`,
      postLogoutRedirectUri: `${window.location.origin}/`,
    },
    cache: { cacheLocation: BrowserCacheLocation.SessionStorage },
  });
  const scopes = [config.chatScope];
  await app.initialize();
  let redirectFailed = false;
  const result = await app.handleRedirectPromise().catch(() => {
    redirectFailed = true;
    return null;
  });
  const current = result?.account ?? app.getActiveAccount();

  function session(account: AccountInfo): Session {
    app.setActiveAccount(account);
    return {
      name: account.name || account.username,
      expire() { app.setActiveAccount(null); },
      async headers() {
        try {
          const token = await app.acquireTokenSilent({ account, scopes });
          return { Authorization: `Bearer ${token.accessToken}` };
        } catch (error) {
          if (error instanceof InteractionRequiredAuthError) throw new SessionExpired();
          throw error;
        }
      },
      async logout() {
        try {
          await app.logoutRedirect({ account });
        } catch {
          await app.clearCache({ account }).catch(() => undefined);
          app.setActiveAccount(null);
          throw new LoginError(messages.clientErrors.entraSignOut);
        }
      },
    };
  }

  return {
    current: current ? session(current) : null,
    redirectFailed,
    async login() {
      await app.loginRedirect({ scopes, prompt: "select_account" });
    },
  };
}

export async function initializeAuth() {
  const response = await fetch("/api/config", { cache: "no-store", redirect: "error" });
  if (!response.ok) throw new Error();
  const config = await response.json() as ApiConfig;
  if (config.strategy === "entra" && config.tenantId && config.clientId && config.chatScope) return entraAuth(config);
  throw new Error();
}
