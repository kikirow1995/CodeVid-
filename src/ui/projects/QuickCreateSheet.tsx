/** The Create tab's sheet: the same composer as the Projects hero, plus a few ideas. */
import { openSheet } from '../kit';
import { CreateComposer } from './CreateComposer';
import { ExamplePrompts } from './ExamplePrompts';
import './projects.css';

let open = false;

/** Opens once at a time; resolves when the sheet closes (it also closes when the new project's studio opens). */
export async function openQuickCreate(): Promise<void> {
  if (open) return;
  open = true;
  try {
    await openSheet<void>(
      () => (
        <div class="pj-quick">
          <CreateComposer variant="sheet" autoFocus />
          <div class="pj-quick__ideas">
            <h3 class="pj-subhead">Need an idea?</h3>
            <ExamplePrompts variant="list" limit={4} />
          </div>
        </div>
      ),
      { title: 'What do you want to make?' },
    );
  } finally {
    open = false;
  }
}
