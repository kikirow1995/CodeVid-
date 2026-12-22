/** Step 3 (optional): realistic media providers. CodeVid works without them (procedural graphics and audio). */
import { ProviderCard } from '../settings/ProviderCard';
import { SharedOriginNote } from '../settings/SharedOriginNote';
import { providerCatalog } from '../settings/providers-catalog';

export function MediaStep() {
  const catalog = providerCatalog();
  return (
    <div class="ob-step ob-media">
      <h1 class="ob-title" tabIndex={-1}>
        Add realistic media <span class="ob-title__opt">optional</span>
      </h1>
      <p class="ob-lead">
        CodeVid already draws graphics, 3D and effects and composes music and sound in code. Connect a provider for photoreal images, video clips and lifelike voices.
      </p>
      <div class="ob-providers">
        {catalog.map((info) => (
          <ProviderCard key={info.id} info={info} />
        ))}
      </div>
      <SharedOriginNote />
      <p class="ob-footnote">Keys stay on this device and are sent only to that provider. You can add or change them any time in Settings.</p>
    </div>
  );
}
