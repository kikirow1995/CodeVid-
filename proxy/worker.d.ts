/** Types for proxy/worker.js (lets the TypeScript tests import the plain-JS worker). */
export interface RelayEnv {
  /** Comma- or space-separated origins allowed to use the relay, or "*". */
  ALLOWED_ORIGINS?: string;
}

export declare const ALLOWED_HOSTS: readonly string[];
export declare const ALLOWED_HOST_SUFFIXES: readonly string[];
export declare function isAllowedTarget(host: string, path: string): boolean;
export declare function parseOrigins(value: string | undefined): string[];

declare const worker: {
  fetch(request: Request, env?: RelayEnv): Promise<Response>;
};
export default worker;
