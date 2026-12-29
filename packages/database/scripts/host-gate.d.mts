export declare const OVERRIDE: "I_KNOW_THIS_HITS_PRODUCTION";
export declare function requireLocalDatabase(action: string): void;
export declare function isLocalDatabaseUrl(url: string): boolean;
export declare function projectDirFrom(cwd: string): string;
export declare function checkDatabaseTarget(options?: { env?: NodeJS.ProcessEnv; projectDir?: string }): {
  targets: { name: string; hosts: string[]; local: boolean }[];
  local: boolean;
  allowed: boolean;
};
