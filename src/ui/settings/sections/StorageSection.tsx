/** Storage: usage, persistent storage, project export/import and the full reset. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { Cloud, FileDown, FileUp, HardDrive, ShieldCheck, Trash2, TriangleAlert } from 'lucide-preact';
import { actions } from '../../../app/actions';
import { MEDIA_FILE_MAX, MEDIA_TOTAL_MAX } from '../../../app/account/limits';
import type { AccountStatus } from '../../../app/account/sync';
import { accountStatus, inClaudeApp, projectList, savesToAccount, storageInfo } from '../../../app/state';
import type { ProjectSummary } from '../../../types';
import { Badge, Button, formatBytes, formatRelative, openSheet, pluralize, ProgressBar } from '../../kit';
import { kindIcon, kindLabel } from '../../projects/kinds';
import { markFresh } from '../../projects/fresh';
import { accountFull, accountWaiting, notInAccount } from '../../shell/account';
import { attempt, notify, tick } from '../../shell/guard';
import { confirmReset, resetEverything } from '../../shell/reset';
import { usageShare } from '../catalog';
import { Group, Note, Panel, Row } from '../parts';

/** The browser can be asked to keep this site's data (navigator.storage.persist). */
const canAskToPersist = () => typeof navigator !== 'undefined' && typeof navigator.storage?.persist === 'function';

export function StorageSection() {
  const info = storageInfo.value;
  const [asking, setAsking] = useState(false);
  const [declined, setDeclined] = useState(false);
  // The app's copy is taken at start-up: refresh it while this section is on screen.
  useEffect(() => {
    void actions.refreshStorageInfo();
  }, []);

  const [resetting, setResetting] = useState(false);
  const account = accountStatus.value;
  const inAccount = savesToAccount.value;

  const { used, quota, persisted } = info;
  const canPersist = canAskToPersist() && info.persistent;
  const count = projectList.value.length;

  const protect = async () => {
    setAsking(true);
    const granted = await actions.requestPersistence();
    setAsking(false);
    setDeclined(!granted);
    if (granted) {
      tick('success');
      notify('Storage protected. Your browser will keep CodeVid’s data.', 'success');
    }
  };

  const reset = async () => {
    if (!(await confirmReset())) return;
    tick('error');
    setResetting(true);
    // On success the page restarts.
    await attempt(resetEverything, inAccount ? "Couldn't reset the app" : "Couldn't reset the app. Clear this site's data in your browser settings instead");
    setResetting(false);
  };

  return (
    <Group
      id="storage"
      icon={HardDrive}
      title="Storage"
      lead={
        inAccount
          ? `Your work is saved to your Claude account.${info.persistent ? ' This device keeps a copy to work with.' : ''}`
          : `Projects, media${inClaudeApp.value ? ' and shortcuts' : ', shortcuts and keys'} live only on this device.`
      }
    >
      {account && (
        <Panel>
          <AccountRow status={account} />
        </Panel>
      )}
      <Panel>
        {info.persistent ? (
          <div class="st-row st-row--stack">
            <span class="st-row__label">Space used</span>
            {used !== undefined ? (
              <>
                {quota ? <ProgressBar value={Math.max(0.01, used / quota)} label="Storage used" /> : null}
                <span class="st-usage">
                  <strong>{formatBytes(used)}</strong>
                  {quota ? <span>{`${usageShare(used, quota)} of ${formatBytes(quota)} available`}</span> : null}
                </span>
              </>
            ) : (
              <span class="st-row__hint">This browser doesn't report storage use.</span>
            )}
            <span class="st-row__hint">{pluralize(count, 'project')} on this device</span>
          </div>
        ) : (
          <div class="st-row st-row--status">
            {inAccount ? (
              <Note>This browser doesn't keep CodeVid's data, so your work comes from your Claude account each time you open it.</Note>
            ) : (
              <Note icon={TriangleAlert} tone="warn">
                This browser isn't saving data (private mode?). Your work lives only in this tab: export projects you want to keep.
              </Note>
            )}
          </div>
        )}
        {canPersist &&
          (persisted ? (
            <Row label="Protected storage" hint="Your browser won't clear CodeVid's data to free up space.">
              <Badge tone="success" icon={ShieldCheck}>
                On
              </Badge>
            </Row>
          ) : (
            <>
              <Row label="Protect my data" hint="Browsers can clear site data when the device runs low on space. Ask yours to keep CodeVid's.">
                <Button size="sm" icon={ShieldCheck} loading={asking} onClick={() => void protect()}>
                  Protect
                </Button>
              </Row>
              {declined && (
                <div class="st-row st-row--status">
                  <Note tone="warn">Your browser said no for now. Installing CodeVid to your Home Screen usually allows it.</Note>
                </div>
              )}
            </>
          ))}
      </Panel>

      <Panel>
        <Row label="Export a project" hint="Save a .codevid.json file with its files and media. Keys are never included.">
          <Button size="sm" icon={FileDown} disabled={count === 0} onClick={() => void exportOne()}>
            Export
          </Button>
        </Row>
        <ImportRow />
      </Panel>

      <Panel tone="danger">
        <Row
          label="Reset app"
          hint={`Deletes every project, shortcut${inAccount ? ' and setting, here and in your Claude account' : ', setting and key on this device'}. Export anything you want to keep first.`}
        >
          <Button size="sm" variant="danger" icon={Trash2} loading={resetting} onClick={() => void reset()}>
            Reset…
          </Button>
        </Row>
      </Panel>
    </Group>
  );
}

