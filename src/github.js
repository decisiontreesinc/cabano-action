import { appendFileSync, readFileSync } from 'node:fs';
import { EOL } from 'node:os';

/**
 * Zero-dependency GitHub Actions runtime helpers (Node 20+).
 */
export function getInput(name, env = process.env) {
  const key = `INPUT_${name.replace(/ /g, '_').toUpperCase()}`;
  return (env[key] ?? '').trim();
}

export function getBoolInput(name, defaultValue = false, env = process.env) {
  const raw = getInput(name, env).toLowerCase();
  if (!raw) return defaultValue;
  if (raw === 'true' || raw === '1' || raw === 'yes') return true;
  if (raw === 'false' || raw === '0' || raw === 'no') return false;
  throw new Error(`Invalid boolean value for input "${name}": ${raw}`);
}

export function addMask(value, stdout = process.stdout) {
  if (value) stdout.write(`::add-mask::${escapeCommandValue(value)}${EOL}`);
}

export function info(message, stdout = process.stdout) {
  stdout.write(`${message}${EOL}`);
}

export function warning(message, stdout = process.stdout) {
  stdout.write(`::warning::${escapeCommandValue(message)}${EOL}`);
}

export function setFailed(message, stdout = process.stdout) {
  stdout.write(`::error::${escapeCommandValue(message)}${EOL}`);
  process.exitCode = 1;
}

export function setOutput(name, value, env = process.env) {
  const filePath = env.GITHUB_OUTPUT;
  const serialized = value == null ? '' : String(value);
  if (!filePath) return;
  const delimiter = `ghadelimiter_${Math.random().toString(36).slice(2)}`;
  appendFileSync(filePath, `${name}<<${delimiter}${EOL}${serialized}${EOL}${delimiter}${EOL}`, 'utf8');
}

export function writeSummary(markdown, env = process.env) {
  const filePath = env.GITHUB_STEP_SUMMARY;
  if (!filePath) return;
  appendFileSync(filePath, `${markdown}${EOL}`, 'utf8');
}

function escapeCommandValue(value) {
  return String(value).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

/**
 * Read pull request metadata from the GitHub event payload when available.
 */
export function readEventContext(env = process.env) {
  const repository = env.GITHUB_REPOSITORY || '';
  const [owner = '', repo = ''] = repository.split('/');
  const sha = env.GITHUB_SHA || '';
  const refName = env.GITHUB_HEAD_REF || env.GITHUB_REF_NAME || '';
  const apiUrl = (env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');

  let pullNumber = null;
  let prHeadSha = '';
  let prBranch = refName;
  const eventPath = env.GITHUB_EVENT_PATH;
  if (eventPath) {
    try {
      const payload = JSON.parse(readFileSync(eventPath, 'utf8'));
      const pr = payload.pull_request;
      if (pr && typeof pr.number === 'number') {
        pullNumber = pr.number;
        prHeadSha = pr.head?.sha || '';
        prBranch = pr.head?.ref || prBranch;
      }
    } catch {
      // Non-PR or unreadable event payload; fall back to env metadata.
    }
  }

  return {
    owner,
    repo,
    pullNumber,
    sha: prHeadSha || sha,
    branch: prBranch,
    apiUrl,
  };
}

/**
 * Minimal GitHub REST API client for PR sticky comments.
 */
export function createGitHubClient({ token, apiUrl = 'https://api.github.com', fetchImpl = globalThis.fetch }) {
  const base = apiUrl.replace(/\/+$/, '');
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'cabano-github-action',
  };

  async function request(method, path, body) {
    const res = await fetchImpl(`${base}${path}`, {
      method,
      headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`GitHub API ${method} ${path} failed (${res.status}): ${text.slice(0, 300)}`);
    }
    return res.json();
  }

  return {
    async listIssueComments(owner, repo, issueNumber) {
      const comments = [];
      for (let page = 1; page <= 5; page += 1) {
        const batch = await request(
          'GET',
          `/repos/${owner}/${repo}/issues/${issueNumber}/comments?per_page=100&page=${page}`,
        );
        if (!Array.isArray(batch) || batch.length === 0) break;
        comments.push(...batch);
        if (batch.length < 100) break;
      }
      return comments;
    },
    createIssueComment(owner, repo, issueNumber, body) {
      return request('POST', `/repos/${owner}/${repo}/issues/${issueNumber}/comments`, { body });
    },
    updateIssueComment(owner, repo, commentId, body) {
      return request('PATCH', `/repos/${owner}/${repo}/issues/comments/${commentId}`, { body });
    },
  };
}
