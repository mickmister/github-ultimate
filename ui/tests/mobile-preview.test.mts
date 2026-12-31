import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approvedMobilePreview, MobilePreviewAuthority } from '../src/reviews/mobile-preview-policy.ts';

const url = 'http://127.0.0.1:4173/preview?variant=1';
const document = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const next = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const previews = [{ id: 'chosen', url, label: 'Fixture', sources: ['request'] }];
const message = (session: string, id = document, request = document) => JSON.stringify({ type: 'editcopy-document', session, request, document: id });

void test('native selection requires current discovery, exact approved origin and never the app origin', () => {
  assert.equal(approvedMobilePreview('chosen', previews, ['http://127.0.0.1:4173'], 'https://app.invalid')?.url, url);
  for (const id of ['unknown', url]) assert.equal(approvedMobilePreview(id, previews, ['http://127.0.0.1:4173'], 'https://app.invalid'), undefined);
  assert.equal(approvedMobilePreview('chosen', previews, [], 'https://app.invalid'), undefined);

  for (const query of ['token', 'Access_Token', 'secret', 'password']) {
    const secret = `http://127.0.0.1:4173/preview?${query}=nope`;

    assert.equal(approvedMobilePreview('chosen', [{ ...previews[0], url: secret }], ['http://127.0.0.1:4173'], 'https://app.invalid'), undefined);
  }

  assert.equal(approvedMobilePreview('chosen', previews, ['http://127.0.0.1:4173'], url), undefined);

  for (const bad of ['javascript:alert(1)', 'alohak-v3://review-canvas', 'file:///private/x', 'https://user:password@site.invalid/']) {
    assert.equal(approvedMobilePreview('chosen', [{ ...previews[0], url: bad }], [bad], 'https://app.invalid'), undefined);
  }
});
void test('native authority fences loading, redirect, stale document, wrong session and terminal revocation', () => {
  const owner = new MobilePreviewAuthority(url, 'session');

  assert.equal(owner.activation(), undefined);
  assert.equal(owner.accept(url, message('session')), false);
  assert.equal(owner.loaded(url, document), true);
  assert.equal(owner.accept(url, message('old-session')), false);
  assert.equal(owner.accept(url + '#changed', message('session')), false);
  assert.equal(owner.accept(url, message('session', next, next)), false);
  assert.equal(owner.accept(url, message('session')), true);
  assert.equal(owner.activation(), document);
  owner.start(url);
  assert.equal(owner.activation(), undefined);
  assert.equal(owner.accept(url, message('session')), false);
  owner.loaded(url, next);
  assert.equal(owner.accept(url, message('session')), false);
  assert.equal(owner.accept(url, message('session', next, next)), true);
  owner.start('https://other.invalid/redirect');
  assert.equal(owner.loaded(url, document), false);
  assert.equal(owner.accept(url, message('session')), false);
  assert.equal(owner.activation(), undefined);
  const stopped = new MobilePreviewAuthority(url, 'session');

  stopped.revoke();
  assert.equal(stopped.loaded(url, document), false);
});
