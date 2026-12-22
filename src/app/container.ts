/**
 * Composition root: creates every service once and wires them.
 *
 *   storage → providers → shortcuts ⇄ preview (lazy references) → projects gateway
 *           → connection() (cached per connection settings) → orchestrator
 *
 * Optional services that fail to initialise (or are still stubs) are replaced by fallbacks
 * that explain themselves, so the shell always starts; the failures are listed in
 * `serviceIssues()` for the UI / diagnostics.
 */
import type { ClaudeConnection, Orchestrator, PreviewService, ProviderService, ShortcutService, Storage } from '../services';
import type { ID } from '../types';
import { createConnection } from '../claude';
import { createOrchestrator } from '../agents';
import { createPreviewService } from '../preview';
import { createProviderService } from '../providers';
import { createShortcutService } from '../shortcuts';
import { DB_NAME, createStorage, type AppStorage } from '../storage';
import type { AppServices } from '../services';
import type { AccountStorage } from './account/storage';
import type { AccountListener, AccountSync } from './account/sync';
import { emptyShortcuts, unavailableOrchestrator, unavailablePreview, unavailableProviders } from './fallbacks';
import { createProjectGateway, type AppProjectGateway } from './projects';
import { errorText } from './redact';
import { inClaudeApp, models, settings } from './state';
import { createSyncChannel, withAnnouncements, type SyncChannel } from './sync';

export interface ServiceIssue {
  service: 'providers' | 'shortcuts' | 'preview' | 'orchestrator' | 'connection';
  message: string;
}

/** AppServices with the app-core gateway (extra project operations used by actions). */
export interface CoreServices extends AppServices {
  projects: AppProjectGateway;
  /**
   * Change notices between windows (tabs, installed app) on the same database, and inside Claude
   * also from the user's account; null when neither applies.
   */
  sync?: SyncChannel | null;
  /** Inside Claude: keeps the user's work in their Claude account too. */
  account?: AccountSync;
}

export interface CreateServicesOptions {
  /** Inject a storage (tests); otherwise IndexedDB with an in-memory fallback. */
  storage?: Storage;
  dbName?: string;
  /** Persisting project data failed (e.g. storage full). */
  onPersistError?(error: unknown): void;
  /** An asset's bytes changed or it was removed. */
  onAssetChanged?(projectId: ID, assetId: ID): void;
  /** The orchestrator started / finished its last run (wake lock). */
  onRunActive?(active: boolean): void;
  /** Another tab upgraded the database schema. */
  onVersionChange?(): void;
  /** Another window or device deleted a project (it was dropped from memory here). */
  onRemoteDelete?(projectId: ID): void;
  onAccount?: Pick<AccountListener, 'onStatus' | 'onReset'>;
  /** Inject the change-notice channel (tests); default: a BroadcastChannel for persistent storage. */
  sync?: SyncChannel | null;
}

let current: AppServices | null = null;
let currentSync: SyncChannel | null = null;
let issues: ServiceIssue[] = [];
const adapted = new WeakMap<AppServices, CoreServices>();

// ───────────── connection cache ─────────────

let cachedConnection: { key: readonly unknown[]; conn: ClaudeConnection | null } | null = null;

/**
 * The connection for the current settings. Recreated only when the fields it depends on
 * change (mode, key, base URL, artifact host, refusal fallback).
 */
function connection(): ClaudeConnection | null {
  const s = settings.value;
  const key = [s.connection.mode, s.connection.apiKey ?? '', s.connection.baseUrl ?? '', inClaudeApp.value, s.run.refusalFallback] as const;
  if (!cachedConnection || key.some((v, i) => v !== cachedConnection!.key[i])) {
    let conn: ClaudeConnection | null = null;
    try {
      // getModels reads the live list at call time (the connection outlives model refreshes).
      conn = createConnection(s, { inClaudeApp: inClaudeApp.value, getModels: () => models.peek() });
      if (issues.some((i) => i.service === 'connection')) issues = issues.filter((i) => i.service !== 'connection');
    } catch (e) {
      report('connection', e);
    }
    cachedConnection = { key, conn };
  }
  return cachedConnection.conn;
}

/** Drop the cached connection (next connection() call builds a fresh one). */
export function resetConnection(): void {
  cachedConnection = null;
}

function report(service: ServiceIssue['service'], e: unknown): void {
  const message = errorText(e, 'failed to start');
  issues = [...issues.filter((i) => i.service !== service), { service, message }];
  console.warn(`[app] ${service} is unavailable: ${message}`);
}

