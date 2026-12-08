import { config } from '../config';

const GENERIC_NAME_RE = /^(treinos?|videos?|vid|img|imagem|anim\w*)\s*[-_]?\s*\(?\d+\)?$/i;

export const baseName = (fileName: string): string => fileName.replace(/\.[^/.]+$/, '').trim();

export const isGenericName = (fileName: string): boolean => {
  const base = baseName(fileName);
  return GENERIC_NAME_RE.test(base) || /^\d+$/.test(base);
};

// "cross-body-hammer-curl (1).gif" -> "cross body hammer curl"
export const cleanName = (fileName: string): string =>
  baseName(fileName)
    .replace(/\s*\(\d+\)\s*$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function capitalizeFirst(text: string): string {
  if (!text) return '';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function displayExerciseName(fileName: string): string {
  if (isGenericName(fileName)) {
    return capitalizeFirst(baseName(fileName).replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim());
  }
  return capitalizeFirst(cleanName(fileName) || baseName(fileName));
}

export function needsImage(fileName: string, mode: string = config.classifyWithImage): boolean {
  if (mode === 'true') return true;
  if (mode === 'false') return false;
  return isGenericName(fileName);
}

const FOLDER_CATEGORY_RULES: Array<{ pattern: RegExp; category: string }> = [
  { pattern: /\b(peito|peitoral|chest|supino)\b/, category: 'Peitoral' },
  { pattern: /\b(costas|dorsal|dorsais|back|remada|puxada)\b/, category: 'Costas' },
  { pattern: /\b(ombro|ombros|deltoide|deltoides|shoulder|shoulders)\b/, category: 'Ombros' },
  { pattern: /\b(biceps|rosca)\b/, category: 'Bíceps' },
  { pattern: /\b(triceps)\b/, category: 'Tríceps' },
  { pattern: /\b(antebraco|antebracos|forearm)\b/, category: 'Antebraços' },
  { pattern: /\b(posterior|posteriores|isquiotibiais|hamstring|stiff|flexora)\b/, category: 'Posteriores de coxa' },
  { pattern: /\b(gluteo|gluteos|glute|glutes|hip thrust)\b/, category: 'Glúteos' },
  { pattern: /\b(adutor|adutores|adductor)\b/, category: 'Adutores' },
  { pattern: /\b(abdutor|abdutores|abductor)\b/, category: 'Abdutores' },
  { pattern: /\b(panturrilha|panturrilhas|gemeos|calf|calves)\b/, category: 'Panturrilhas' },
  { pattern: /\b(quadriceps|perna|pernas|coxa|coxas|legs|leg|agachamento)\b/, category: 'Quadríceps' },
  { pattern: /\b(abdomen|abdominais|abdominal|abs)\b/, category: 'Abdômen' },
  { pattern: /\b(core|lombar|prancha)\b/, category: 'Core' },
  { pattern: /\b(cardio|aerobico|aerobicos|corpo inteiro|full body|hiit)\b/, category: 'Corpo inteiro / Cardio' },
];

export function suggestCategoryFromPath(drivePath?: string | null): string | null {
  if (!drivePath) return null;
  const normalized = drivePath
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[_/-]+/g, ' ');

  for (const rule of FOLDER_CATEGORY_RULES) {
    if (rule.pattern.test(normalized)) {
      return rule.category;
    }
  }
  return null;
}
