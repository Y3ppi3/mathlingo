import { afterEach, describe, expect, it } from 'vitest';
import { clearCsrfToken, scopeForUrl } from './csrf';

describe('csrf scope', () => {
  afterEach(() => {
    clearCsrfToken();
    window.history.pushState({}, '', '/');
  });

  it('uses the staff session for admin endpoints', () => {
    expect(scopeForUrl('/admin/users')).toBe('admin');
  });

  it('uses the student session for student endpoints', () => {
    expect(scopeForUrl('/api/me/update')).toBe('user');
  });

  it('uses the staff session for any request made from the admin panel', () => {
    expect(scopeForUrl('/gamification/maps/1')).toBe('user');
    window.history.pushState({}, '', '/admin/gamification');
    expect(scopeForUrl('/gamification/maps/1')).toBe('admin');
    expect(scopeForUrl('/api/tasks/')).toBe('admin');
  });
});
