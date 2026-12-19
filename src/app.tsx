/** OWNER: UI shell agent (A7). Root component: the shell (splash, fatal screen, routes, tab bar, toasts) + the kit's sheet host. */
import { KitHost } from './ui/kit';
import { Shell } from './ui/shell/Shell';

export function App() {
  return (
    <>
      <Shell />
      <KitHost />
    </>
  );
}
