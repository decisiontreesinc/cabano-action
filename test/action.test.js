import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';

import { buildMarker, extractPreviewId, findCabanoComment, renderPreviewComment } from '../src/comment.js';
import { buildShareArgs, parseShareOutput, runAction } from '../src/runner.js';

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), 'cabano-gha-'));
}

function makeStdout() {
  let buf = '';
  return {
    write(chunk) { buf += chunk; },
    text() { return buf; },
  };
}

describe('comment helpers', () => {
  it('embeds and extracts preview ID from sticky comment marker', () => {
    const body = renderPreviewComment({
      previewId: 'prv_9f8e7d6c',
      shareUrl: 'https://cabano.app/s/k8m2x9p4',
      status: 'running',
      openComments: 2,
      sha: 'abcdef1234567890',
      branch: 'feat/checkout',
    });
    assert.ok(body.includes(buildMarker('prv_9f8e7d6c')));
    assert.equal(extractPreviewId(body), 'prv_9f8e7d6c');
    assert.ok(body.includes('https://cabano.app/s/k8m2x9p4'));
    assert.ok(body.includes('`abcdef1` (`feat/checkout`)'));
    assert.ok(body.includes('npx -y cabano feedback prv_9f8e7d6c'));
  });

  it('finds the most recent Cabano sticky comment in a PR thread', () => {
    const found = findCabanoComment([
      { id: 1, body: 'Looks good!' },
      { id: 2, body: '<!-- cabano-preview:prv_old111 -->\nold' },
      { id: 3, body: '<!-- cabano-preview:prv_new222 -->\nnew' },
    ]);
    assert.equal(found?.id, 3);
    assert.equal(extractPreviewId(found.body), 'prv_new222');
  });

  it('renders compiler errors cleanly when a build fails', () => {
    const body = renderPreviewComment({
      previewId: 'prv_abc123',
      shareUrl: 'https://cabano.app/s/abc123',
      status: 'build_failed',
      error: 'Sources/CheckoutView.swift:42: error: cannot find type Foo in scope',
      sha: '1234567890',
    });
    assert.ok(body.includes('Build failed'));
    assert.ok(body.includes('previous working build is still live'));
    assert.ok(body.includes('CheckoutView.swift:42'));
  });
});

describe('CLI arg & output helpers', () => {
  it('builds share args with all optional flags', () => {
    const args = buildShareArgs({
      path: './ios/MyApp.app',
      previewId: 'prv_1234',
      remote: true,
      scheme: 'MyApp',
      workspace: 'MyApp.xcworkspace',
      configuration: 'Release',
      name: 'PR #42',
      wait: false,
      cabanoVersion: '0.1.4',
      apiUrl: 'https://staging.cabano.app',
    });
    assert.deepEqual(args, [
      '-y',
      'cabano@0.1.4',
      'share',
      './ios/MyApp.app',
      '--preview', 'prv_1234',
      '--remote',
      '--scheme', 'MyApp',
      '--workspace', 'MyApp.xcworkspace',
      '--configuration', 'Release',
      '--name', 'PR #42',
      '--no-wait',
      '--api-url', 'https://staging.cabano.app',
      '--json',
    ]);
  });

  it('parses JSON even when preceded by npx download output', () => {
    const parsed = parseShareOutput('npm warn exec ...\n{\n  "id": "prv_123",\n  "share_url": "https://cabano.app/s/xyz"\n}\n');
    assert.equal(parsed.id, 'prv_123');
    assert.equal(parsed.share_url, 'https://cabano.app/s/xyz');
  });
});

