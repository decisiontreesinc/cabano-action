import { spawn } from 'node:child_process';

import { extractPreviewId, findCabanoComment, renderPreviewComment } from './comment.js';
import {
  addMask,
  createGitHubClient,
  getBoolInput,
  getInput,
  info,
  readEventContext,
  setFailed,
  setOutput,
  warning,
  writeSummary,
} from './github.js';

export function buildShareArgs(opts) {
  const pkg = opts.cabanoVersion && opts.cabanoVersion !== 'latest'
    ? `cabano@${opts.cabanoVersion}`
    : 'cabano';

  const args = ['-y', pkg, 'share'];
  if (opts.path && opts.path !== '.') args.push(opts.path);
  if (opts.previewId) args.push('--preview', opts.previewId);
  if (opts.remote === true) args.push('--remote');
  if (opts.scheme) args.push('--scheme', opts.scheme);
  if (opts.workspace) args.push('--workspace', opts.workspace);
  if (opts.project) args.push('--project', opts.project);
  if (opts.configuration) args.push('--configuration', opts.configuration);
  if (opts.name) args.push('--name', opts.name);
  if (opts.wait === false) args.push('--no-wait');
  if (opts.apiUrl) args.push('--api-url', opts.apiUrl);
  args.push('--json');
  return args;
}

/**
 * Parse JSON printed by `cabano share --json`. Tolerates any leading npx
 * installation noise before the final JSON object.
 */
export function parseShareOutput(stdout) {
  const text = (stdout || '').trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function defaultExec(command, args, { env }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
    child.stderr.on('data', (chunk) => {
      const s = chunk.toString();
      stderr += s;
      process.stderr.write(s);
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

export async function runAction({
  env = process.env,
  execImpl = defaultExec,
  fetchImpl = globalThis.fetch,
  stdout = process.stdout,
} = {}) {
  const apiKey = getInput('api-key', env) || (env.CABANO_API_KEY || '').trim();
  if (!apiKey) {
    setFailed(
      'Missing Cabano API key. Pass the `api-key` input or set the CABANO_API_KEY secret (create one at https://cabano.app/console/api-keys).',
      stdout,
    );
    return { ok: false };
  }
  addMask(apiKey, stdout);

  const path = getInput('path', env) || '.';
  const explicitPreview = getInput('preview', env);
  const remoteRaw = getInput('remote', env).toLowerCase();
  const remote = remoteRaw === 'true' ? true : remoteRaw === 'false' ? false : undefined;
  const scheme = getInput('scheme', env);
  const workspace = getInput('workspace', env);
  const project = getInput('project', env);
  const configuration = getInput('configuration', env);
  const explicitName = getInput('name', env);
  const wait = getBoolInput('wait', true, env);
  const shouldComment = getBoolInput('comment', true, env);
  const githubToken = getInput('github-token', env) || (env.GITHUB_TOKEN || '').trim();
  const cabanoVersion = getInput('cabano-version', env) || 'latest';
  const apiUrl = getInput('api-url', env) || (env.CABANO_API_URL || '').trim();

  const ctx = readEventContext(env);
  const canComment = Boolean(shouldComment && githubToken && ctx.owner && ctx.repo && ctx.pullNumber);
  const gh = canComment ? createGitHubClient({ token: githubToken, apiUrl: ctx.apiUrl, fetchImpl }) : null;

  let existingComment = null;
  let previewId = explicitPreview;

  if (gh) {
    try {
      const comments = await gh.listIssueComments(ctx.owner, ctx.repo, ctx.pullNumber);
      existingComment = findCabanoComment(comments);
      if (!previewId && existingComment) {
        previewId = extractPreviewId(existingComment.body);
        if (previewId) info(`Reusing existing PR preview ${previewId}`, stdout);
      }
    } catch (err) {
      warning(`Could not read existing PR comments (${err.message}). Continuing without comment reuse.`, stdout);
    }
  }

  const name = explicitName || (ctx.pullNumber ? `PR #${ctx.pullNumber}${ctx.branch ? ` — ${ctx.branch}` : ''}` : '');

  const args = buildShareArgs({
    path,
    previewId,
    remote,
    scheme,
    workspace,
    project,
    configuration,
    name,
    wait,
    cabanoVersion,
    apiUrl,
  });

  const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  info(`Running: npx ${args.join(' ')}`, stdout);

  const cliEnv = {
    ...env,
    CABANO_API_KEY: apiKey,
    ...(apiUrl ? { CABANO_API_URL: apiUrl } : {}),
  };

  const result = await execImpl(npxCmd, args, { env: cliEnv });
  const data = parseShareOutput(result.stdout);

  if (!data) {
    const details = (result.stderr || result.stdout || '').trim().slice(0, 1000);
    setFailed(`Cabano CLI exited with code ${result.code}${details ? `:\n${details}` : ''}`, stdout);
    return { ok: false, exitCode: result.code };
  }

  const finalPreviewId = data.id || previewId || '';
  const shareUrl = data.share_url || '';
  const status = data.status || (result.code === 0 ? 'running' : 'failed');
  const openComments = typeof data.open_comments === 'number' ? data.open_comments : 0;
  const errorMessage = data.error || '';

  setOutput('preview-id', finalPreviewId, env);
  setOutput('share-url', shareUrl, env);
  setOutput('status', status, env);
  setOutput('open-comments', openComments, env);

  const markdown = renderPreviewComment({
    previewId: finalPreviewId,
    shareUrl,
    status,
    openComments,
    error: errorMessage,
    sha: ctx.sha,
    branch: ctx.branch,
  });

  writeSummary(markdown, env);

  if (gh) {
    try {
      if (existingComment) {
        await gh.updateIssueComment(ctx.owner, ctx.repo, existingComment.id, markdown);
        info(`Updated PR #${ctx.pullNumber} preview comment.`, stdout);
      } else {
        await gh.createIssueComment(ctx.owner, ctx.repo, ctx.pullNumber, markdown);
        info(`Posted PR #${ctx.pullNumber} preview comment.`, stdout);
      }
    } catch (err) {
      warning(
        `Could not post PR comment (${err.message}). Make sure your workflow grants \`permissions: { pull-requests: write }\`.`,
        stdout,
      );
    }
  }

  if (result.code !== 0 || status === 'build_failed' || status === 'failed') {
    setFailed(errorMessage || `Cabano preview failed (status: ${status}).`, stdout);
    return { ok: false, data };
  }

  info(`Live iPhone preview ready: ${shareUrl}`, stdout);
  return { ok: true, data };
}
