import { describe, expect, it } from 'vitest';
import { formatText, translations } from '../src/i18n/translations.ts';

function keyPaths(value: unknown, prefix = ''): string[] {
  if (!value || typeof value !== 'object') return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    keyPaths(child, prefix ? `${prefix}.${key}` : key),
  );
}

describe('translations', () => {
  it('has the same keys in Vietnamese and English', () => {
    expect(keyPaths(translations.en).sort()).toEqual(keyPaths(translations.vi).sort());
  });

  it('has no empty text', () => {
    for (const lang of ['vi', 'en'] as const) {
      const empty = keyPaths(translations[lang]).filter((path) => {
        const text = path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], translations[lang]);
        return typeof text === 'string' && text.trim() === '';
      });
      expect(empty, lang).toEqual([]);
    }
  });

  it('fills variables and leaves unknown ones untouched', () => {
    expect(formatText('{count} lượt, {missing}', { count: 3 })).toBe('3 lượt, {missing}');
  });
});
