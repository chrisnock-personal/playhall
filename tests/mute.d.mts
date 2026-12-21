// Types for tests/mute.mjs, for the unit test that checks every launch uses it.
export declare const MUTE_CHROMIUM_ARGS: readonly string[];
export declare const MUTE_FIREFOX_PREFS: Readonly<Record<string, string>>;
export declare const ENGINES: readonly string[];
export declare function isNullSink(modules: string, sink: string): boolean;
export declare function mutedLaunchOptions(
  engine: string,
  options?: Record<string, any>,
  env?: Record<string, string | undefined>,
  modules?: () => string,
): Record<string, any>;
export declare function launchMuted(engine: string, options?: Record<string, unknown>): Promise<unknown>;
export declare function launchMutedProfile(engine: string, dir: string, options?: Record<string, unknown>): Promise<unknown>;
