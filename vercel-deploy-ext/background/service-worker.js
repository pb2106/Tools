import {
  validateGitHubToken,
  listUserRepos,
  setAllVercelSecrets,
  upsertWorkflowFile,
} from '../lib/github-api.js';
import { renderWorkflowYaml } from '../lib/workflow-tpl.js';
import { encryptSecret, decryptSecret } from '../lib/vault.js';

const VERCEL_TOKENS_URL = 'https://vercel.com/account/settings/tokens';

function getDaysUntil(dateStr) {
  if (!dateStr) return null;
  const target = new Date(`${dateStr}T23:59:59`);
  if (Number.isNaN(target.getTime())) return null;
  const msPerDay = 24 * 60 * 60 * 1000;
  return Math.ceil((target.getTime() - Date.now()) / msPerDay);
}

function computeVercelExpiryDate(tokenExpiration, customDate) {
  if (customDate) return customDate;
  const daysMap = { '30d': 30, '90d': 90, '1y': 365 };
  const addDays = daysMap[tokenExpiration];
  if (!addDays) return '';
  const d = new Date(Date.now() + addDays * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

async function updatePatExpiryBadge() {
  const { config = {}, trackedTokens = {} } = await chrome.storage.local.get(['config', 'trackedTokens']);
  const candidates = [];

  const patDays = getDaysUntil(config.patExpiryDate);
  if (patDays !== null) candidates.push(patDays);

  for (const entry of Object.values(trackedTokens)) {
    const d = getDaysUntil(entry?.expiresAt);
    if (d !== null) candidates.push(d);
  }

  if (candidates.length === 0) {
    await chrome.action.setBadgeText({ text: '' });
    return;
  }

  const soonest = Math.min(...candidates);
  if (soonest < 0) {
    await chrome.action.setBadgeText({ text: 'EXP' });
    await chrome.action.setBadgeBackgroundColor({ color: '#f85149' });
  } else if (soonest <= 7) {
    await chrome.action.setBadgeText({ text: `${soonest}d` });
    await chrome.action.setBadgeBackgroundColor({ color: '#d29922' });
  } else {
    await chrome.action.setBadgeText({ text: '' });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  updatePatExpiryBadge();
});

chrome.runtime.onStartup.addListener(() => {
  updatePatExpiryBadge();
});

async function getConfig() {
  const { config = {} } = await chrome.storage.local.get('config');
  return config;
}

async function openInNormalWindow(url) {
  const normalWins = await chrome.windows.getAll({ windowTypes: ['normal'] });
  const targetWin = normalWins.find((w) => w.focused) || normalWins[0];
  if (targetWin?.id) {
    const tab = await chrome.tabs.create({ windowId: targetWin.id, url, active: true });
    await chrome.windows.update(targetWin.id, { focused: true });
    return tab;
  }
  const win = await chrome.windows.create({ url, type: 'normal', focused: true });
  return win.tabs?.[0] || null;
}

async function getActiveGitHubToken() {
  const config = await getConfig();
  if (config.encryptedGithubToken) {
    const { unlockedGithubToken = '' } = await chrome.storage.session.get('unlockedGithubToken');
    return unlockedGithubToken.trim();
  }
  return (config.githubToken || '').trim();
}

async function runGitHubProvisioning(job, vercelToken) {
  const config = await getConfig();
  const githubToken = await getActiveGitHubToken();
  const orgId = (job.orgId || config.teamId || '').trim();
  const projectId = (job.projectId || '').trim();
  const repoFullName = (job.repoFullName || '').trim();
  const branch = (job.branch || 'main').trim() || 'main';

  if (!githubToken) {
    throw new Error(
      config.encryptedGithubToken
        ? 'Vault is locked. Unlock it from the extension popup and retry.'
        : 'GitHub token is not configured. Complete setup first.',
    );
  }
  if (!orgId) throw new Error('VERCEL_ORG_ID (Team ID) is missing.');
  if (!projectId) throw new Error('VERCEL_PROJECT_ID is missing.');
  if (!repoFullName || !repoFullName.includes('/')) {
    throw new Error('Invalid GitHub repository (expected owner/repo).');
  }
  if (!vercelToken) throw new Error('VERCEL_TOKEN is missing.');

  await chrome.storage.local.set({
    pendingJob: { ...job, status: 'uploading_secrets' },
  });

  await setAllVercelSecrets(githubToken, repoFullName, {
    vercelToken,
    orgId,
    projectId,
  });

  await chrome.storage.local.set({
    pendingJob: { ...job, status: 'creating_workflow' },
  });

  const workflowYaml = renderWorkflowYaml({
    branch,
    actor: job.actor,
    authorName: job.authorName,
    authorEmail: job.authorEmail,
  });

  const workflowResult = await upsertWorkflowFile(githubToken, repoFullName, workflowYaml, {
    branch,
    path: '.github/workflows/vercel-deploy.yml',
  });

  const vercelExpiresAt = computeVercelExpiryDate(job.tokenExpiration, job.existingVercelExpiry);
  const { trackedTokens = {} } = await chrome.storage.local.get('trackedTokens');
  if (vercelExpiresAt) {
    trackedTokens[repoFullName] = {
      repoFullName,
      projectId,
      expiresAt: vercelExpiresAt,
      createdAt: Date.now(),
    };
  } else {
    delete trackedTokens[repoFullName];
  }

  const lastResult = {
    ok: true,
    finishedAt: Date.now(),
    repoFullName,
    projectId,
    branch,
    actor: job.actor || '',
    authorName: job.authorName || '',
    authorEmail: job.authorEmail || '',
    vercelExpiresAt,
    secretsSet: ['VERCEL_TOKEN', 'VERCEL_ORG_ID', 'VERCEL_PROJECT_ID'],
    workflow: workflowResult,
    secretsUrl: `https://github.com/${repoFullName}/settings/secrets/actions`,
    actionsUrl: `https://github.com/${repoFullName}/actions`,
  };

  // Clear pendingJob so plaintext token is never persisted.
  await chrome.storage.local.remove('pendingJob');
  await chrome.storage.local.set({ lastResult, trackedTokens });
  await updatePatExpiryBadge();

  return lastResult;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Reject any message not originating from this extension.
  if (sender.id !== chrome.runtime.id) {
    sendResponse({ ok: false, error: 'Unauthorized sender.' });
    return false;
  }

  (async () => {
    try {
      switch (msg?.type) {
        case 'VALIDATE_GITHUB_TOKEN': {
          const token = (msg.token || '').trim();
          if (!token) throw new Error('Please enter a GitHub Personal Access Token.');
          const user = await validateGitHubToken(token);
          const config = await getConfig();
          const passphrase = (msg.passphrase || '').trim();

          const nextConfig = {
            ...config,
            githubUser: user,
          };

          if (passphrase) {
            nextConfig.encryptedGithubToken = await encryptSecret(token, passphrase);
            delete nextConfig.githubToken;
            await chrome.storage.session.set({ unlockedGithubToken: token });
          } else {
            nextConfig.githubToken = token;
            delete nextConfig.encryptedGithubToken;
            await chrome.storage.session.remove('unlockedGithubToken');
          }

          await chrome.storage.local.set({ config: nextConfig });
          sendResponse({ ok: true, user, encrypted: Boolean(passphrase) });
          return;
        }

        case 'UNLOCK_VAULT': {
          const passphrase = (msg.passphrase || '').trim();
          if (!passphrase) throw new Error('Enter your master passphrase.');
          const config = await getConfig();
          if (!config.encryptedGithubToken) throw new Error('No encrypted vault configured.');
          const decrypted = await decryptSecret(config.encryptedGithubToken, passphrase);
          await chrome.storage.session.set({ unlockedGithubToken: decrypted });
          sendResponse({ ok: true });
          return;
        }

        case 'LOCK_VAULT': {
          await chrome.storage.session.remove('unlockedGithubToken');
          sendResponse({ ok: true });
          return;
        }

        case 'CLEAR_CREDENTIALS': {
          await chrome.storage.local.remove(['config', 'draftSetup', 'pendingJob', 'lastResult', 'trackedTokens']);
          await chrome.storage.session.remove('unlockedGithubToken');
          await chrome.action.setBadgeText({ text: '' });
          sendResponse({ ok: true });
          return;
        }

        case 'LIST_REPOS': {
          const githubToken = await getActiveGitHubToken();
          if (!githubToken) throw new Error('Connect or unlock GitHub first.');
          const repos = await listUserRepos(githubToken);
          sendResponse({ ok: true, repos });
          return;
        }

        case 'START_DEPLOY_SETUP': {
          const config = await getConfig();
          const job = {
            ...msg.job,
            orgId: (msg.job?.orgId || config.teamId || '').trim(),
            tokenExpiration: msg.job?.tokenExpiration || config.tokenExpiration || 'never',
            createdAt: Date.now(),
          };

          if (job.existingVercelToken) {
            const existing = job.existingVercelToken.trim();
            delete job.existingVercelToken;
            const result = await runGitHubProvisioning(job, existing);
            sendResponse({ ok: true, mode: 'immediate', result });
            return;
          }

          delete job.existingVercelToken;
          job.status = 'awaiting_token';
          job.tokenName = `gh-${(job.projectName || job.repoFullName?.split('/')[1] || 'deploy')
            .toLowerCase()
            .replace(/[^a-z0-9-]/g, '-')}`;

          await chrome.storage.local.set({ pendingJob: job });
          const tab = await openInNormalWindow(VERCEL_TOKENS_URL);
          sendResponse({ ok: true, mode: 'token_tab', tabId: tab?.id || null, job });
          return;
        }

        case 'OPEN_IN_NORMAL_TAB': {
          const url = String(msg.url || '').trim();
          if (!/^https:\/\//.test(url)) {
            throw new Error('Only https URLs can be opened.');
          }
          const tab = await openInNormalWindow(url);
          sendResponse({ ok: true, tabId: tab?.id || null });
          return;
        }

        case 'VERCEL_TOKEN_CAPTURED': {
          const senderUrl = sender.url || sender.tab?.url || '';
          if (!/^https:\/\/vercel\.com\/account\//.test(senderUrl)) {
            throw new Error('Blocked token capture from unexpected origin.');
          }
          const { pendingJob } = await chrome.storage.local.get('pendingJob');
          if (!pendingJob) {
            throw new Error('No pending deployment setup job found.');
          }
          const result = await runGitHubProvisioning(pendingJob, (msg.token || '').trim());
          sendResponse(result);
          return;
        }

        case 'CANCEL_PENDING_JOB': {
          await chrome.storage.local.remove('pendingJob');
          sendResponse({ ok: true });
          return;
        }

        case 'REFRESH_BADGE': {
          await updatePatExpiryBadge();
          sendResponse({ ok: true });
          return;
        }

        case 'REMOVE_TRACKED_TOKEN': {
          const { trackedTokens = {} } = await chrome.storage.local.get('trackedTokens');
          if (msg.repoFullName && trackedTokens[msg.repoFullName]) {
            delete trackedTokens[msg.repoFullName];
            await chrome.storage.local.set({ trackedTokens });
          }
          await updatePatExpiryBadge();
          sendResponse({ ok: true, trackedTokens });
          return;
        }

        case 'FOCUS_OR_OPEN_POPOUT': {
          const targetUrl = chrome.runtime.getURL('popup/popup.html?window=1');
          const wins = await chrome.windows.getAll({ populate: true });
          const existing = wins.find((w) =>
            w.tabs?.some((t) => t.url === targetUrl || t.pendingUrl === targetUrl),
          );

          if (existing?.id) {
            // Brief delay lets the closing extension popup finish releasing focus first.
            setTimeout(async () => {
              try {
                const update = { focused: true };
                if (existing.state === 'minimized') update.state = 'normal';
                await chrome.windows.update(existing.id, update);
              } catch {
                // Window may have been closed in the meantime.
              }
            }, 60);
            sendResponse({ ok: true, reused: true });
            return;
          }

          await chrome.windows.create({
            url: targetUrl,
            type: 'popup',
            width: 420,
            height: 660,
            focused: true,
          });
          sendResponse({ ok: true, reused: false });
          return;
        }

        default:
          sendResponse({ ok: false, error: `Unknown message type: ${msg?.type}` });
      }
    } catch (err) {
      const errorMsg = err?.message || String(err);
      if (msg?.type === 'VERCEL_TOKEN_CAPTURED') {
        await chrome.storage.local.set({
          lastResult: { ok: false, error: errorMsg, finishedAt: Date.now() },
        });
        await chrome.storage.local.remove('pendingJob');
      }
      sendResponse({ ok: false, error: errorMsg });
    }
  })();

  return true; // keep channel open for async response
});
