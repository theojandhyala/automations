/**
 * The projects Jarvis may operate on. Repository writes are refused for any
 * repository not listed here, so adding a project is an explicit code change.
 * Default branches are resolved from GitHub at run time rather than assumed.
 */
export interface AgentProject {
  slug: string;
  name: string;
  summary: string;
  repos: string[];
  /** Public URLs the reviewer can inspect as the "live output". */
  liveUrls: string[];
  /** Subdirectory inside the repo, for projects that share one. */
  path?: string;
  /** Workflow file names that only run checks and may be dispatched without approval. */
  checkWorkflows?: string[];
  notes?: string;
}

export const PROJECTS: AgentProject[] = [
  {
    slug: 'slope26',
    name: 'Slope 26',
    summary: 'Standalone 3D skiing and snowboarding web game with an iOS wrapper and Cloudflare backend.',
    repos: ['theojandhyala/Slope-26'],
    liveUrls: [],
    notes: 'Release notes live in docs/BUILD-*.md; the README lists the current build. Afterline is the multiplayer/community API in cloudflare/afterline-api.',
  },
  {
    slug: 'afterline',
    name: 'Afterline',
    summary: 'Cloudflare Worker + D1 community, accounts and multiplayer API used by Slope 26.',
    repos: ['theojandhyala/Slope-26'],
    path: 'cloudflare/afterline-api',
    liveUrls: [],
    notes: 'Has its own tests (*.test.mjs) and deploy docs (DEPLOY-*.md) in the same directory.',
  },
  {
    slug: 'cast',
    name: 'Cast',
    summary: 'Fishing companion app (iOS) and its landing site.',
    repos: ['theojandhyala/Cast-Fishing-App', 'theojandhyala/cast-landing-page-build'],
    liveUrls: ['https://castfishingapp.com'],
  },
  {
    slug: 'deadset',
    name: 'DEADSET',
    summary: 'Gym workout and strength tracker app and its site.',
    repos: ['theojandhyala/DeadSet', 'theojandhyala/deadsetfit-7cec12f1'],
    liveUrls: ['https://deadsetfit.org'],
  },
  {
    slug: 'lifescore',
    name: 'LifeScore',
    summary: 'Native iOS habit and personal progress app.',
    repos: ['theojandhyala/lifescore'],
    liveUrls: ['https://lifescore.theojandhyala.workers.dev/creator/theo-jandhyala'],
  },
  {
    slug: 'reclaim',
    name: 'Reclaim',
    summary: 'Recovery companion app with check-ins and calming activities. Not a medical device; never claim diagnosis or treatment.',
    repos: ['theojandhyala/reclaim'],
    liveUrls: ['https://reclaim.theojandhyala.workers.dev/creator/theo-jandhyala'],
  },
  {
    slug: 'jarvis',
    name: 'Jarvis',
    summary: 'This control plane: Cloudflare Worker + React dashboard (theojandhyala/automations).',
    repos: ['theojandhyala/automations'],
    liveUrls: ['https://automations.theojandhyala.workers.dev'],
    notes: 'The live deployment can be ahead of GitHub; never deploy this Worker from a branch without owner approval.',
  },
];

export function findProject(slug: string | null | undefined): AgentProject | null {
  if (!slug) return null;
  return PROJECTS.find((p) => p.slug === slug) ?? null;
}

export function allowedRepos(): Set<string> {
  return new Set(PROJECTS.flatMap((p) => p.repos.map((r) => r.toLowerCase())));
}

export function isAllowedRepo(repo: string): boolean {
  return allowedRepos().has(repo.toLowerCase());
}

export function projectBrief(): string {
  return PROJECTS.map(
    (p) =>
      `- ${p.slug} — ${p.name}: ${p.summary} Repos: ${p.repos.join(', ')}${p.path ? ` (path ${p.path})` : ''}.` +
      (p.liveUrls.length ? ` Live: ${p.liveUrls.join(', ')}.` : ' Live URL: not registered.') +
      (p.notes ? ` ${p.notes}` : ''),
  ).join('\n');
}
