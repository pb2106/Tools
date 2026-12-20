// Scrapes Vercel Project ID (prj_...), project name, team slug, and linked GitHub repo
// from Vercel project dashboard / settings pages.
(function () {
  function parseUrlInfo() {
    const parts = location.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return {};
    const reserved = new Set(['account', 'teams', 'dashboard', 'new', 'login', 'signup', 'docs', 'templates', 'integrations']);
    if (reserved.has(parts[0])) return {};
    return {
      teamSlug: parts[0],
      projectName: parts[1],
    };
  }

  function findProjectId() {
    // 1. Direct pattern scan inside code/input/data elements first
    const candidates = document.querySelectorAll('code, input, [data-testid*="project-id" i], span, p, div');
    for (const el of candidates) {
      if (el.children.length > 2 && el.tagName !== 'CODE' && el.tagName !== 'INPUT') continue;
      const val = el.tagName === 'INPUT' ? el.value : el.textContent;
      if (!val) continue;
      const m = val.match(/\b(prj_[A-Za-z0-9]{16,40})\b/);
      if (m) return m[1];
    }

    // 2. Fallback: full body text regex
    const bodyMatch = document.body?.innerText?.match(/\b(prj_[A-Za-z0-9]{16,40})\b/);
    if (bodyMatch) return bodyMatch[1];

    // 3. Fallback: embedded Next.js data script
    for (const script of document.querySelectorAll('script')) {
      const txt = script.textContent || '';
      if (!txt.includes('prj_')) continue;
      const m = txt.match(/\b(prj_[A-Za-z0-9]{16,40})\b/);
      if (m) return m[1];
    }

    return '';
  }

  function findLinkedGitHubRepo() {
    const links = document.querySelectorAll('a[href*="github.com/"]');
    const ignoredOwners = new Set(['vercel', 'features', 'pricing', 'enterprise', 'topics', 'login', 'signup', 'orgs', 'settings', 'about', 'marketplace']);

    for (const a of links) {
      const href = a.getAttribute('href') || '';
      const m = href.match(/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git|\/|$|\?)/);
      if (!m) continue;
      const owner = m[1];
      const repo = m[2];
      if (ignoredOwners.has(owner.toLowerCase())) continue;
      if (['issues', 'pulls', 'actions', 'settings', 'commit', 'tree', 'blob'].includes(repo.toLowerCase())) continue;
      return `${owner}/${repo}`;
    }

    // Fallback: look for owner/repo text near "Git Repository" or "Connected Git"
    const text = document.body?.innerText || '';
    const gitMatch = text.match(/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/i);
    if (gitMatch) return gitMatch[1].replace(/\.git$/, '');

    return '';
  }

  function scrapeProjectInfo() {
    const { teamSlug = '', projectName = '' } = parseUrlInfo();
    const projectId = findProjectId();
    const repoFullName = findLinkedGitHubRepo();

    return {
      url: location.href,
      teamSlug,
      projectName,
      projectId,
      repoFullName,
      isSettingsPage: /\/settings(\/|$)/.test(location.pathname),
    };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'SCRAPE_VERCEL_PROJECT') {
      sendResponse(scrapeProjectInfo());
      return true;
    }
    return false;
  });
})();
