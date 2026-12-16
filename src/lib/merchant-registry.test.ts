import { describe, expect, it } from 'vitest';
import { matchesAnyConcept, suggestCategories } from './category-suggest';
import { buildHintRow, hintToCsv, isLegalEntity } from './merchant-registry';

const line = (rnc: string, legal: string, trade: string, activity: string, state = 'ACTIVO') =>
  `${rnc}|${legal}|${trade}|${activity}| | | | |01/01/2010|${state}|NORMAL`;

describe('isLegalEntity', () => {
  it('reconoce formas societarias y no personas', () => {
    expect(isLegalEntity('FARMACIA MARLYN MARIA SRL')).toBe(true);
    expect(isLegalEntity('EDESUR DOMINICANA SA')).toBe(true);
    expect(isLegalEntity('COMPANIA DOMINICANA DE TELEFONOS S A')).toBe(true);
    expect(isLegalEntity('JUAN CARLOS HERNANDEZ MARIANO')).toBe(false);
  });
});

describe('buildHintRow', () => {
  it('guarda un comercio reconocido con su nombre comercial', () => {
    expect(buildHintRow(line('132547942', 'FARMACIA MARLYN MARIA SRL', 'FARMACIA MARLYN MARIA', 'VENTA AL POR MENOR DE PRODUCTO'))).toEqual({
      rnc: '132547942',
      label: 'FARMACIA MARLYN MARIA',
      activity: 'VENTA AL POR MENOR DE PRODUCTO',
    });
  });
  it('actividad cortada: "combusti" basta; persona sin nombre comercial no deja su nombre', () => {
    const r = buildHintRow(line('501691675', 'LEON DE LLUBERES ALBA CELESTE', '', 'VENTA AL POR MENOR DE COMBUSTI'));
    expect(r).toEqual({ rnc: '501691675', label: '', activity: 'VENTA AL POR MENOR DE COMBUSTI' });
  });
  it('descarta cedulas (11 digitos), suspendidos, lineas rotas y comercios sin tipo de gasto reconocido', () => {
    expect(buildHintRow(line('00300749256', 'PERSONA', 'FARMACIA X', 'VENTA'))).toBeNull();
    expect(buildHintRow(line('132547942', 'X SRL', 'FARMACIA X', 'VENTA', 'SUSPENDIDO'))).toBeNull();
    expect(buildHintRow('basura')).toBeNull();
    expect(buildHintRow(line('101011939', 'DELTA COMERCIAL SA', 'DELTA COMERCIAL', 'VENTA DE VEHÍCULOS AUTOMOTORES'))).toBeNull();
  });
  it('no arrastra el nombre de una persona como etiqueta', () => {
    const r = buildHintRow(line('530787391', 'ALBERTO BAGNASCO', '', 'FARMACIA'));
    expect(r?.label).toBe('');
  });
  it('limpia separadores y recorta', () => {
    const r = buildHintRow(line('132547942', 'X SRL', 'FARMACIA "LA   ESQUINA"', 'FARMACIA'));
    expect(r?.label).toBe('FARMACIA LA ESQUINA');
  });
});

describe('hintToCsv', () => {
  it('escapa comillas', () => {
    expect(hintToCsv({ rnc: '132547942', label: 'A "B"', activity: 'X' })).toBe('132547942,"A ""B""","X"');
  });
});

describe('matchesAnyConcept y merchantText', () => {
  it('reconoce tipos de gasto y rechaza lo ajeno', () => {
    expect(matchesAnyConcept('DISTRIBUCIÓN DE ENERGÍA ELÉCTR')).toBe(true);
    expect(matchesAnyConcept('VENTA AL POR MENOR EN HIPERMER')).toBe(true);
    expect(matchesAnyConcept('SERVICIOS DE COMUNICACIÓN POR')).toBe(true);
    expect(matchesAnyConcept('CONSTR. REFORMA Y REPARACIÓN D')).toBe(false);
    expect(matchesAnyConcept('')).toBe(false);
  });
  it('el texto del comercio sugiere la categoria de la pareja (media confianza)', () => {
    const cats = [
      { id: 'c-sal', name: 'Salud' },
      { id: 'c-tra', name: 'Transporte' },
    ];
    const s = suggestCategories({ categories: cats, merchantText: 'FARMACIA REDENI VENTA AL POR MENOR DE PRODUCTO' });
    expect(s[0]).toEqual({ categoryId: 'c-sal', reason: 'keyword', confidence: 'medium' });
    const g = suggestCategories({ categories: cats, merchantText: 'VENTA AL POR MENOR DE COMBUSTI' });
    expect(g[0]?.categoryId).toBe('c-tra');
  });
});
