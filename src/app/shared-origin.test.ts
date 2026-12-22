import { describe, expect, it } from 'vitest';
import { sharedOrigin } from './shared-origin';

describe('sharedOrigin', () => {
  it('names hosts where all sites of an account share browser storage', () => {
    expect(sharedOrigin('alice.github.io')).toEqual({ host: 'alice.github.io', service: 'GitHub' });
    expect(sharedOrigin('Team.GitLab.io')).toEqual({ host: 'team.gitlab.io', service: 'GitLab' });
  });

  it('is silent on addresses of their own', () => {
    for (const host of ['', 'localhost', 'studio.example.com', 'github.io', 'notgithub.io.example.com', 'codevid.pages.dev']) expect(sharedOrigin(host), host).toBeNull();
  });
});
