import { denied, queryMacKeychain } from './mac-keychain-query';
import type { MacOSKeychainAccount } from './mac-keychain-query';

export class MacKeychainProbe {
  private pending?: Promise<string | null>;
  private denied = false;
  private cached?: { value: string | null; until: number };
  private expiry?: NodeJS.Timeout;

  constructor(private readonly account: MacOSKeychainAccount) {}

  invalidate(): void {
    clearTimeout(this.expiry);
    this.pending = undefined;
    this.cached = undefined;
    this.denied = false;
  }

  read(): Promise<string | null> {
    if (this.denied) {
      return Promise.resolve(null);
    }
    if (this.cached && Date.now() < this.cached.until) {
      return Promise.resolve(this.cached.value);
    }
    if (this.pending) {
      return this.pending;
    }
    this.invalidate();
    const request = queryMacKeychain(this.account).then(
      (value) => {
        if (this.pending !== request) {
          return null;
        }
        this.pending = undefined;
        if (value === denied) {
          this.denied = true;
          return null;
        }
        this.cached = { value, until: Date.now() + 60_000 };
        this.expiry = setTimeout(() => this.invalidate(), 60_000);
        this.expiry.unref();
        return value;
      },
      (error: unknown) => {
        if (this.pending === request) {
          this.pending = undefined;
          throw error;
        }
        return null;
      },
    );
    this.pending = request;
    return request;
  }
}
