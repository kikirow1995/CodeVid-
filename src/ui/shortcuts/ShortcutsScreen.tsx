/**
 * OWNER: UI studio agent (A8). The Shortcuts tab: the self-improving library (#/shortcuts) and one
 * shortcut's page (#/shortcuts/<id>). Reads the library through the shortcut service, live.
 */
import { useEffect } from 'preact/hooks';
import { route } from '../../app/state';
import { retainLibrary } from './library-store';
import { LibraryView } from './LibraryView';
import { ShortcutDetail } from './ShortcutDetail';

export function ShortcutsScreen() {
  useEffect(() => retainLibrary(), []);
  const r = route.value;
  const id = r.name === 'shortcuts' ? r.shortcutId : undefined;
  return id ? <ShortcutDetail key={id} id={id} /> : <LibraryView />;
}
