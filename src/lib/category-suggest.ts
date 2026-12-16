/**
 * Sugerencia de categoria para un gasto. Logica PURA (sin servidor ni DOM), en capas de mas a menos fiable:
 *  1. Memoria por comercio: la categoria del ultimo gasto de ese RNC (alta confianza).
 *  2. Palabras de la nota (colmado, gasolina, farmacia...) cruzadas con los NOMBRES de las categorias de la pareja
 *     (confianza media). Cada pareja tiene categorias propias, por eso no se asume ninguna: solo se sugiere una
 *     categoria que exista y cuyo nombre case.
 *  3. Habito: las categorias que la pareja mas usa (confianza baja).
 * Nunca decide por la persona: solo ordena y marca. Solo devuelve ids de las categorias recibidas (activas, de la pareja).
 */

export interface SuggestCategory {
  id: string;
  name: string;
}

export type SuggestReason = 'merchant' | 'keyword' | 'habit';
export type SuggestConfidence = 'high' | 'medium' | 'low';

export interface Suggestion {
  categoryId: string;
  reason: SuggestReason;
  confidence: SuggestConfidence;
}

export interface SuggestInput {
  categories: SuggestCategory[];
  /** Texto del comercio segun el registro de la DGII (nombre + actividad). Cuenta como pista, no como nota de la persona. */
  merchantText?: string;
  /** Categoria del ultimo gasto del mismo comercio (RNC), si existe. */
  merchantCategoryId?: string | null;
  note?: string;
  /** Ids de categoria de los gastos recientes, del mas nuevo al mas viejo. */
  recentCategoryIds?: string[];
  max?: number;
}

/** Minusculas, sin acentos ni signos. */
export function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9ñ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface Concept {
  /** Palabras que dice la persona o trae el comercio. */
  words: string[];
  /** Raices de nombres de categoria a las que apunta. */
  categories: string[];
}

const CONCEPTS: Concept[] = [
  {
    words: ['super', 'supermercado', 'colmado', 'jumbo', 'sirena', 'bravo', 'pola', 'hipermer', 'supermerc', 'minimarket', 'panaderia', 'carniceria', 'frutas', 'verduras', 'bebidas', 'carrefour', 'mercado', 'compras', 'comida', 'almuerzo', 'cena', 'desayuno', 'restaur', 'pizza', 'pollo', 'cafeteria', 'delivery', 'comida rapida', 'heladeria', 'reposteria'],
    categories: ['aliment', 'comida', 'super', 'mercad', 'colmado', 'merienda', 'restaurante'],
  },
  {
    words: ['gasolina', 'combustible', 'bomba', 'peaje', 'uber', 'taxi', 'guagua', 'metro', 'parqueo', 'estacionamiento', 'motoconcho', 'carro', 'aceite', 'gasoil', 'combusti', 'estacion de servicio', 'lubricante', 'taller mecanico', 'repuestos'],
    categories: ['transport', 'gasolina', 'combustible', 'vehic', 'carro', 'movilidad'],
  },
  {
    words: ['farmacia', 'medicina', 'medico', 'doctor', 'clinica', 'hospital', 'laboratorio', 'dentista', 'consulta', 'seguro medico', 'senasa', 'farmac', 'odontolog', 'laborator', 'optica', 'ars', 'salud', 'diagnostico', 'psicolog'],
    categories: ['salud', 'farmacia', 'medic'],
  },
  { words: ['edesur', 'edeeste', 'edenorte', 'luz', 'electricidad', 'energia electr', 'distribucion de energia'], categories: ['luz', 'electric', 'energia'] },
  { words: ['caasd', 'coraasan', 'agua', 'inapa', 'acueducto'], categories: ['agua'] },
  {
    words: ['claro', 'altice', 'viva', 'wind', 'internet', 'cable', 'telefono', 'celular', 'recarga', 'plan movil', 'comunicacion', 'telecomunic', 'codetel', 'tricom'],
    categories: ['internet', 'telefon', 'celular', 'cable', 'comunicac'],
  },
  {
    words: ['colegio', 'escuela', 'universidad', 'matricula', 'libros', 'utiles', 'curso', 'mensualidad escolar', 'ensenanza', 'educacion', 'academia', 'instituto', 'libreria'],
    categories: ['educ', 'colegio', 'escuela', 'estudio'],
  },
  {
    words: ['panales', 'leche', 'juguete', 'pediatra', 'guarderia', 'biberon', 'ropa de nino'],
    categories: ['hij', 'bebe', 'nino', 'nina', 'infantil'],
  },
  {
    words: ['alquiler', 'renta', 'apartamento', 'condominio', 'hipoteca'],
    categories: ['apartamento', 'alquiler', 'renta', 'vivienda', 'hogar', 'casa', 'hipoteca'],
  },
  {
    words: ['cine', 'netflix', 'spotify', 'salida', 'bar', 'concierto', 'diversion', 'fiesta', 'viaje', 'cinema', 'teatro', 'gimnasio', 'entretenimiento'],
    categories: ['ocio', 'entreten', 'diversion', 'salida', 'viaje', 'recreac'],
  },
];