function attempt<T>(service: ServiceIssue['service'], create: () => T, fallback: (reason: string) => T): T {
  try {
    const made = create();
    if (made === undefined || made === null) throw new Error('not implemented');
    return made;
  } catch (e) {
    report(service, e);
    return fallback(errorText(e, 'failed to start'));
  }
}

/** Local storage; in the version that runs inside Claude, kept in step with the user's Claude account. */
async function openStorage({ dbName, onVersionChange }: CreateServicesOptions): Promise<AppStorage> {
  const open = (name?: string) => createStorage({ dbName: name, onVersionChange });
  if (!__ARTIFACT_BUILD__) return open(dbName);
  const { openAccountStorage } = await import('./account/storage');
  return openAccountStorage(open, dbName);
}

/** Create all services (storage first). Called once by actions.init(). */
export async function createServices(opts: CreateServicesOptions = {}): Promise<CoreServices> {
  issues = [];
  resetConnection();
  const storage: Storage & Partial<AccountStorage> = opts.storage ?? (await openStorage(opts));
  currentSync?.close();
  // Only a shared (IndexedDB) database has other windows to tell.
  const windows = opts.sync !== undefined ? opts.sync : storage.persistent ? createSyncChannel(`codevid-sync:${storage.dbName ?? opts.dbName ?? DB_NAME}`) : null;
  let sync = windows;
  const { account } = storage;
  if (account) {
    const hub = withAnnouncements(windows);
    windows?.subscribe((message) => account.noticed(message));
    account.listen({ ...opts.onAccount, notify: hub.announce });
    sync = hub;
  }
  currentSync = sync;

  const providers: ProviderService = attempt('providers', () => createProviderService(() => settings.value), unavailableProviders);

  // Shortcuts and preview reference each other lazily (shortcut validation runs headless previews;
  // previews inline CV.lib shortcut code).
  let preview: PreviewService | undefined;
  let shortcuts: ShortcutService | undefined;
  shortcuts = attempt(
    'shortcuts',
    () => createShortcutService({ storage, preview: () => preview, onLocalChange: () => sync?.post({ type: 'shortcuts' }) }),
    emptyShortcuts,
  );
  preview = attempt('preview', () => createPreviewService({ assets: storage, shortcuts: () => shortcuts }), unavailablePreview);

  const projects = createProjectGateway({
    storage,
    onPersistError: opts.onPersistError,
    onAssetChanged: opts.onAssetChanged,
    onRemoteDelete: opts.onRemoteDelete,
    sync,
  });

  const finalPreview = preview;
  const finalShortcuts = shortcuts;
  const orchestrator: Orchestrator = attempt(
    'orchestrator',
    () =>
      createOrchestrator({
        getConnection: connection,
        getModels: () => models.value,
        getSettings: () => settings.value,
        projects,
        preview: finalPreview,
        shortcuts: finalShortcuts,
        providers,
        onRunActive: opts.onRunActive,
      }),
    unavailableOrchestrator,
  );

  // The shortcut library changed elsewhere: re-read it (settings are handled by the actions).
  sync?.subscribe((message) => {
    if (message.type === 'shortcuts') void finalShortcuts.refresh?.().catch(() => undefined);
  });

  const services: CoreServices = { storage, connection, preview: finalPreview, providers, shortcuts: finalShortcuts, orchestrator, projects, sync, account };
  current = services;
  return services;
}

/** The initialised services (throws before init). */
export function getServices(): AppServices {
  if (!current) throw new Error('Services are not initialised yet');
  return current;
}

/**
 * Services as actions need them. Injected test/harness services with a plain ProjectGateway get
 * an app-core gateway over their storage.
 */
export function getCoreServices(): CoreServices {
  const services = getServices();
  if (typeof (services.projects as Partial<AppProjectGateway>).load === 'function') return services as CoreServices;
  let core = adapted.get(services);
  if (!core) {
    core = { ...services, projects: createProjectGateway({ storage: services.storage }) };
    adapted.set(services, core);
  }
  return core;
}

export function hasServices(): boolean {
  return current !== null;
}

/** For tests: inject services. */
export function setServices(s: AppServices | null): void {
  current = s;
  resetConnection();
}

/** Optional services that failed to start (shown in Settings → About / diagnostics). */
export function serviceIssues(): readonly ServiceIssue[] {
  return issues;
}
