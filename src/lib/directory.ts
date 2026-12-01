// Structured directory lookup through directory.disclose.io's public pages.
//
// The directory's old JSON:API (api.disclosebot.io) now refuses this extension
// (403 origin_not_allowed, seen 2026-12-01), so the extension reads the same public
// search and organization pages a visitor sees. Only the site's domain, and the
// first label of it, are sent, exactly as before.

import {
  HOSTING_SUBDOMAINS,
  domainMatchesOrganization,
  domainOwnsHost,
  extractEmailDomain,
  extractHostFromUrl,
  isEmail,
  isUrl,
} from './match';
import type { ProgramSnapshot } from '../types';

const DIRECTORY_BASE_URL = 'https://directory.disclose.io';
const FETCH_TIMEOUT_MS = 8000;
const MAX_CANDIDATES_PER_SEARCH = 8;

interface SearchRow {
  slug: string;
  name: string;
  policyUrl?: string;
  contact?: string;
  maturityRank?: number;
  maturityLabel?: string;
  maturityScore?: number;
}

interface DirectoryProgram {
  slug: string;
  programName: string;
  policyUrl?: string;
  contactUrl?: string;
  contactEmail?: string;
  securityTxtUrl?: string;
  safeHarbor?: string;
  offersBounty?: boolean;
  offersSwag?: boolean;
  maturityRank?: number;
  maturityLabel?: string;
  maturityScore?: number;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };

function decode(value: string): string {
  return value
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, name: string) => ENTITIES[name] ?? '')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)));
}

function text(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const cleaned = decode(value.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
  return cleaned || undefined;
}

/** "L3 Partial Safe Harbor" -> rank 3, label "Partial Safe Harbor". */
function parseBadge(badge: string | undefined): { rank?: number; label?: string } {
  if (!badge) return {};
  const match = badge.match(/^L(\d)\s+(.*)$/i);
  if (!match) return { label: badge };
  return { rank: Number(match[1]), label: match[2]!.trim() || undefined };
}

/** Rows of a search results page. Throws when the page is not a results page. */
export function parseSearchPage(html: string): SearchRow[] {
  if (html.includes('No organizations found.')) return [];
  if (!html.includes('data-field="org"')) throw new Error('directory search page has no results table');
  const rows: SearchRow[] = [];
  for (const match of html.matchAll(/<tr>([\s\S]*?)<\/tr>/gi)) {
    const row = match[1]!;
    const org = row.match(/<td class="org-name"[^>]*>\s*<a href="\/o\/([^"/?#]+)"[^>]*title="([^"]+)"/i);
    if (!org) continue;
    const policy = row.match(/<td class="policy-col"[\s\S]*?<a href="([^"]+)"/i);
    const contact = row.match(/<td class="contact-col"[\s\S]*?<span title="([^"]+)"/i);
    const badge = row.match(/data-maturity-assessment-badge[^>]*>([^<]+)</i);
    const score = row.match(/<td class="score-col[^"]*"[\s\S]*?<span[^>]*>([\d.]+)<\/span>/i);
    const { rank, label } = parseBadge(text(badge?.[1]));
    const scoreValue = score ? Number.parseFloat(score[1]!) : Number.NaN;
    rows.push({
      slug: decode(org[1]!),
      name: decode(org[2]!),
      policyUrl: policy ? decode(policy[1]!) : undefined,
      contact: contact ? decode(contact[1]!) : undefined,
      maturityRank: rank,
      maturityLabel: label,
      maturityScore: Number.isFinite(scoreValue) ? scoreValue : undefined,
    });
  }
  return rows;
}

function detailField(html: string, label: string): string | undefined {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = html.match(new RegExp(`<div class="pol-grid-label">${escaped}<\\/div>\\s*<div class="pol-grid-value">([\\s\\S]*?)<\\/div>`, 'i'));
  return match ? match[1] : undefined;
}

/**
 * An organization page marks each maturity signal with a state. In the 28 Nov 2026
 * directory data "guessed" always meant present, "absent" meant no, and "not_set" means
 * the directory does not know. Unknown stays undefined; it is never read as "no".
 */