describe('runAction end-to-end', () => {
  const dirs = [];
  afterEach(() => {
    process.exitCode = 0;
    while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
  });

  it('posts a new sticky PR comment, sets outputs, and writes step summary', async () => {
    const dir = makeTempDir();
    dirs.push(dir);
    const eventPath = join(dir, 'event.json');
    const outputPath = join(dir, 'output.txt');
    const summaryPath = join(dir, 'summary.md');
    writeFileSync(eventPath, JSON.stringify({
      pull_request: { number: 17, head: { sha: 'deadbeef0000', ref: 'feat/paywall' } },
    }));

    const requests = [];
    const fetchImpl = async (url, init) => {
      requests.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null });
      if (init.method === 'GET') {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(JSON.stringify({ id: 901 }), { status: 201 });
    };

    let capturedArgs = null;
    const execImpl = async (_cmd, args) => {
      capturedArgs = args;
      return {
        code: 0,
        stdout: JSON.stringify({
          id: 'prv_first123',
          status: 'running',
          share_url: 'https://cabano.app/s/live123',
          open_comments: 0,
        }),
        stderr: '',
      };
    };

    const stdout = makeStdout();
    const res = await runAction({
      env: {
        'INPUT_API-KEY': 'cab_secret_key',
        INPUT_REMOTE: 'true',
        'INPUT_GITHUB-TOKEN': 'ghs_token',
        GITHUB_REPOSITORY: 'acme/ios-app',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_OUTPUT: outputPath,
        GITHUB_STEP_SUMMARY: summaryPath,
      },
      execImpl,
      fetchImpl,
      stdout,
    });

    assert.equal(res.ok, true);
    assert.ok(stdout.text().includes('::add-mask::cab_secret_key'));
    assert.ok(capturedArgs.includes('--remote'));
    assert.ok(capturedArgs.includes('PR #17 — feat/paywall'));
    assert.equal(requests.length, 2);
    assert.equal(requests[1].method, 'POST');
    assert.ok(requests[1].body.body.includes('<!-- cabano-preview:prv_first123 -->'));

    const outputs = readFileSync(outputPath, 'utf8');
    assert.ok(outputs.includes('prv_first123'));
    assert.ok(outputs.includes('https://cabano.app/s/live123'));

    const summary = readFileSync(summaryPath, 'utf8');
    assert.ok(summary.includes('Open Live iPhone Preview'));
  });

  it('reuses preview ID from existing sticky PR comment and updates it in place', async () => {
    const dir = makeTempDir();
    dirs.push(dir);
    const eventPath = join(dir, 'event.json');
    writeFileSync(eventPath, JSON.stringify({
      pull_request: { number: 17, head: { sha: 'cafebabe1111', ref: 'feat/paywall' } },
    }));

    const requests = [];
    const fetchImpl = async (url, init) => {
      requests.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null });
      if (init.method === 'GET') {
        return new Response(JSON.stringify([
          { id: 555, body: '<!-- cabano-preview:prv_existing99 -->\nold body' },
        ]), { status: 200 });
      }
      return new Response(JSON.stringify({ id: 555 }), { status: 200 });
    };

    let capturedArgs = null;
    const execImpl = async (_cmd, args) => {
      capturedArgs = args;
      return {
        code: 0,
        stdout: JSON.stringify({
          id: 'prv_existing99',
          status: 'running',
          share_url: 'https://cabano.app/s/live99',
          open_comments: 3,
        }),
        stderr: '',
      };
    };

    const res = await runAction({
      env: {
        CABANO_API_KEY: 'cab_env_key',
        GITHUB_TOKEN: 'ghs_token',
        GITHUB_REPOSITORY: 'acme/ios-app',
        GITHUB_EVENT_PATH: eventPath,
      },
      execImpl,
      fetchImpl,
      stdout: makeStdout(),
    });

    assert.equal(res.ok, true);
    const previewFlagIdx = capturedArgs.indexOf('--preview');
    assert.ok(previewFlagIdx >= 0);
    assert.equal(capturedArgs[previewFlagIdx + 1], 'prv_existing99');
    assert.equal(requests[1].method, 'PATCH');
    assert.ok(requests[1].url.endsWith('/repos/acme/ios-app/issues/comments/555'));
    assert.ok(requests[1].body.body.includes('3 comments'));
  });

  it('updates sticky comment and fails step when remote build fails', async () => {
    const dir = makeTempDir();
    dirs.push(dir);
    const eventPath = join(dir, 'event.json');
    writeFileSync(eventPath, JSON.stringify({
      pull_request: { number: 18, head: { sha: 'badc0de2222', ref: 'fix/bug' } },
    }));

    const requests = [];
    const fetchImpl = async (url, init) => {
      requests.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : null });
      if (init.method === 'GET') {
        return new Response(JSON.stringify([
          { id: 777, body: '<!-- cabano-preview:prv_keep77 -->\nprev' },
        ]), { status: 200 });
      }
      return new Response(JSON.stringify({ id: 777 }), { status: 200 });
    };

    const execImpl = async () => ({
      code: 1,
      stdout: JSON.stringify({
        id: 'prv_keep77',
        status: 'build_failed',
        share_url: 'https://cabano.app/s/keep77',
        error: 'Sources/App.swift:10: error: missing return',
      }),
      stderr: '',
    });

    const stdout = makeStdout();
    const res = await runAction({
      env: {
        CABANO_API_KEY: 'cab_env_key',
        GITHUB_TOKEN: 'ghs_token',
        GITHUB_REPOSITORY: 'acme/ios-app',
        GITHUB_EVENT_PATH: eventPath,
      },
      execImpl,
      fetchImpl,
      stdout,
    });

    assert.equal(res.ok, false);
    assert.equal(process.exitCode, 1);
    assert.equal(requests[1].method, 'PATCH');
    assert.ok(requests[1].body.body.includes('Sources/App.swift:10'));
    assert.ok(stdout.text().includes('::error::Sources/App.swift:10'));
  });

  it('fails clearly when api-key is missing', async () => {
    const stdout = makeStdout();
    const res = await runAction({ env: {}, stdout });
    assert.equal(res.ok, false);
    assert.equal(process.exitCode, 1);
    assert.ok(stdout.text().includes('Missing Cabano API key'));
  });
});
