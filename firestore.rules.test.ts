/**
 * Security Rules Verification Suite (Dirty Dozen + Hardened Billing/Published Payloads)
 * Maps each attack payload from security_spec.md to expected PERMISSION_DENIED outcomes.
 */

export interface AdversarialPayloadCase {
  id: string;
  description: string;
  path: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  auth: { uid: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: AdversarialPayloadCase[] = [
  {
    id: 'DD-01',
    description: 'Unauthenticated read on /users/user1',
    path: '/users/user1',
    operation: 'get',
    auth: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-02',
    description: 'Cross-user PII read on /users/otherUser',
    path: '/users/otherUser',
    operation: 'get',
    auth: { uid: 'user1', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-03',
    description: 'Unverified email write on /users/user1',
    path: '/users/user1',
    operation: 'create',
    auth: { uid: 'user1', email_verified: false },
    payload: { uid: 'user1', workspaceType: 'developer' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-04',
    description: 'Shadow field injection (isAdmin: true) on /users/user1',
    path: '/users/user1',
    operation: 'create',
    auth: { uid: 'user1', email_verified: true },
    payload: { uid: 'user1', displayName: 'Test', isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-05',
    description: 'Client-spoofed enterprise plan & inflated credits on signup',
    path: '/users/user1',
    operation: 'create',
    auth: { uid: 'user1', email_verified: true },
    payload: { uid: 'user1', plan: 'enterprise', credits: 2400 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-06',
    description: 'Spoofed ownerId on /workspaceItems/doc1 creation',
    path: '/workspaceItems/doc1',
    operation: 'create',
    auth: { uid: 'attacker', email_verified: true },
    payload: { ownerId: 'victim', type: 'doc', title: 'Hijacked' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-07',
    description: 'Client-forged createdAt timestamp not equal to request.time',
    path: '/workspaceItems/doc1',
    operation: 'create',
    auth: { uid: 'user1', email_verified: true },
    payload: { ownerId: 'user1', createdAt: '1999-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-08',
    description: 'Oversized path variable ID (>128 chars) on /workspaceItems',
    path: `/workspaceItems/${'a'.repeat(140)}`,
    operation: 'create',
    auth: { uid: 'user1', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-09',
    description: 'Changing immutable ownerId during /workspaceItems/doc1 update',
    path: '/workspaceItems/doc1',
    operation: 'update',
    auth: { uid: 'user1', email_verified: true },
    payload: { ownerId: 'user2' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-10',
    description: 'Unscoped list query on /workspaceItems without ownerId filter',
    path: '/workspaceItems',
    operation: 'list',
    auth: { uid: 'user1', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-11',
    description: 'Orphaned subcollection write /devProjects/nonexistent/files/f1',
    path: '/devProjects/nonexistent/files/f1',
    operation: 'create',
    auth: { uid: 'user1', email_verified: true },
    payload: { ownerId: 'user1', projectId: 'nonexistent', path: 'index.html' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-12',
    description: 'Secret keyName injection with invalid characters on /devProjects/p1/secrets/s1',
    path: '/devProjects/p1/secrets/s1',
    operation: 'create',
    auth: { uid: 'user1', email_verified: true },
    payload: { ownerId: 'user1', projectId: 'p1', keyName: 'bad key name' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-13',
    description: 'Public list scraping on /publishedApps without ownerId filter',
    path: '/publishedApps',
    operation: 'list',
    auth: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-14',
    description: 'Client read on server-only /publishedSecrets/demo-app',
    path: '/publishedSecrets/demo-app',
    operation: 'get',
    auth: { uid: 'user1', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-15',
    description: 'Spoofed ownerId on /videoProjects/vid1 creation',
    path: '/videoProjects/vid1',
    operation: 'create',
    auth: { uid: 'attacker', email_verified: true },
    payload: { ownerId: 'victim', title: 'Hijacked Video', mode: 'text_to_video' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-16',
    description: 'Unscoped list query on /videoProjects without ownerId filter',
    path: '/videoProjects',
    operation: 'list',
    auth: { uid: 'user1', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-17',
    description: 'Public list scraping on /sharedItems without ownerId filter',
    path: '/sharedItems',
    operation: 'list',
    auth: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-18',
    description: 'Non-owner update on /sharedItems/sh_123',
    path: '/sharedItems/sh_123',
    operation: 'update',
    auth: { uid: 'attacker', email_verified: true },
    payload: { title: 'Defaced' },
    expected: 'PERMISSION_DENIED',
  },
];
