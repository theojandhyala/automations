import { z } from 'zod';
import { decrypt } from '../../lib/crypto';
import { Db } from '../../lib/db';
import { appStoreRequest, type AppStoreCredentials } from '../../lib/app-store';
import { clip } from '../store';
import { ToolRefusal, type AgentTool, type Gate } from './types';

const methodSchema = z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const methodSpec = { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] } as const;

function cleanPath(path: string): string {
  if (!path.startsWith('/') || path.includes('..') || /\s/.test(path)) throw new ToolRefusal(`Invalid API path "${path}".`);
  return path;
}

// ------------------------------------------------------------------ Cloudflare

function cloudflareGate(method: string, path: string): Gate | null {
  if (method === 'GET') return null;
  if (/\/(secrets|tokens|members|roles|access\/|api_tokens)/.test(path)) {
    return { category: 'secrets_or_permissions', summary: `Cloudflare ${method} ${path} (secrets/permissions)` };
  }
  if (method === 'DELETE') return { category: 'destructive', summary: `Cloudflare DELETE ${path}` };
  if (/\/workers\/scripts|\/deployments|\/versions|\/pages\/projects/.test(path)) {
    return { category: 'deploy', summary: `Cloudflare ${method} ${path} (changes a live deployment)` };
  }
  if (/\/billing|\/subscriptions|\/registrar/.test(path)) return { category: 'purchase_or_payment', summary: `Cloudflare ${method} ${path} (billing)` };
  return { category: 'account_change', summary: `Cloudflare ${method} ${path}` };
}

export const cloudflareApi: AgentTool<{ method: string; path: string; body?: unknown }> = {
  spec: {
    name: 'cloudflare_api',
    description:
      'Call the Cloudflare v4 API for this account (Workers, deployments, D1, KV, R2, logs, routes). Path is relative to /client/v4, e.g. ' +
      '"/accounts/{account_id}/workers/scripts". The literal {account_id} is substituted. GET is read-only; every other method pauses for owner approval.',
    input_schema: {
      type: 'object',
      properties: { method: methodSpec, path: { type: 'string' }, body: {} },
      required: ['method', 'path'],
    },
  },
  roles: ['worker', 'reviewer'],
  schema: z.object({ method: methodSchema, path: z.string(), body: z.unknown().optional() }),
  describe: (i) => `Cloudflare ${i.method} ${i.path}`,
  gate: (i) => cloudflareGate(i.method, i.path),
  async run(i, { env }) {
    if (!env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID) {
      throw new ToolRefusal('Cloudflare API access is not configured (CLOUDFLARE_API_TOKEN secret and CLOUDFLARE_ACCOUNT_ID var).');
    }
    const path = cleanPath(i.path.replace('{account_id}', env.CLOUDFLARE_ACCOUNT_ID));
    if (!path.startsWith(`/accounts/${env.CLOUDFLARE_ACCOUNT_ID}`) && !path.startsWith('/zones') && path !== '/user/tokens/verify') {
      throw new ToolRefusal('Only this account, its zones and token verification are reachable.');
    }
    const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
      method: i.method,
      headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, 'Content-Type': 'application/json' },
      ...(i.body !== undefined && i.method !== 'GET' ? { body: JSON.stringify(i.body) } : {}),
    });
    const text = await res.text();
    return {
      content: clip(`HTTP ${res.status}\n${text}`, 20_000),
      isError: !res.ok,
      audit: i.method === 'GET' ? [] : [{ type: /scripts|deployments|versions/.test(path) ? 'deploy' : 'change', title: `Cloudflare ${i.method} ${path} → ${res.status}`, data: { path, status: res.status } }],
    };
  },
};

// -------------------------------------------------------------------- Supabase

export const supabaseRequest: AgentTool<{ method: string; path: string; body?: unknown }> = {
  spec: {
    name: 'supabase_request',
    description:
      "Call Jarvis's Supabase project REST API (PostgREST under /rest/v1, storage under /storage/v1) with the service role. " +
      'GET is read-only; writes pause for owner approval. Never request auth/admin endpoints.',
    input_schema: {
      type: 'object',
      properties: { method: methodSpec, path: { type: 'string', description: 'e.g. /rest/v1/apps?select=*' }, body: {} },
      required: ['method', 'path'],
    },
  },
  roles: ['worker', 'reviewer'],
  schema: z.object({ method: methodSchema, path: z.string(), body: z.unknown().optional() }),
  describe: (i) => `Supabase ${i.method} ${i.path}`,
  gate(i) {
    if (i.method === 'GET') return null;
    return i.method === 'DELETE'
      ? { category: 'destructive', summary: `Supabase DELETE ${i.path}` }
      : { category: 'external_write', summary: `Supabase ${i.method} ${i.path}` };
  },
  async run(i, { env }) {
    const path = cleanPath(i.path);
    if (!/^\/(rest|storage)\/v1\//.test(path)) throw new ToolRefusal('Only /rest/v1 and /storage/v1 are reachable.');
    if (/integration_secrets|tiktok_accounts(?!_public)|owner_config|rpc\//.test(path)) {
      throw new ToolRefusal('Credential tables and RPCs are never reachable from the agent.');
    }
    if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) throw new ToolRefusal('Supabase is not configured for this Worker.');
    const res = await fetch(`${env.SUPABASE_URL}${path}`, {
      method: i.method,
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      },
      ...(i.body !== undefined && i.method !== 'GET' ? { body: JSON.stringify(i.body) } : {}),
    });
    const text = await res.text();
    return {
      content: clip(`HTTP ${res.status}\n${text}`, 20_000),
      isError: !res.ok,
      audit: i.method === 'GET' ? [] : [{ type: 'change', title: `Supabase ${i.method} ${path} → ${res.status}`, data: { path, status: res.status } }],
    };
  },
};

