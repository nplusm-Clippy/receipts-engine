import type { SecretProviderPort } from "../ports/platform.js";

export class EnvSecretAdapter implements SecretProviderPort {
  readonly provider = "env";
  readonly #env: Readonly<Record<string, string | undefined>>;

  constructor(env: Readonly<Record<string, string | undefined>> = process.env) {
    this.#env = env;
  }

  async getSecret(name: string): Promise<string | null> {
    const val = this.#env[name];
    return val && val.trim().length > 0 ? val.trim() : null;
  }

  async requireSecret(name: string): Promise<string> {
    const val = await this.getSecret(name);
    if (!val) throw new Error(`Missing required secret: ${name}`);
    return val;
  }
}
