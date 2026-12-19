/** "Reset app": typed confirmation, then wipe everything local (shared by Settings and the fatal screen). */
import { actions } from '../../app/actions';
import { promptDialog } from '../kit';

export async function confirmReset(): Promise<boolean> {
  const typed = await promptDialog({
    title: 'Reset CodeVid?',
    message: 'This deletes every project, generated media, learned shortcut, setting and saved key on this device. It cannot be undone.',
    label: 'Type RESET to confirm',
    placeholder: 'RESET',
    confirmLabel: 'Delete everything',
    danger: true,
    validate: (v) => (v.trim().toUpperCase() === 'RESET' ? null : 'Type RESET to confirm'),
  });
  return typed !== null;
}

/** resetApp restarts the page itself; reload anyway if it didn't. Throws when the wipe fails. */
export async function resetEverything(): Promise<void> {
  await actions.resetApp();
  setTimeout(() => location.reload(), 1500);
}
