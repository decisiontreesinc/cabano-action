const MARKER_PREFIX = '<!-- cabano-preview';
const MARKER_RE = /<!--\s*cabano-preview(?::(prv_[A-Za-z0-9]+))?\s*-->/;

export function buildMarker(previewId = '') {
  return previewId ? `${MARKER_PREFIX}:${previewId} -->` : `${MARKER_PREFIX} -->`;
}

export function findCabanoComment(comments) {
  if (!Array.isArray(comments)) return null;
  for (let i = comments.length - 1; i >= 0; i -= 1) {
    const comment = comments[i];
    if (typeof comment?.body === 'string' && MARKER_RE.test(comment.body)) {
      return comment;
    }
  }
  return null;
}

export function extractPreviewId(commentBody) {
  if (typeof commentBody !== 'string') return '';
  const match = commentBody.match(MARKER_RE);
  return match?.[1] || '';
}

function shortSha(sha) {
  return sha ? sha.slice(0, 7) : '';
}

function statusBadge(status) {
  switch (status) {
    case 'running':
      return 'Live';
    case 'queued':
    case 'starting':
    case 'building':
      return 'Starting (opens when visited)';
    case 'sleeping':
      return 'Ready (wakes on open)';
    case 'build_failed':
      return 'Build failed (previous build still live)';
    case 'failed':
      return 'Failed';
    default:
      return status || 'Updated';
  }
}

export function renderPreviewComment({
  previewId,
  shareUrl,
  status,
  openComments = 0,
  error = '',
  sha = '',
  branch = '',
}) {
  const marker = buildMarker(previewId);
  const lines = [marker, '### Cabano iOS Preview', ''];

  if (status === 'build_failed') {
    lines.push(
      `> **Build failed**${sha ? ` on commit \`${shortSha(sha)}\`` : ''}.`,
      ...(shareUrl ? [`> The previous working build is still live at **${shareUrl}**.`] : []),
      '',
    );
    if (error) {
      lines.push('<details><summary>Compiler errors</summary>', '', '```text', error.trim().slice(0, 3500), '```', '</details>', '');
    }
  } else if (shareUrl) {
    lines.push(`**[Open Live iPhone Preview →](${shareUrl})**`, '');
    lines.push('Tap through this build directly in your browser — no Mac, Xcode, or TestFlight needed. Click **Comment** on the preview to pin feedback directly onto the screen.', '');
  }

  lines.push('| Detail | Value |', '| --- | --- |');
  if (shareUrl) lines.push(`| **Preview URL** | ${shareUrl} |`);
  if (previewId) lines.push(`| **Preview ID** | \`${previewId}\` |`);
  lines.push(`| **Status** | ${statusBadge(status)} |`);
  if (sha) lines.push(`| **Commit** | \`${shortSha(sha)}\`${branch ? ` (\`${branch}\`)` : ''} |`);
  if (typeof openComments === 'number' && openComments > 0) {
    lines.push(`| **Open feedback** | ${openComments} comment${openComments === 1 ? '' : 's'} (\`npx -y cabano feedback ${previewId}\`) |`);
  }

  lines.push(
    '',
    '<sub>Powered by <a href="https://cabano.app">Cabano Cloud</a> — live iOS simulators for coding agents &amp; pull requests.</sub>',
  );

  return lines.join('\n');
}