function hasWord(normalizedNote: string, tokens: Set<string>, word: string): boolean {
  const w = normalizeText(word);
  if (w.includes(' ')) return normalizedNote.includes(w);
  // Palabras cortas (luz, bar): token exacto, para no casar "bar" con "barato". Largas: por prefijo ("super" en "supermercado").
  return w.length <= 4 ? tokens.has(w) : [...tokens].some((t) => t === w || t.startsWith(w));
}

export function suggestCategories({
  categories,
  merchantCategoryId,
  merchantText = '',
  note = '',
  recentCategoryIds = [],
  max = 3,
}: SuggestInput): Suggestion[] {
  const valid = new Set(categories.map((c) => c.id));
  const out: Suggestion[] = [];
  const add = (categoryId: string, reason: SuggestReason, confidence: SuggestConfidence) => {
    if (out.length >= max || !valid.has(categoryId) || out.some((s) => s.categoryId === categoryId)) return;
    out.push({ categoryId, reason, confidence });
  };

  // 1. Memoria por comercio.
  if (merchantCategoryId) add(merchantCategoryId, 'merchant', 'high');

  // 2. Palabras de la nota.
  const normalizedNote = normalizeText(`${note} ${merchantText}`);
  if (normalizedNote) {
    const tokens = new Set(normalizedNote.split(' '));
    const normalizedNames = categories.map((c) => ({ id: c.id, name: normalizeText(c.name) }));
    const scores = new Map<string, number>();
    const bump = (id: string, by: number) => scores.set(id, (scores.get(id) ?? 0) + by);

    for (const concept of CONCEPTS) {
      const hits = concept.words.filter((w) => hasWord(normalizedNote, tokens, w)).length;
      if (hits === 0) continue;
      for (const c of normalizedNames) if (concept.categories.some((stem) => c.name.includes(stem))) bump(c.id, hits);
    }
    // La persona escribio (parte de) el nombre de una categoria suya.
    for (const c of normalizedNames) {
      if ([...tokens].some((t) => t.length >= 4 && (c.name.includes(t) || t.includes(c.name)) && c.name.length >= 4)) bump(c.id, 2);
    }
    [...scores.entries()]
      .sort((a, b) => b[1] - a[1])
      .forEach(([id]) => add(id, 'keyword', 'medium'));
  }

  // 3. Habito: las mas usadas recientemente.
  const freq = new Map<string, number>();
  recentCategoryIds.forEach((id) => freq.set(id, (freq.get(id) ?? 0) + 1));
  [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .forEach(([id]) => add(id, 'habit', 'low'));

  return out;
}

/** La sugerencia que se preselecciona sola: solo alta o media confianza (la de habito nunca decide por la persona). */
export function preselectedSuggestion(suggestions: Suggestion[]): Suggestion | null {
  const first = suggestions[0];
  return first && first.confidence !== 'low' ? first : null;
}

/** true si el texto (nombre/actividad de un comercio) menciona algun tipo de gasto conocido. Lo usa el preparador del registro. */
export function matchesAnyConcept(text: string): boolean {
  const normalized = normalizeText(text);
  if (!normalized) return false;
  const tokens = new Set(normalized.split(' '));
  return CONCEPTS.some((c) => c.words.some((w) => hasWord(normalized, tokens, w)));
}