const ACCOUNT_BADGE: Record<AccountStatus['state'], [string, 'success' | 'warn' | 'neutral']> = {
  connecting: ['Connecting…', 'neutral'],
  saving: ['Saving…', 'neutral'],
  saved: ['Saved', 'success'],
  waiting: ['Waiting', 'warn'],
  full: ['Full', 'warn'],
  readonly: ['Off', 'neutral'],
  off: ['Off', 'neutral'],
};

function AccountRow({ status: { state, incoming, mediaBytes } }: { status: AccountStatus }) {
  const [label, tone] = ACCOUNT_BADGE[state];
  const hint =
    state === 'waiting'
      ? accountWaiting()
      : state === 'full'
        ? accountFull()
        : state === 'off' || state === 'readonly'
          ? notInAccount()
          : 'Projects, shortcuts and settings are saved there as you work. Only you can see them.';
  return (
    <>
      <Row label="Your Claude account" hint={hint}>
        <Badge tone={tone} icon={Cloud}>
          {incoming ? `Getting ${incoming}…` : label}
        </Badge>
      </Row>
      {savesToAccount.value && (
        <div class="st-row st-row--stack">
          <span class="st-row__hint">
            Uploads of up to {formatBytes(MEDIA_FILE_MAX)} are saved there too: {formatBytes(mediaBytes)} of {formatBytes(MEDIA_TOTAL_MAX)} used. Larger ones {storageInfo.value.persistent ? 'stay on this device' : 'last until you close CodeVid'}.
          </span>
        </div>
      )}
    </>
  );
}

function ImportRow() {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const onFile = async (e: Event) => {
    const el = e.currentTarget as HTMLInputElement;
    const file = el.files?.[0];
    el.value = '';
    if (!file) return;
    setBusy(true);
    // importProjectFile toasts the outcome.
    const project = await attempt(() => actions.importProjectFile(file), "Couldn't import that file");
    setBusy(false);
    if (project) {
      tick('success');
      markFresh(project.id);
    }
  };
  return (
    <Row label="Import a project" hint="Open a .codevid.json file shared from CodeVid.">
      <Button size="sm" icon={FileUp} loading={busy} onClick={() => input.current?.click()}>
        Import
      </Button>
      <input ref={input} type="file" accept=".json,.codevid,application/json" class="visually-hidden" tabIndex={-1} aria-hidden="true" onChange={(e) => void onFile(e)} />
    </Row>
  );
}

async function exportOne(): Promise<void> {
  const list = [...projectList.peek()].sort((a, b) => b.updatedAt - a.updatedAt);
  const id = await openSheet<string | null>((close) => <ExportPicker list={list} onPick={close} />, { title: 'Export which project?', dismissValue: null });
  if (!id) return;
  await attempt(() => actions.exportProjectFile(id), "Couldn't export the project");
}

function ExportPicker({ list, onPick }: { list: ProjectSummary[]; onPick: (id: string) => void }) {
  return (
    <div class="k-list st-export-list">
      {list.map((p) => {
        const Icon = kindIcon(p.kind, p.aspect);
        return (
          <button key={p.id} type="button" class="k-list-item" onClick={() => onPick(p.id)}>
            <span class="st-export-list__thumb" aria-hidden="true">
              {p.thumbnail ? <img src={p.thumbnail} alt="" /> : <Icon size={18} />}
            </span>
            <span class="k-list-item__main">
              <span class="k-list-item__title">{p.title || 'Untitled project'}</span>
              <span class="k-list-item__sub">
                {kindLabel(p.kind, p.aspect)} · {formatRelative(p.updatedAt)}
              </span>
            </span>
            <FileDown size={18} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
