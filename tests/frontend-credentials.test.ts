import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Workspace} from '../shared/contracts.ts';
import {CredentialsView} from '../src/components/workspace/CredentialsView.tsx';

function makeWorkspace(credentials: Workspace['credentials'], count: number | null): Workspace {
  return {
    id: 'wb-cred',
    slug: 'Credential Workspace',
    available: true,
    metadata: {},
    repositories: [],
    specifications: [],
    artifacts: [],
    relationships: [],
    unresolved: [],
    timelines: [],
    notes: [],
    rules: [],
    counts: {specifications: 0, notes: 0, rules: 0, credentials: count},
    specificationCounts: null,
    latestSpec: null,
    latestCommit: null,
    activity: [],
    credentials,
    diagnostics: [],
  };
}

test('CredentialsView renders explicit colgroup, human column headers, closed-field filtering, and humanized withheld footer', () => {
  const workspace = makeWorkspace(
    {
      state: 'available',
      reason: '',
      generatedAt: '2026-12-14T06:00:00Z',
      entries: [
        {
          id: 'cred-deploy',
          severity: 'high',
          operation: 'ssh-deploy',
          credential_kind: 'ssh_key',
          secret_value: 'SUPER_SECRET_KEY_MATERIAL',
          password: 'do-not-render-password',
        },
        {
          id: 'cred-registry',
          operation: 'npm-publish',
          credential_kind: 'api_token',
        },
      ],
    },
    2,
  );

  const html = renderToStaticMarkup(createElement(CredentialsView, {workspace}));

  // Explicit table class and colgroup columns in canonical order
  assert.match(html, /class="data-table credentials-table"/);
  assert.match(
    html,
    /<colgroup><col class="c-id"\/><col class="c-severity"\/><col class="c-operation"\/><col class="c-kind"\/><\/colgroup>/,
  );

  // Human column headers instead of raw snake_case keys
  assert.match(html, /<th[^>]*scope="col"[^>]*>.*>ID<.*<\/th>/);
  assert.match(html, /<th[^>]*scope="col"[^>]*>.*>Severity<.*<\/th>/);
  assert.match(html, /<th[^>]*scope="col"[^>]*>.*>Operation<.*<\/th>/);
  assert.match(html, /<th[^>]*scope="col"[^>]*>.*>Credential kind<.*<\/th>/);
  assert.doesNotMatch(html, /credential_kind/);

  // Public values rendered, absent cell marked clearly, secret fields strictly excluded
  assert.match(html, /cred-deploy/);
  assert.match(html, /ssh-deploy/);
  assert.match(html, /Not present/);
  assert.doesNotMatch(html, /SUPER_SECRET_KEY_MATERIAL/);
  assert.doesNotMatch(html, /do-not-render-password/);
  assert.doesNotMatch(html, /secret_value/);

  // Humanized omitted-fields footer
  assert.match(
    html,
    /2 additional fields are omitted; only ID, Severity, Operation, Credential kind are shown\./,
  );
});

test('CredentialsView handles subset columns, empty index, and unavailable index cleanly without raw JSON leaks', () => {
  const subset = makeWorkspace(
    {
      state: 'available',
      reason: '',
      entries: [
        {
          id: 'cred-nested',
          credential_kind: {label: 'Bearer token'},
          extra_internal: 'hidden-value',
        },
      ],
    },
    1,
  );
  const subsetHtml = renderToStaticMarkup(createElement(CredentialsView, {workspace: subset}));
  assert.match(subsetHtml, /<colgroup><col class="c-id"\/><col class="c-kind"\/><\/colgroup>/);
  assert.match(subsetHtml, /Bearer token/);
  assert.doesNotMatch(subsetHtml, /hidden-value/);
  assert.doesNotMatch(subsetHtml, /\{&quot;|{"/);
  assert.match(
    subsetHtml,
    /1 additional field is omitted; only ID, Severity, Operation, Credential kind are shown\./,
  );

  const empty = makeWorkspace({state: 'available', reason: '', entries: []}, 0);
  const emptyHtml = renderToStaticMarkup(createElement(CredentialsView, {workspace: empty}));
  assert.match(emptyHtml, /The safe index contains no entries\./);
  assert.doesNotMatch(emptyHtml, /<table/);

  const unavailable = makeWorkspace(
    {state: 'unavailable', reason: 'Credential index missing', entries: []},
    null,
  );
  const unavailableHtml = renderToStaticMarkup(createElement(CredentialsView, {workspace: unavailable}));
  assert.match(unavailableHtml, /Credential index missing/);
  assert.doesNotMatch(unavailableHtml, /<table/);
});