// ------------------------------------------------------------------- App Store

const SUBMISSION = /reviewSubmission|appStoreVersionSubmission|submit/i;
const MONEY = /price|inAppPurchase|subscription(Price|Offer|Group)|offerCode|promotionalOffer/i;
const LEGAL = /agreement|eula|endUserLicense/i;

export const appStoreApi: AgentTool<{ method: string; path: string; body?: unknown }> = {
  spec: {
    name: 'app_store_connect',
    description:
      'Call the App Store Connect API (e.g. /v1/apps, /v1/apps/{id}/appStoreVersions, builds, TestFlight, metadata) with the credentials saved in Jarvis. ' +
      'GET is read-only. Every write pauses for owner approval; review submissions, pricing and agreements are always owner decisions.',
    input_schema: {
      type: 'object',
      properties: { method: methodSpec, path: { type: 'string' }, body: {} },
      required: ['method', 'path'],
    },
  },
  roles: ['worker', 'reviewer'],
  schema: z.object({ method: methodSchema, path: z.string(), body: z.unknown().optional() }),
  describe: (i) => `App Store Connect ${i.method} ${i.path}`,
  gate(i): Gate | null {
    if (i.method === 'GET') return null;
    if (SUBMISSION.test(i.path)) return { category: 'app_store_submission', summary: `App Store submission: ${i.method} ${i.path}` };
    if (MONEY.test(i.path)) return { category: 'purchase_or_payment', summary: `App Store pricing/offers: ${i.method} ${i.path}` };
    if (LEGAL.test(i.path)) return { category: 'legal_agreement', summary: `App Store agreement: ${i.method} ${i.path}` };
    if (i.method === 'DELETE') return { category: 'destructive', summary: `App Store DELETE ${i.path}` };
    return { category: 'account_change', summary: `App Store ${i.method} ${i.path}` };
  },
  async run(i, { env }) {
    const path = cleanPath(i.path);
    if (!path.startsWith('/v1/') && !path.startsWith('/v2/')) throw new ToolRefusal('App Store Connect paths start with /v1/ or /v2/.');
    const row = await new Db(env).selectOne<{ secret_enc: string }>('integration_secrets', 'provider=eq.app_store_connect&select=secret_enc');
    if (!row) throw new ToolRefusal('App Store Connect is not connected in Jarvis (Remote operations → App Store).');
    const credentials = JSON.parse(await decrypt(row.secret_enc, env.TOKEN_ENCRYPTION_KEY)) as AppStoreCredentials;
    const result = await appStoreRequest(credentials, path, {
      method: i.method,
      ...(i.body !== undefined && i.method !== 'GET' ? { body: JSON.stringify(i.body) } : {}),
    });
    return {
      content: clip(JSON.stringify(result), 20_000),
      audit: i.method === 'GET' ? [] : [{ type: 'change', title: `App Store ${i.method} ${path}`, data: { path } }],
    };
  },
};

// ------------------------------------------------------------- Jarvis itself

const JARVIS_TABLES = ['automations', 'runs', 'run_events', 'artifacts', 'apps', 'promotion_missions', 'daily_reports', 'analytics_snapshots', 'post_metrics'] as const;

export const jarvisData: AgentTool<{ table: (typeof JARVIS_TABLES)[number]; query?: string }> = {
  spec: {
    name: 'jarvis_data',
    description:
      "Read Jarvis's own operations data (automations health, recent runs and logs, artifacts, missions, analytics) with a PostgREST-style query, " +
      'e.g. table "runs", query "status=eq.failed&order=started_at.desc&limit=10". Read-only; secrets are never exposed.',
    input_schema: {
      type: 'object',
      properties: { table: { type: 'string', enum: [...JARVIS_TABLES] }, query: { type: 'string' } },
      required: ['table'],
    },
  },
  roles: ['worker', 'reviewer'],
  schema: z.object({ table: z.enum(JARVIS_TABLES), query: z.string().max(500).optional() }),
  describe: (i) => `Reading Jarvis ${i.table}`,
  async run(i, { env }) {
    const params = new URLSearchParams(i.query ?? '');
    if (!params.has('limit')) params.set('limit', '25');
    if (Number(params.get('limit')) > 100) params.set('limit', '100');
    const rows = await new Db(env).select(i.table, params.toString());
    return { content: clip(JSON.stringify(rows, null, 1), 20_000) };
  },
};

export const PLATFORM_TOOLS = [cloudflareApi, supabaseRequest, appStoreApi, jarvisData];
