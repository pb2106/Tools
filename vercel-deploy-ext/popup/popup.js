const $ = (id) => document.getElementById(id);

let state = {
  config: {},
  repos: [],
  project: {
    repoFullName: '',
    projectId: '',
    teamSlug: '',
    projectName: '',
  },
};

function sendMessage(msg) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, (res) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(res);
      }
    });
  });
}

function showBanner(text, type = 'info') {
  const el = $('banner');
  if (!text) {
    el.classList.add('hidden');
    return;
  }
  el.textContent = text;
  el.className = `banner ${type}`;
}

function setView(name) {
  for (const v of ['setup', 'unlock', 'project', 'owner', 'done']) {
    $(`view-${v}`).classList.toggle('hidden', v !== name);
  }
  $('stepper').classList.toggle('hidden', name === 'setup' || name === 'unlock');
  for (const pill of document.querySelectorAll('.step-pill')) {
    pill.classList.toggle('active', pill.dataset.step === name);
  }
}

const IS_WINDOW_MODE = new URLSearchParams(location.search).get('window') === '1';
if (IS_WINDOW_MODE) {
  document.body.classList.add('window-mode');
}

function getDaysUntil(dateStr) {
  if (!dateStr) return null;
  const target = new Date(`${dateStr}T23:59:59`);
  if (Number.isNaN(target.getTime())) return null;
  return Math.ceil((target.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
}

function makeExpiryRow(label, dateStr, onDismiss) {
  const days = getDaysUntil(dateStr);
  if (days === null) return null;

  const row = document.createElement('div');
  row.className = 'expiry-bar';
  const text = document.createElement('span');

  if (days < 0) {
    row.classList.add('expired');
    text.textContent = `⚠ ${label} expired ${Math.abs(days)}d ago (${dateStr})`;
  } else if (days === 0) {
    row.classList.add('warn');
    text.textContent = `⚠ ${label} expires today (${dateStr})`;
  } else if (days <= 7) {
    row.classList.add('warn');
    text.textContent = `⚠ ${label} expires in ${days}d (${dateStr})`;
  } else {
    text.textContent = `${label} expires in ${days}d (${dateStr})`;
  }

  row.appendChild(text);

  if (typeof onDismiss === 'function') {
    const btn = document.createElement('button');
    btn.className = 'dismiss-x';
    btn.type = 'button';
    btn.title = 'Dismiss reminder';
    btn.textContent = '×';
    btn.addEventListener('click', onDismiss);
    row.appendChild(btn);
  }

  return row;
}

function updatePatExpiryBar() {
  const container = $('expiry-bars');
  container.innerHTML = '';

  const rows = [];

  if (state.config.patExpiryDate) {
    const patRow = makeExpiryRow('GitHub PAT', state.config.patExpiryDate, null);
    if (patRow) rows.push(patRow);
  }

  const tracked = Object.values(state.trackedTokens || {})
    .filter((t) => t?.expiresAt && getDaysUntil(t.expiresAt) !== null)
    .sort((a, b) => getDaysUntil(a.expiresAt) - getDaysUntil(b.expiresAt));

  for (const t of tracked) {
    const shortRepo = (t.repoFullName || '').split('/').pop() || t.repoFullName;
    const vRow = makeExpiryRow(`Vercel (${shortRepo})`, t.expiresAt, async () => {
      const res = await sendMessage({ type: 'REMOVE_TRACKED_TOKEN', repoFullName: t.repoFullName });
      if (res?.ok) {
        state.trackedTokens = res.trackedTokens || {};
        updatePatExpiryBar();
      }
    });
    if (vRow) rows.push(vRow);
  }

  container.classList.toggle('hidden', rows.length === 0);
  for (const r of rows) container.appendChild(r);
}

async function saveSetupDraft() {
  await chrome.storage.local.set({
    draftSetup: {
      teamId: $('setup-team-id').value,
      ghToken: $('setup-gh-token').value,
      patExpiryDate: $('setup-pat-expiry').value,
    },
  });
}

function updateHeaderStatus() {
  const el = $('gh-status');
  const user = state.config.githubUser;
  if (user?.login && state.config.teamId) {
    el.textContent = `Connected as @${user.login}`;
    el.className = 'subtitle ok';
  } else if (user?.login) {
    el.textContent = `@${user.login} · Team ID missing`;
    el.className = 'subtitle';
  } else {
    el.textContent = 'Setup required';
    el.className = 'subtitle';
  }
  updatePatExpiryBar();
}

function populateRepoDatalist(repos) {
  const list = $('repo-list');
  list.innerHTML = '';
  for (const r of repos) {
    const opt = document.createElement('option');
    opt.value = r.fullName;
    list.appendChild(opt);
  }
}

function isConfigured() {
  return Boolean(state.config.teamId && (state.config.githubToken || state.config.encryptedGithubToken));
}

function isVaultUnlocked() {
  return Boolean(state.config.githubToken || state.sessionUnlocked);
}

async function loadRepos() {
  if (!isVaultUnlocked()) return;
  try {
    const res = await sendMessage({ type: 'LIST_REPOS' });
    if (res?.ok && Array.isArray(res.repos)) {
      state.repos = res.repos;
      populateRepoDatalist(res.repos);
    }
  } catch {
    // Non-fatal; user can still type owner/repo manually.
  }
}

async function scanActiveVercelTab() {
  const note = $('scan-note');
  try {
    const tabs = await chrome.tabs.query({ active: true, windowType: 'normal' });
    const tab = tabs.find((t) => t.url?.startsWith('https://vercel.com/')) || tabs[0];
    if (!tab?.id || !tab.url?.startsWith('https://vercel.com/')) {
      note.textContent = 'Tip: open your Vercel project Settings tab to auto-detect Project ID & GitHub repo.';
      return;
    }

    const res = await new Promise((resolve) => {
      chrome.tabs.sendMessage(tab.id, { type: 'SCRAPE_VERCEL_PROJECT' }, (r) => {
        if (chrome.runtime.lastError) resolve(null);
        else resolve(r);
      });
    });

    if (!res) {
      note.textContent = 'Could not read Vercel tab (try refreshing the Vercel page once).';
      return;
    }

    let found = [];
    if (res.projectId) {
      $('proj-id').value = res.projectId;
      state.project.projectId = res.projectId;
      found.push('Project ID');
    }
    if (res.repoFullName) {
      $('proj-repo').value = res.repoFullName;
      state.project.repoFullName = res.repoFullName;
      found.push('GitHub repo');
    }
    if (res.teamSlug) {
      $('proj-team-slug').value = res.teamSlug;
      state.project.teamSlug = res.teamSlug;
    }
    if (res.projectName) {
      state.project.projectName = res.projectName;
    }

    if (found.length) {
      note.textContent = `Detected ${found.join(' & ')} from current Vercel tab.`;
    } else if (res.projectName && !res.isSettingsPage) {
      note.textContent = `On project "${res.projectName}" — open its Settings tab to auto-detect Project ID.`;
    } else {
      note.textContent = 'No Project ID found on this page yet. Enter it below or navigate to Project Settings.';
    }
  } catch {
    note.textContent = 'Open your Vercel project Settings tab to auto-detect Project ID & GitHub repo.';
  }
}

function renderResult(result) {
  const box = $('result-box');
  const links = $('result-links');
  links.innerHTML = '';

  if (result?.ok) {
    box.className = 'result-card ok';
    const actionLabel = result.workflow?.created ? 'Created' : 'Updated';
    box.innerHTML = `
      <h3>Setup Complete</h3>
      <p>Configured <code>${result.repoFullName}</code> (branch <code>${result.branch}</code>).</p>
      <ul>
        <li>Secrets set: <code>VERCEL_TOKEN</code>, <code>VERCEL_ORG_ID</code>, <code>VERCEL_PROJECT_ID</code></li>
        <li>${actionLabel}: <code>${result.workflow?.path || '.github/workflows/vercel-deploy.yml'}</code></li>
        <li>Owner guard: <code>github.actor != '${result.actor || ''}'</code></li>
      </ul>
    `;

    const secretsBtn = document.createElement('a');
    secretsBtn.href = result.secretsUrl;
    secretsBtn.target = '_blank';
    secretsBtn.rel = 'noreferrer';
    secretsBtn.className = 'btn primary';
    secretsBtn.textContent = 'Open Secrets ↗';

    const actionsBtn = document.createElement('a');
    actionsBtn.href = result.actionsUrl;
    actionsBtn.target = '_blank';
    actionsBtn.rel = 'noreferrer';
    actionsBtn.className = 'btn secondary';
    actionsBtn.textContent = 'Open Actions ↗';

    links.append(secretsBtn, actionsBtn);
  } else {
    box.className = 'result-card err';
    box.innerHTML = `
      <h3>Setup Failed</h3>
      <p>${result?.error || 'An unknown error occurred.'}</p>
    `;
  }

  setView('done');
}

function openSetupView(allowCancel) {
  const draft = state.draftSetup || {};
  $('setup-team-id').value = draft.teamId ?? state.config.teamId ?? '';
  $('setup-gh-token').value = draft.ghToken ?? state.config.githubToken ?? '';
  $('setup-pat-expiry').value = draft.patExpiryDate ?? state.config.patExpiryDate ?? '';
  $('setup-passphrase').value = '';
  $('btn-cancel-setup').classList.toggle('hidden', !allowCancel);
  showBanner('');
  setView('setup');
}

async function clearAllCredentials() {
  const res = await sendMessage({ type: 'CLEAR_CREDENTIALS' });
  if (!res?.ok) throw new Error(res?.error || 'Could not clear credentials.');
  state.config = {};
  state.draftSetup = null;
  state.trackedTokens = {};
  state.sessionUnlocked = false;
  state.repos = [];
  updateHeaderStatus();
  openSetupView(false);
  showBanner('Saved credentials cleared.', 'info');
}

async function init() {
  if (IS_WINDOW_MODE) {
    $('btn-popout').classList.add('hidden');
  }

  const stored = await chrome.storage.local.get(['config', 'lastOwner', 'pendingJob', 'lastResult', 'draftSetup', 'trackedTokens']);
  const session = await chrome.storage.session.get('unlockedGithubToken');
  state.config = stored.config || {};
  state.lastOwner = stored.lastOwner || {};
  state.draftSetup = stored.draftSetup || null;
  state.trackedTokens = stored.trackedTokens || {};
  state.sessionUnlocked = Boolean(session?.unlockedGithubToken);

  updateHeaderStatus();

  if (!isConfigured()) {
    openSetupView(false);
    return;
  }

  if (state.config.encryptedGithubToken && !state.sessionUnlocked) {
    $('unlock-passphrase').value = '';
    setView('unlock');
    return;
  }

  // If a Vercel token tab is currently awaiting capture, let the user know.
  if (stored.pendingJob?.status === 'awaiting_token') {
    showBanner(`Waiting for Vercel token for ${stored.pendingJob.repoFullName}...`, 'info');
  }

  setView('project');
  await Promise.all([loadRepos(), scanActiveVercelTab()]);
}

// Event bindings
$('btn-popout').addEventListener('click', () => {
  sendMessage({ type: 'FOCUS_OR_OPEN_POPOUT' }).finally(() => window.close());
});

// Ensure external links opened from the floating popup open in a normal browser tab.
document.addEventListener('click', (e) => {
  const link = e.target.closest('a[href][target="_blank"]');
  if (!link) return;
  const url = link.href;
  if (!url.startsWith('https://')) return;
  e.preventDefault();
  sendMessage({ type: 'OPEN_IN_NORMAL_TAB', url }).catch(() => {
    window.open(url, '_blank', 'noopener,noreferrer');
  });
});

for (const id of ['setup-team-id', 'setup-gh-token', 'setup-pat-expiry']) {
  $(id).addEventListener('input', saveSetupDraft);
  $(id).addEventListener('change', saveSetupDraft);
}

$('btn-settings').addEventListener('click', () => {
  openSetupView(isConfigured() && isVaultUnlocked());
});

$('btn-cancel-setup').addEventListener('click', () => {
  showBanner('');
  setView('project');
});

$('btn-clear-creds').addEventListener('click', async () => {
  if (!confirm('Clear saved Team ID, GitHub PAT, and token reminders from this extension?')) return;
  try {
    await clearAllCredentials();
  } catch (err) {
    showBanner(err.message, 'error');
  }
});

$('btn-unlock-reset').addEventListener('click', async () => {
  if (!confirm('Clear encrypted vault and all saved credentials?')) return;
  try {
    await clearAllCredentials();
  } catch (err) {
    showBanner(err.message, 'error');
  }
});

$('btn-unlock-vault').addEventListener('click', async () => {
  const passphrase = $('unlock-passphrase').value.trim();
  if (!passphrase) {
    showBanner('Enter your master passphrase.', 'error');
    return;
  }

  const btn = $('btn-unlock-vault');
  btn.disabled = true;
  btn.textContent = 'Unlocking...';
  showBanner('');

  try {
    const res = await sendMessage({ type: 'UNLOCK_VAULT', passphrase });
    if (!res?.ok) throw new Error(res?.error || 'Could not unlock vault.');
    state.sessionUnlocked = true;
    $('unlock-passphrase').value = '';
    setView('project');
    await Promise.all([loadRepos(), scanActiveVercelTab()]);
  } catch (err) {
    showBanner(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Unlock';
  }
});

$('unlock-passphrase').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('btn-unlock-vault').click();
});

$('btn-save-setup').addEventListener('click', async () => {
  const teamId = $('setup-team-id').value.trim();
  const ghToken = $('setup-gh-token').value.trim();
  const patExpiryDate = $('setup-pat-expiry').value.trim();
  const passphrase = $('setup-passphrase').value.trim();

  if (!teamId) {
    showBanner('Enter your Vercel Team / Org ID (VERCEL_ORG_ID).', 'error');
    return;
  }
  if (!ghToken) {
    showBanner('Enter your GitHub Fine-Grained Personal Access Token.', 'error');
    return;
  }

  const btn = $('btn-save-setup');
  btn.disabled = true;
  btn.textContent = 'Validating...';
  showBanner('');

  try {
    const res = await sendMessage({ type: 'VALIDATE_GITHUB_TOKEN', token: ghToken, passphrase });
    if (!res?.ok) throw new Error(res?.error || 'Could not validate GitHub token.');

    const { config: savedConfig = {} } = await chrome.storage.local.get('config');
    state.config = {
      ...savedConfig,
      teamId,
      githubUser: res.user,
      patExpiryDate,
    };
    state.sessionUnlocked = Boolean(passphrase);
    state.draftSetup = null;
    $('setup-passphrase').value = '';
    await chrome.storage.local.set({ config: state.config });
    await chrome.storage.local.remove('draftSetup');
    await sendMessage({ type: 'REFRESH_BADGE' });

    updateHeaderStatus();
    showBanner(
      res.encrypted
        ? `Connected as @${res.user.login} (PAT encrypted with AES-256-GCM).`
        : `Connected as @${res.user.login}.`,
      'success',
    );
    setView('project');
    await Promise.all([loadRepos(), scanActiveVercelTab()]);
  } catch (err) {
    showBanner(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Save & Connect GitHub';
  }
});

$('btn-rescan').addEventListener('click', () => {
  showBanner('');
  scanActiveVercelTab();
});

$('btn-to-owner').addEventListener('click', () => {
  const repoFullName = $('proj-repo').value.trim();
  const projectId = $('proj-id').value.trim();
  const teamSlug = $('proj-team-slug').value.trim();

  if (!repoFullName || !/^[^/\s]+\/[^/\s]+$/.test(repoFullName)) {
    showBanner('Enter a valid GitHub repository in owner/repo format.', 'error');
    return;
  }
  if (!projectId) {
    showBanner('Enter the Vercel Project ID (usually starts with prj_).', 'error');
    return;
  }

  state.project = {
    ...state.project,
    repoFullName,
    projectId,
    teamSlug,
    projectName: state.project.projectName || repoFullName.split('/')[1],
  };

  // Pre-fill owner details with smart defaults (last used → GitHub profile → blank)
  const matchedRepo = state.repos.find((r) => r.fullName.toLowerCase() === repoFullName.toLowerCase());
  $('owner-actor').value = state.lastOwner.actor ?? state.config.githubUser?.login ?? '';
  $('owner-name').value = state.lastOwner.authorName ?? state.config.githubUser?.name ?? '';
  $('owner-email').value = state.lastOwner.authorEmail ?? state.config.githubUser?.email ?? '';
  $('owner-branch').value = matchedRepo?.defaultBranch || state.lastOwner.branch || 'main';
  $('owner-vercel-expiration').value = state.lastOwner.tokenExpiration || state.config.tokenExpiration || 'never';
  $('owner-existing-token').value = '';
  $('owner-existing-expiry').value = '';

  $('owner-summary').textContent = `Repo: ${repoFullName} · Project: ${projectId}`;
  showBanner('');
  setView('owner');
});

$('btn-back-project').addEventListener('click', () => {
  showBanner('');
  setView('project');
});

$('owner-existing-token').addEventListener('input', () => {
  const hasExisting = Boolean($('owner-existing-token').value.trim());
  $('btn-run').textContent = hasExisting
    ? 'Setup GitHub Secrets & Workflow'
    : 'Generate Token & Setup GitHub';
});

$('btn-run').addEventListener('click', async () => {
  const actor = $('owner-actor').value.trim();
  const authorName = $('owner-name').value.trim();
  const authorEmail = $('owner-email').value.trim();
  const branch = $('owner-branch').value.trim() || 'main';
  const tokenExpiration = $('owner-vercel-expiration').value;
  const existingVercelToken = $('owner-existing-token').value.trim();
  const existingVercelExpiry = $('owner-existing-expiry').value.trim();

  if (!authorName || !authorEmail) {
    showBanner('Please enter both owner Git Name and Email.', 'error');
    return;
  }

  state.lastOwner = { actor, authorName, authorEmail, branch, tokenExpiration };
  await chrome.storage.local.set({ lastOwner: state.lastOwner });

  const btn = $('btn-run');
  btn.disabled = true;
  btn.textContent = existingVercelToken ? 'Uploading to GitHub...' : 'Opening Vercel tokens page...';
  showBanner('');

  try {
    const res = await sendMessage({
      type: 'START_DEPLOY_SETUP',
      job: {
        repoFullName: state.project.repoFullName,
        projectId: state.project.projectId,
        projectName: state.project.projectName,
        teamSlug: state.project.teamSlug,
        orgId: state.config.teamId,
        tokenExpiration,
        actor,
        authorName,
        authorEmail,
        branch,
        existingVercelToken,
        existingVercelExpiry,
      },
    });

    if (!res?.ok) throw new Error(res?.error || 'Failed to start setup.');

    if (res.mode === 'immediate') {
      const { trackedTokens = {} } = await chrome.storage.local.get('trackedTokens');
      state.trackedTokens = trackedTokens;
      updatePatExpiryBar();
      renderResult(res.result);
    } else {
      showBanner('Vercel token page opened! Finish there — progress shows in the bottom-right overlay.', 'info');
      btn.textContent = 'Opened Vercel Token Page';
    }
  } catch (err) {
    showBanner(err.message, 'error');
    btn.disabled = false;
    btn.textContent = existingVercelToken
      ? 'Setup GitHub Secrets & Workflow'
      : 'Generate Token & Setup GitHub';
  }
});

$('btn-new-project').addEventListener('click', () => {
  showBanner('');
  $('proj-id').value = '';
  $('proj-repo').value = '';
  state.project = { repoFullName: '', projectId: '', teamSlug: '', projectName: '' };
  setView('project');
  scanActiveVercelTab();
});

init();
