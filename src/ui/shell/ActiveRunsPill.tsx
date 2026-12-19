/** Floating "Building… 2 agents" pill while runs are active outside their project's studio; tap to jump back in. */
import { ChevronRight } from 'lucide-preact';
import { activeRuns, projectList, route } from '../../app/state';
import type { ID, RunState } from '../../types';
import { List, ListItem, openSheet, pluralize } from '../kit';
import { openStudio } from './navigation';
import { runPhaseLabel, runPillLabel, runsOutsideStudio } from './runs';
import { tick } from './guard';

function projectTitle(id: ID): string {
  return projectList.value.find((p) => p.id === id)?.title || 'Untitled project';
}

async function chooseRun(runs: RunState[]) {
  const projectId = await openSheet<ID | null>(
    (close) => (
      <List>
        {runs.map((run) => (
          <ListItem
            key={run.id}
            leading={<span class="sh-rec-dot" aria-hidden="true" />}
            title={projectTitle(run.projectId)}
            subtitle={runPillLabel(run)}
            trailing={<ChevronRight size={18} aria-hidden="true" />}
            onClick={() => close(run.projectId)}
          />
        ))}
      </List>
    ),
    { title: 'Builds in progress', dismissValue: null },
  );
  if (projectId) await openStudio(projectId);
}

export function ActiveRunsPill() {
  const runs = runsOutsideStudio(activeRuns.value, route.value);
  if (runs.length === 0) return null;
  const projects = new Set(runs.map((r) => r.projectId));
  const first = runs[0];
  const many = projects.size > 1;
  const title = many ? `${pluralize(projects.size, 'build')} running` : runPillLabel(first);
  const subtitle = many ? runs.map((r) => runPhaseLabel(r.status).replace('…', '')).slice(0, 2).join(' · ') : projectTitle(first.projectId);

  const onClick = () => {
    tick('light');
    if (many) void chooseRun(runs);
    else void openStudio(first.projectId);
  };

  return (
    <button type="button" class="sh-runs-pill" onClick={onClick} aria-label={`${title}: ${subtitle}. Open the studio`}>
      <span class="sh-rec-dot" aria-hidden="true" />
      <span class="sh-runs-pill__text">
        <strong>{title}</strong>
        <span>{subtitle}</span>
      </span>
      <ChevronRight size={18} aria-hidden="true" />
    </button>
  );
}
