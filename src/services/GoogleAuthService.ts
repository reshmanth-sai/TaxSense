import { SessionService } from './SessionService';

type CredentialCallback = (credential: string) => void;
type ErrorCallback = (err: Error) => void;

export class GoogleAuthService {
  private static isScriptLoaded = false;
  private static scriptPromise: Promise<void> | null = null;
  private static initializedClientId: string | null = null;
  private static activeNonceExpiresAtMs = 0;
  private static credentialHandler: CredentialCallback | null = null;
  private static errorHandler: ErrorCallback | null = null;

  /**
   * Loads the Google Identity Services SDK script once.
   */
  static loadScript(): Promise<void> {
    if (this.scriptPromise) {
      return this.scriptPromise;
    }

    this.scriptPromise = new Promise<void>((resolve, reject) => {
      if (typeof window === 'undefined') {
        resolve();
        return;
      }

      if (
        this.isScriptLoaded ||
        document.getElementById('google-gsi-client') ||
        (window as any).google?.accounts?.id
      ) {
        this.isScriptLoaded = true;
        resolve();
        return;
      }

      const script = document.createElement('script');
      script.id = 'google-gsi-client';
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;

      script.onload = () => {
        let checks = 0;
        const checkInterval = setInterval(() => {
          checks++;
          if ((window as any).google?.accounts?.id) {
            clearInterval(checkInterval);
            this.isScriptLoaded = true;
            resolve();
          } else if (checks > 50) {
            clearInterval(checkInterval);
            console.error('[GIS] Script loaded but google.accounts.id namespace missing');
            reject(new Error('Google Identity SDK failed to initialize.'));
          }
        }, 100);
      };

      script.onerror = (err) => {
        console.error('[GIS] Failed to load script');
        reject(err);
      };

      document.body.appendChild(script);
    });

    return this.scriptPromise;
  }

  private static async configureClientWithFreshNonce(clientId: string): Promise<void> {
    const google = (window as any).google;
    if (!google?.accounts?.id) {
      throw new Error('Google Identity Services ID namespace is unavailable.');
    }

    const { nonce, expiresAt } = await SessionService.fetchOidcNonce();
    google.accounts.id.initialize({
      client_id: clientId,
      nonce,
      callback: (response: { credential?: string }) => {
        if (response?.credential) {
          this.credentialHandler?.(response.credential);
        } else {
          this.errorHandler?.(new Error('No Google ID credential returned.'));
        }
      },
      auto_select: false,
      cancel_on_tap_outside: true,
      use_fedcm_for_prompt: true,
    });
    this.initializedClientId = clientId;
    const parsedExp = new Date(expiresAt).getTime();
    this.activeNonceExpiresAtMs = Number.isFinite(parsedExp) ? parsedExp : Date.now() + 9 * 60_000;
  }

  /**
   * Initializes GIS Sign-In With Google (OIDC ID Token flow) bound to a
   * server-issued single-use nonce for replay and Login-CSRF protection.
   */
  static async initializeIdClient(
    clientId: string,
    onCredential: CredentialCallback,
    onError?: ErrorCallback
  ): Promise<void> {
    this.credentialHandler = onCredential;
    this.errorHandler = onError ?? null;

    await this.loadScript();

    const needsFreshChallenge =
      this.initializedClientId !== clientId || Date.now() > this.activeNonceExpiresAtMs - 90_000;
    if (needsFreshChallenge) {
      await this.configureClientWithFreshNonce(clientId);
    }
  }

  /**
   * Mints a fresh server-issued nonce and re-binds GIS before retries or re-auth.
   */
  static async refreshChallenge(clientId: string): Promise<void> {
    if (!clientId || typeof window === 'undefined') return;
    await this.loadScript();
    await this.configureClientWithFreshNonce(clientId);
  }

  static async renderSignInButton(
    container: HTMLElement,
    clientId: string,
    theme: 'light' | 'dark' = 'dark'
  ): Promise<void> {
    await this.loadScript();
    const google = (window as any).google;
    if (!google?.accounts?.id) {
      throw new Error('Google Identity Services ID namespace is unavailable.');
    }

    container.innerHTML = '';
    google.accounts.id.renderButton(container, {
      type: 'standard',
      theme: theme === 'dark' ? 'filled_black' : 'outline',
      size: 'large',
      text: 'continue_with',
      shape: 'rectangular',
      width: Math.min(360, Math.max(240, container.clientWidth || 300)),
    });
  }

  /**
   * Triggers GIS One-Tap / FedCM credential prompt from secondary buttons.
   * Rejects with 'USE_SIGNIN_SCREEN' if the browser suppresses One-Tap so the
   * caller can navigate cleanly to `/start` where the GIS button is rendered.
   */
  static async promptSignIn(clientId: string): Promise<void> {
    await this.loadScript();
    const google = (window as any).google;
    if (!google?.accounts?.id) {
      throw new Error('Google Identity Services is unavailable.');
    }

    if (Date.now() > this.activeNonceExpiresAtMs - 90_000) {
      await this.configureClientWithFreshNonce(clientId);
    }

    return new Promise<void>((resolve, reject) => {
      if (this.initializedClientId !== clientId) {
        reject(new Error('USE_SIGNIN_SCREEN'));
        return;
      }

      google.accounts.id.prompt((notification: any) => {
        if (notification?.isNotDisplayed?.() || notification?.isSkippedMoment?.()) {
          reject(new Error('USE_SIGNIN_SCREEN'));
          return;
        }
        resolve();
      });
    });
  }

  static revokeSession(): void {
    this.activeNonceExpiresAtMs = 0;
    if (typeof window !== 'undefined' && (window as any).google?.accounts?.id) {
      try {
        (window as any).google.accounts.id.disableAutoSelect();
        (window as any).google.accounts.id.cancel();
      } catch {
        // Ignore GIS SDK cleanup errors
      }
    }
  }
}
