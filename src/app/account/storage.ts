/** Local storage that is kept in step with the user's Claude account (./sync.ts). */
import { currentRuntime } from '../../claude/app-runtime';
import { PROPOSALS_KEY } from '../../shortcuts/service';
import { DB_NAME, type AppStorage } from '../../storage';
import type { Settings } from '../../types';
import { canCompress } from './codec';
import type { AccountDb } from './records';
import { AccountSync, type AccountHandle, type AccountTimings } from './sync';

export interface AccountStorage extends AppStorage {
  readonly account: AccountSync;
}

/** Whose work this device's database holds. */
const OWNER_KEY = 'account:user';
/** Longest the start waits to learn who is using the app. A later answer still connects. */
const WHO_MS = 4000;

/** Everything saved through this also goes to the account, and files missing here come from it. */
export function createAccountStorage(local: AppStorage, timings?: AccountTimings): AccountStorage {
  const account = new AccountSync(local, timings);
  return {
    ...local,
    account,
    async saveSettings(settings) {
      await local.saveSettings(settings);
      await account.settingsChanged();
    },
    async updateSettings(change) {
      let saved: Settings;
      if (local.updateSettings) saved = await local.updateSettings(change);
      else await local.saveSettings((saved = change(await local.loadSettings())));
      await account.settingsChanged();
      return saved;
    },
    async putProject(project, putOpts) {
      await account.projectChanging(project.id);
      try {
        return await local.putProject(project, putOpts);
      } finally {
        await account.projectChanged(project.id);
      }
    },
    async deleteProject(id) {
      await account.projectDeleting(id);
      try {
        await local.deleteProject(id);
      } finally {
        account.projectDeleted(id);
      }
    },
    async getBlob(projectId, assetId) {
      return (await local.getBlob(projectId, assetId)) ?? account.fetchMedia(projectId, assetId);
    },
    async putBlob(projectId, assetId, blob) {
      await local.putBlob(projectId, assetId, blob);
      await account.mediaChanged(projectId, assetId, blob);
    },
    async deleteBlob(projectId, assetId) {
      await local.deleteBlob(projectId, assetId);
      await account.mediaChanged(projectId, assetId, null);
    },
    async putShortcut(shortcut) {
      await local.putShortcut(shortcut);
      account.libraryChanged();
    },
    async deleteShortcut(id) {
      await local.deleteShortcut(id);
      await account.shortcutDeleted(id);
    },
    async kvSet(key, value) {
      await local.kvSet(key, value);
      if (key === PROPOSALS_KEY) account.libraryChanged();
    },
    close() {
      account.stop();
      local.close();
    },
  };
}

/** The artifact's database and who is using it, or null where the viewer offers neither. */
async function askForAccount(): Promise<AccountHandle | null> {
  const runtime = currentRuntime();
  if (!runtime || !canCompress()) return null;
  try {
    const [db, user] = (await Promise.all([runtime.use('db'), runtime.use('user')])) as [AccountDb | null, { id(): Promise<string | null> } | null];
    const userId = await user?.id();
    return db && userId ? { db, userId } : null;
  } catch {
    return null;
  }
}

/**
 * Storage for CodeVid inside Claude. Two people who use one browser each get a database of their
 * own, so neither sees the other's work nor saves it to the wrong account.
 */
export async function openAccountStorage(openLocal: (dbName: string) => Promise<AppStorage>, dbName = DB_NAME): Promise<AccountStorage> {
  const asked = askForAccount();
  let local = await openLocal(dbName);
  const soon = await Promise.race([asked, new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), WHO_MS))]);
  const owner = await local.kvGet<string>(OWNER_KEY).catch(() => undefined);
  if (soon && owner !== undefined && owner !== soon.userId) {
    local.close();
    local = await openLocal(`${dbName}-${soon.userId}`);
  }
  const storage = createAccountStorage(local);
  const connect = async (handle: AccountHandle | null) => {
    if (!handle) return storage.account.stop();
    const known = await local.kvGet<string>(OWNER_KEY).catch(() => undefined);
    if (known === undefined) await local.kvSet(OWNER_KEY, handle.userId).catch(() => undefined);
    else if (known !== handle.userId) return storage.account.stop(); // someone else's work is open: the next start sorts it out
    storage.account.connect(handle);
  };
  if (soon === undefined) void asked.then(connect);
  else await connect(soon);
  return storage;
}
