import { sealSecret, utf8ToBase64 } from './crypto-seal.js';

const GH_API_BASE = 'https://api.github.com';

async function ghFetch(path, token, options = {}) {
  const res = await fetch(`${GH_API_BASE}${path}`, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });

  if (res.status === 204) return null;

  let data = null;
  const text = await res.text();
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { message: text };
  }

  if (!res.ok) {
    const detail = data?.message || res.statusText || `HTTP ${res.status}`;
    let hint = '';
    if (res.status === 403) {
      if (path.includes('/actions/secrets')) {
        hint = ' — Check PAT: include this repo under Repository access and set "Secrets" to Read and write (or Classic PAT with "repo").';
      } else if (path.includes('/contents/.github/workflows')) {
        hint = ' — Check PAT: include this repo and set both "Contents" and "Workflows" to Read and write (or Classic PAT with "repo" + "workflow").';
      } else {
        hint = ' — Check PAT Repository access and permissions (Secrets, Contents, Workflows = Read and write).';
      }
    }
    const err = new Error(`GitHub API ${res.status} (${options.method || 'GET'} ${path}): ${detail}${hint}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }

  return data;
}

export async function validateGitHubToken(token) {
  const user = await ghFetch('/user', token);
  return {
    login: user.login,
    name: user.name || user.login,
    email: user.email || '',
    avatarUrl: user.avatar_url || '',
  };
}

export async function listUserRepos(token) {
  const repos = await ghFetch('/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator,organization_member', token);
  return (repos || []).map((r) => ({
    fullName: r.full_name,
    owner: r.owner?.login || '',
    name: r.name,
    defaultBranch: r.default_branch || 'main',
    private: Boolean(r.private),
  }));
}

export async function getRepoPublicKey(token, repoFullName) {
  return ghFetch(`/repos/${repoFullName}/actions/secrets/public-key`, token);
}

export async function setRepoSecret(token, repoFullName, secretName, secretValue, publicKeyData) {
  const keyData = publicKeyData || (await getRepoPublicKey(token, repoFullName));
  const encryptedValue = sealSecret(secretValue, keyData.key);

  await ghFetch(`/repos/${repoFullName}/actions/secrets/${encodeURIComponent(secretName)}`, token, {
    method: 'PUT',
    body: JSON.stringify({
      encrypted_value: encryptedValue,
      key_id: keyData.key_id,
    }),
  });
}

export async function setAllVercelSecrets(token, repoFullName, { vercelToken, orgId, projectId }) {
  const keyData = await getRepoPublicKey(token, repoFullName);
  const secrets = [
    ['VERCEL_TOKEN', vercelToken],
    ['VERCEL_ORG_ID', orgId],
    ['VERCEL_PROJECT_ID', projectId],
  ];

  for (const [name, value] of secrets) {
    if (!value) throw new Error(`Missing required secret value: ${name}`);
    await setRepoSecret(token, repoFullName, name, value, keyData);
  }
}

export async function upsertWorkflowFile(
  token,
  repoFullName,
  workflowYaml,
  {
    path = '.github/workflows/vercel-deploy.yml',
    branch = 'main',
    message = 'ci: add Vercel production deployment workflow',
  } = {},
) {
  let existingSha = null;
  try {
    const existing = await ghFetch(
      `/repos/${repoFullName}/contents/${path}?ref=${encodeURIComponent(branch)}`,
      token,
    );
    if (existing && existing.sha) {
      existingSha = existing.sha;
    }
  } catch (err) {
    if (err.status !== 404) throw err;
  }

  const body = {
    message: existingSha ? 'ci: update Vercel production deployment workflow' : message,
    content: utf8ToBase64(workflowYaml),
    branch,
  };
  if (existingSha) {
    body.sha = existingSha;
  }

  const res = await ghFetch(`/repos/${repoFullName}/contents/${path}`, token, {
    method: 'PUT',
    body: JSON.stringify(body),
  });

  return {
    created: !existingSha,
    path,
    htmlUrl: res?.content?.html_url || `https://github.com/${repoFullName}/blob/${branch}/${path}`,
  };
}
