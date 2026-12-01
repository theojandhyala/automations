import puppeteer from '@cloudflare/puppeteer';
import { z } from 'zod';
import { clip } from '../store';
import { ToolRefusal, type AgentTool } from './types';

function httpsUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ToolRefusal(`"${raw}" is not a URL.`);
  }
  if (url.protocol !== 'https:') throw new ToolRefusal('Only https URLs can be checked.');
  if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|\[)/.test(url.hostname)) throw new ToolRefusal('Private addresses are not reachable from Jarvis.');
  return url;
}

function textFromHtml(html: string): { title: string; text: string } {
  const title = html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() ?? '';
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
  return { title, text };
}

export const httpCheck: AgentTool<{ url: string }> = {
  spec: {
    name: 'http_check',
    description:
      'GET a live https URL (site page, JSON endpoint, health check) and return status, final URL, key headers, title and a text excerpt. Read-only.',
    input_schema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
  },
  roles: ['worker', 'reviewer'],
  schema: z.object({ url: z.string() }),
  describe: (i) => `Checking ${i.url}`,
  async run(i) {
    const url = httpsUrl(i.url);
    const started = Date.now();
    const res = await fetch(url.href, {
      redirect: 'follow',
      headers: { 'User-Agent': 'jarvis-agent-check', Accept: 'text/html,application/json;q=0.9,*/*;q=0.5' },
      signal: AbortSignal.timeout(20_000),
    });
    const type = res.headers.get('content-type') ?? '';
    const raw = await res.text();
    const body = type.includes('html') ? textFromHtml(raw) : { title: '', text: raw };
    const ms = Date.now() - started;
    return {
      content: clip(
        `HTTP ${res.status} in ${ms} ms → ${res.url}\ncontent-type: ${type}\ncache-control: ${res.headers.get('cache-control') ?? '-'}\n` +
          `${body.title ? `title: ${body.title}\n` : ''}\n${body.text}`,
        8000,
      ),
      audit: [{ type: 'check', title: `HTTP ${res.status} ${url.href}`, data: { url: url.href, status: res.status, ms, final_url: res.url } }],
    };
  },
};

export const browserInspect: AgentTool<{ url: string; mobile?: boolean; wait_for_selector?: string }> = {
  spec: {
    name: 'browser_inspect',
    description:
      'Load a live page in a real headless browser (Cloudflare Browser Rendering) and report rendered title, visible text, console errors and failed requests. ' +
      'Use it to verify the real live result of a change, on desktop or mobile viewport.',
    input_schema: {
      type: 'object',
      properties: {
        url: { type: 'string' },
        mobile: { type: 'boolean', description: 'Use a 390×844 phone viewport' },
        wait_for_selector: { type: 'string' },
      },
      required: ['url'],
    },
  },
  roles: ['worker', 'reviewer'],
  schema: z.object({ url: z.string(), mobile: z.boolean().optional(), wait_for_selector: z.string().max(200).optional() }),
  describe: (i) => `Inspecting ${i.url} in a browser${i.mobile ? ' (mobile)' : ''}`,
  async run(i, { env }) {
    const url = httpsUrl(i.url);
    if (!env.BROWSER) throw new ToolRefusal('Browser Rendering is not configured on this Worker.');
    const browser = await puppeteer.launch(env.BROWSER as unknown as Parameters<typeof puppeteer.launch>[0]);
    const consoleErrors: string[] = [];
    const failed: string[] = [];
    try {
      const page = await browser.newPage();
      await page.setViewport(i.mobile ? { width: 390, height: 844, isMobile: true, deviceScaleFactor: 2 } : { width: 1366, height: 900 });
      page.on('console', (m) => {
        if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300));
      });
      page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${String((e as Error).message ?? e).slice(0, 300)}`));
      page.on('response', (r) => {
        if (r.status() >= 400) failed.push(`${r.status()} ${r.url().slice(0, 200)}`);
      });
      const response = await page.goto(url.href, { waitUntil: 'networkidle0', timeout: 30_000 });
      if (i.wait_for_selector) await page.waitForSelector(i.wait_for_selector, { timeout: 15_000 });
      const title = await page.title();
      const text = (await page.evaluate('document.body ? document.body.innerText : ""')) as string;
      const status = response?.status() ?? 0;
      return {
        content: clip(
          `HTTP ${status} ${page.url()}\ntitle: ${title}\nconsole errors (${consoleErrors.length}): ${consoleErrors.slice(0, 10).join(' | ') || 'none'}\n` +
            `failed requests (${failed.length}): ${failed.slice(0, 10).join(' | ') || 'none'}\n\nvisible text:\n${text}`,
          10_000,
        ),
        audit: [
          {
            type: 'check',
            title: `Browser ${status} ${url.href}${i.mobile ? ' (mobile)' : ''}: ${consoleErrors.length} console error(s)`,
            data: { url: url.href, status, title, console_errors: consoleErrors.slice(0, 10), failed_requests: failed.slice(0, 10) },
          },
        ],
      };
    } finally {
      // Always release the session so idle browser time cannot accumulate cost.
      await browser.close().catch(() => undefined);
    }
  },
};

export const WEB_TOOLS = [httpCheck, browserInspect];
