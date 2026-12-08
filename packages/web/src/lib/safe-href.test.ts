import { describe, expect, it } from 'vitest';
import { safeHref } from './safe-href';

describe('safeHref', () => {
  it('keeps http(s) URLs', () => {
    expect(safeHref('https://demo.trace.adventurous.systems/marketplace?q=brick')).toBe(
      'https://demo.trace.adventurous.systems/marketplace?q=brick',
    );
    expect(safeHref('http://localhost:3000/dashboard')).toBe('http://localhost:3000/dashboard');
  });

  it('keeps a same-site path, as the seeded demo feedback stores', () => {
    expect(safeHref('/marketplace')).toBe('/marketplace');
    expect(safeHref('/passport/abc?tab=history#events')).toBe('/passport/abc?tab=history#events');
  });

  it('refuses script and data URLs, whatever their case or padding', () => {
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('  JavaScript:alert(1)')).toBeNull();
    expect(safeHref('java\tscript:alert(1)')).toBeNull();
    expect(safeHref('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(safeHref('vbscript:msgbox(1)')).toBeNull();
  });

  it('refuses a path that leaves the site', () => {
    expect(safeHref('//evil.example/x')).toBeNull();
    expect(safeHref('/\\evil.example/x')).toBeNull();
  });

  it('returns null for empty or unparseable values', () => {
    expect(safeHref(null)).toBeNull();
    expect(safeHref(undefined)).toBeNull();
    expect(safeHref('   ')).toBeNull();
    expect(safeHref('not a url')).toBeNull();
  });
});
