// Canned directory.disclose.io pages for the browser and unit tests.
// The markup mirrors the live search results and organization pages (checked 2026-12-01).

interface FixtureProgram {
  slug: string;
  programName: string;
  policyUrl: string;
  contactValue: string;
  securityTxtUrl?: string;
  safeHarbor?: string;
  offersBounty?: boolean;
  maturityRank: number;
  maturityLabel: string;
  maturityScore: number;
}

const PROGRAMS: Record<string, FixtureProgram> = {
  'level5-example.test': {
    slug: 'level5-example-test',
    programName: 'Level5 Example (level5-example.test)',
    policyUrl: 'https://level5-example.test/security',
    contactValue: 'security@level5-example.test',
    securityTxtUrl: 'https://level5-example.test/.well-known/security.txt',
    safeHarbor: 'Full',
    offersBounty: true,
    maturityRank: 5,
    maturityLabel: 'Level 5',
    maturityScore: 95.0,
  },
  'safeharbor-example.test': {
    slug: 'safeharbor-example-test',
    programName: 'Safe Harbor Example (safeharbor-example.test)',
    policyUrl: 'https://safeharbor-example.test/disclosure',
    contactValue: 'security@safeharbor-example.test',
    safeHarbor: 'Full',
    offersBounty: false,
    maturityRank: 3,
    maturityLabel: 'Partial',
    maturityScore: 65.0,
  },
  'vdp-only-example.test': {
    slug: 'vdp-only-example-test',
    programName: 'VDP Only Example (vdp-only-example.test)',
    policyUrl: 'https://vdp-only-example.test/security',
    contactValue: 'security@vdp-only-example.test',
    safeHarbor: 'None',
    maturityRank: 2,
    maturityLabel: 'Basic',
    maturityScore: 40.0,
  },
};

const esc = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

function row(program: FixtureProgram): string {
  return `<tr>
  <td class="org-name" data-field="org"> <a href="/o/${esc(program.slug)}" title="${esc(program.programName)}">${esc(program.programName)}</a> </td>
  <td class="policy-col" data-field="policy"> <div> <a href="${esc(program.policyUrl)}" target="_blank" rel="noopener noreferrer" title="${esc(program.policyUrl)}"> ${esc(program.policyUrl)} </a> </div> </td>
  <td class="contact-col" data-field="contact"> <span title="${esc(program.contactValue)}">${esc(program.contactValue)}</span> </td>
  <td class="maturity-col" data-field="maturity"> <span class="maturity-assessment-badge" data-maturity-assessment-badge>L${program.maturityRank} ${esc(program.maturityLabel)}</span> </td>
  <td class="score-col col-hidden" data-field="score"> <span style="font-weight: 500; color: #111827;">${program.maturityScore}</span><span style="color: #9ca3af;"> / 120</span> </td>
</tr>`;
}

/** A search results page, as served for `/?q=<query>`. */
export function searchPageFor(query: string): string {
  const program = PROGRAMS[query.toLowerCase()];
  const header = '<tr><th data-field="org" class="org-name">Organization</th><th data-field="contact" class="contact-col">Contact</th></tr>';
  const body = program ? row(program) : '<tr><td class="empty-row" colspan="5">No organizations found.</td></tr>';
  return `<!doctype html><html><body><table>${header}${body}</table></body></html>`;
}

function field(label: string, value: string): string {
  return `<div class="pol-grid-label">${label}</div>\n<div class="pol-grid-value">${value}</div>`;
}

/** An organization page, as served for `/o/<slug>`; null when the slug is unknown. */
export function organizationPageFor(slug: string): string | null {
  const program = Object.values(PROGRAMS).find((candidate) => candidate.slug === slug);
  if (!program) return null;
  const link = (href: string) => `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">View ↗</a>`;
  return `<!doctype html><html><body>
${field('Contact', ` ${esc(program.contactValue)} `)}
${field('Policy URL', link(program.policyUrl))}
${program.securityTxtUrl ? field('security.txt', link(program.securityTxtUrl)) : ''}
${field('Safe Harbor', program.safeHarbor ?? 'None')}
${program.offersBounty === undefined ? '' : `<li data-maturity-attr="offers_bounty" data-maturity-state="${program.offersBounty ? 'guessed' : 'absent'}"></li>`}
</body></html>`;
}

export const KNOWN_DOMAINS = Object.keys(PROGRAMS);