function signal(html: string, attr: string): boolean | undefined {
  const state = html.match(new RegExp(`data-maturity-attr="${attr}"\\s+data-maturity-state="([a-z_]+)"`, 'i'))?.[1]?.toLowerCase();
  if (state === 'guessed' || state === 'met' || state === 'verified' || state === 'present') return true;
  if (state === 'absent' || state === 'unmet') return false;
  return undefined;
}

function detailHref(html: string, label: string): string | undefined {
  const href = detailField(html, label)?.match(/<a href="([^"]+)"/i)?.[1];
  return href ? decode(href) : undefined;
}

/** The fields of an organization page that the search row does not carry. */
export function parseDetailPage(html: string): { contact?: string; policyUrl?: string; securityTxtUrl?: string; safeHarbor?: string; offersBounty?: boolean; offersSwag?: boolean } {
  if (!html.includes('pol-grid-label')) throw new Error('directory organization page has no policy details');
  return {
    contact: text(detailField(html, 'Contact')),
    policyUrl: detailHref(html, 'Policy URL'),
    securityTxtUrl: detailHref(html, 'security.txt'),
    safeHarbor: text(detailField(html, 'Safe Harbor')),
    offersBounty: signal(html, 'offers_bounty'),
    offersSwag: signal(html, 'offers_swag'),
  };
}

async function fetchPage(url: string, signal?: AbortSignal): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  const abortFromCaller = () => controller.abort();
  if (signal) signal.addEventListener('abort', abortFromCaller, { once: true });
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      credentials: 'omit',
      redirect: 'follow',
      headers: { Accept: 'text/html' },
    });
    if (!response.ok) throw new Error(`directory fetch failed: ${response.status}`);
    return await response.text();
  } finally {
    clearTimeout(timeout);
    if (signal) signal.removeEventListener('abort', abortFromCaller);
  }
}

function searchUrl(baseUrl: string, query: string): string {
  const url = new URL('/', baseUrl);
  url.searchParams.set('q', query);
  return url.toString();
}

function organizationUrl(baseUrl: string, slug: string): string {
  return new URL(`/o/${encodeURIComponent(slug)}`, baseUrl).toString();
}

function toProgram(row: SearchRow, detail?: ReturnType<typeof parseDetailPage>): DirectoryProgram {
  const contact = detail?.contact ?? row.contact;
  return {
    slug: row.slug,
    programName: row.name,
    policyUrl: detail?.policyUrl ?? row.policyUrl,
    contactUrl: isUrl(contact) ? contact : undefined,
    contactEmail: isEmail(contact) ? contact : undefined,
    securityTxtUrl: detail?.securityTxtUrl,
    safeHarbor: detail?.safeHarbor,
    offersBounty: detail?.offersBounty,
    offersSwag: detail?.offersSwag,
    maturityRank: row.maturityRank,
    maturityLabel: row.maturityLabel,
    maturityScore: row.maturityScore,
  };
}

