import { describe, expect, it } from 'vitest';
import { normalizeText, preselectedSuggestion, suggestCategories } from './category-suggest';

const cats = [
  { id: 'c-ali', name: 'Alimentación' },
  { id: 'c-tra', name: 'Transporte' },
  { id: 'c-sal', name: 'Salud' },
  { id: 'c-luz', name: 'Luz' },
  { id: 'c-hij', name: 'Hijo(a)' },
  { id: 'c-ocio', name: 'Ocio' },
];

describe('normalizeText', () => {
  it('quita acentos, signos y mayusculas', () => {
    expect(normalizeText('  Súper-Mercado, ¡Colmado! ')).toBe('super mercado colmado');
  });
});

describe('suggestCategories', () => {
  it('1. la memoria por comercio manda y es de alta confianza', () => {
    const s = suggestCategories({ categories: cats, merchantCategoryId: 'c-sal', note: 'colmado' });
    expect(s[0]).toEqual({ categoryId: 'c-sal', reason: 'merchant', confidence: 'high' });
    expect(preselectedSuggestion(s)?.categoryId).toBe('c-sal');
  });
  it('ignora una memoria que apunta a una categoria que ya no esta disponible', () => {
    const s = suggestCategories({ categories: cats, merchantCategoryId: 'c-borrada' });
    expect(s).toEqual([]);
  });
  it('2. palabras de la nota hacia las categorias de la pareja', () => {
    const cases: [string, string][] = [
      ['Colmado de la esquina', 'c-ali'],
      ['gasolina', 'c-tra'],
      ['Uber al trabajo', 'c-tra'],
      ['farmacia carol', 'c-sal'],
      ['pago Edesur', 'c-luz'],
      ['pañales', 'c-hij'],
      ['cine y helado', 'c-ocio'],
    ];
    for (const [note, id] of cases) {
      const s = suggestCategories({ categories: cats, note });
      expect(s[0], note).toEqual({ categoryId: id, reason: 'keyword', confidence: 'medium' });
    }
  });
  it('solo sugiere categorias que existen en esa pareja (sin Transporte no hay sugerencia de gasolina)', () => {
    const s = suggestCategories({ categories: cats.filter((c) => c.id !== 'c-tra'), note: 'gasolina' });
    expect(s.find((x) => x.categoryId === 'c-tra')).toBeUndefined();
    expect(s).toEqual([]);
  });
  it('palabras cortas no casan por pedazos ("bar" no es "barato")', () => {
    const s = suggestCategories({ categories: cats, note: 'algo barato' });
    expect(s).toEqual([]);
  });
  it('si la nota dice el nombre de una categoria suya, la sugiere', () => {
    const s = suggestCategories({ categories: cats, note: 'transporte escolar' });
    expect(s[0]?.categoryId).toBe('c-tra');
  });
  it('3. habito: las mas usadas, con confianza baja, y nunca se preseleccionan solas', () => {
    const s = suggestCategories({ categories: cats, recentCategoryIds: ['c-ali', 'c-tra', 'c-ali', 'c-ali', 'c-tra'] });
    expect(s.map((x) => x.categoryId)).toEqual(['c-ali', 'c-tra']);
    expect(s.every((x) => x.confidence === 'low')).toBe(true);
    expect(preselectedSuggestion(s)).toBeNull();
  });
  it('combina capas sin repetir y respeta el maximo', () => {
    const s = suggestCategories({
      categories: cats,
      merchantCategoryId: 'c-ali',
      note: 'gasolina y farmacia',
      recentCategoryIds: ['c-ali', 'c-ocio'],
    });
    expect(s.length).toBe(3);
    expect(new Set(s.map((x) => x.categoryId)).size).toBe(3);
    expect(s[0]?.categoryId).toBe('c-ali');
  });
  it('sin datos no sugiere nada', () => {
    expect(suggestCategories({ categories: cats })).toEqual([]);
    expect(preselectedSuggestion([])).toBeNull();
  });
});