function rankCandidates(domain: string, programs: DirectoryProgram[]): DirectoryProgram[] {
  const filtered = programs.filter((program) => {
    const scopeMatch = program.programName.match(/\(([a-z0-9][a-z0-9.-]*\.[a-z]{2,})\)\s*$/i);
    if (scopeMatch) return domainOwnsHost(domain, scopeMatch[1]!.toLowerCase());

    const policyHost = extractHostFromUrl(program.policyUrl ?? '');
    const contactHost = extractHostFromUrl(program.contactUrl ?? '');
    const securityTxtHost = extractHostFromUrl(program.securityTxtUrl ?? '');
    const contactEmailDomain = extractEmailDomain(program.contactEmail);
    const policyIsHosted = policyHost ? HOSTING_SUBDOMAINS.has(policyHost) : false;
    const contactIsHosted = contactHost ? HOSTING_SUBDOMAINS.has(contactHost) : false;

    const domainInPolicy = !policyIsHosted && domainOwnsHost(domain, policyHost);
    const domainInContact = !contactIsHosted && domainOwnsHost(domain, contactHost);
    const domainInSecurityTxt = domainOwnsHost(domain, securityTxtHost);
    const domainInEmail = domainOwnsHost(domain, contactEmailDomain);
    const nameMatch = domainMatchesOrganization(domain, program.programName.toLowerCase());
    return domainInSecurityTxt || domainInEmail || (nameMatch && (domainInPolicy || domainInContact));
  });

  filtered.sort((a, b) => {
    const score = (program: DirectoryProgram): number =>
      Number(domainOwnsHost(domain, extractHostFromUrl(program.securityTxtUrl ?? ''))) * 3 +
      Number(domainOwnsHost(domain, extractEmailDomain(program.contactEmail))) * 2 +
      Number(domainMatchesOrganization(domain, program.programName.toLowerCase()));
    const delta = score(b) - score(a);
    return delta || a.programName.localeCompare(b.programName);
  });
  return filtered;
}

export interface DirectoryLookupResult {
  matched: boolean;
  program?: ProgramSnapshot;
  candidatesConsidered: number;
}

function buildSearchQueries(domain: string): string[] {
  const queries = new Set([domain]);
  const base = domain.split('.')[0]?.replace(/[^a-z0-9]+/gi, ' ').trim();
  if (base && base.length >= 3) queries.add(base);
  return [...queries].filter(Boolean);
}

export async function lookupDirectory(
  domain: string,
  options: { signal?: AbortSignal; baseUrl?: string } = {},
): Promise<DirectoryLookupResult> {
  const baseUrl = options.baseUrl ?? DIRECTORY_BASE_URL;
  const searches = await Promise.allSettled(
    buildSearchQueries(domain).map(async (query) => parseSearchPage(await fetchPage(searchUrl(baseUrl, query), options.signal))),
  );
  if (searches.every((result) => result.status === 'rejected')) {
    const failure = searches[0] as PromiseRejectedResult;
    throw new Error(`directory check unavailable: ${failure.reason instanceof Error ? failure.reason.message : String(failure.reason)}`);
  }
  const candidates = new Map<string, SearchRow>();
  for (const result of searches) {
    if (result.status !== 'fulfilled') continue;
    for (const row of result.value.slice(0, MAX_CANDIDATES_PER_SEARCH)) {
      if (!candidates.has(row.slug)) candidates.set(row.slug, row);
    }
  }
  if (candidates.size === 0) {
    if (searches.some((result) => result.status === 'rejected')) {
      throw new Error('directory check unavailable: a directory search failed');
    }
    return { matched: false, candidatesConsidered: 0 };
  }

  const programs = await Promise.all(
    [...candidates.values()].map(async (row) => {
      try {
        return toProgram(row, parseDetailPage(await fetchPage(organizationUrl(baseUrl, row.slug), options.signal)));
      } catch {
        return toProgram(row);
      }
    }),
  );
  const ranked = rankCandidates(domain, programs);
  if (ranked.length === 0) return { matched: false, candidatesConsidered: programs.length };

  const best = ranked[0]!;
  return {
    matched: true,
    candidatesConsidered: programs.length,
    program: {
      slug: best.slug,
      programName: best.programName,
      policyUrl: best.policyUrl,
      contactUrl: best.contactUrl,
      contactEmail: best.contactEmail,
      // A security.txt the directory lists on another domain is never shown as this site's.
      securityTxtUrl: domainOwnsHost(domain, extractHostFromUrl(best.securityTxtUrl ?? '')) ? best.securityTxtUrl : undefined,
      safeHarbor: best.safeHarbor,
      offersBounty: best.offersBounty,
      offersSwag: best.offersSwag,
      maturityLevel: best.maturityLabel,
      maturityRank: best.maturityRank,
      maturityScore: best.maturityScore,
      directoryUrl: organizationUrl(DIRECTORY_BASE_URL, best.slug),
    },
  };
}
