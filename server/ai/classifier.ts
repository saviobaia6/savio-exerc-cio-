import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import { GoogleGenAI, Type } from '@google/genai';
import { config, getDriveAuthMode, getGeminiApiKey } from '../config.ts';
import { THUMB_CACHE_DIR } from '../db/index.ts';
import { setAppMeta } from '../db/backup.ts';
import { getDriveFileThumbnailLink, fetchDriveThumbnail } from '../drive/client.ts';
import { cleanName, isGenericName, needsImage, suggestCategoryFromPath } from '../drive/naming.ts';

const EXERCISE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    name: { type: Type.STRING },
    category: { type: Type.STRING },
    primary_muscle: { type: Type.STRING },
    secondary_muscles: { type: Type.STRING },
    equipment: { type: Type.STRING },
    movement_pattern: { type: Type.STRING },
    description: { type: Type.STRING },
    confidence: { type: Type.NUMBER },
  },
  required: ['name', 'category', 'primary_muscle', 'equipment', 'confidence'],
};

const CATEGORIES_LIST = [
  'Peitoral',
  'Costas',
  'Ombros',
  'Bíceps',
  'Tríceps',
  'Antebraços',
  'Quadríceps',
  'Posteriores de coxa',
  'Glúteos',
  'Adutores',
  'Abdutores',
  'Panturrilhas',
  'Abdômen',
  'Core',
  'Corpo inteiro / Cardio',
];

function getAiClient(): GoogleGenAI {
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY não configurada no servidor.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function getModelName(): string {
  return config.geminiModel;
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /429|RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(msg);
}

function makeSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'exercicio'
  );
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        const delayMs = 1000 * Math.pow(2, attempt - 1);
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
  }
  throw lastErr;
}

export async function classifyExercise(
  fileName: string,
  folderPath: string,
  thumb?: { mime: string; b64: string },
  suggestedCategory?: string | null
) {
  const ai = getAiClient();
  const displayHint = isGenericName(fileName) ? fileName : cleanName(fileName) || fileName;
  const folderHint = suggestedCategory
    ? `Pasta: "${folderPath || 'Raiz'}" (categoria sugerida pela pasta: "${suggestedCategory}", mas corrija se a imagem demonstrar outro músculo).`
    : `Pasta: "${folderPath || 'Raiz'}".`;

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
    {
      text:
        `Identifique o exercício físico demonstrado. ` +
        `Referência do arquivo: "${displayHint}". ${folderHint} ` +
        `Escolha a categoria exatamente dentre: ${CATEGORIES_LIST.join(', ')}. ` +
        `Diferencie músculo principal (agonista) de secundários. ` +
        `Responda em português do Brasil e traduza termos em inglês (ex.: hammer curl -> Rosca martelo, dumbbell -> halteres) para o português do Brasil no campo name. ` +
        `Se não houver evidência suficiente para identificar com segurança, retorne confidence abaixo de 0.6 e não invente dados biomecânicos.`,
    },
  ];
  if (thumb) {
    parts.push({ inlineData: { mimeType: thumb.mime, data: thumb.b64 } });
  }

  const r = await withRetry(() =>
    ai.models.generateContent({
      model: getModelName(),
      contents: [{ role: 'user', parts }],
      config: {
        responseMimeType: 'application/json',
        responseSchema: EXERCISE_SCHEMA,
      },
    })
  );

  return JSON.parse(r.text ?? '{}') as {
    name?: string;
    category?: string;
    primary_muscle?: string;
    secondary_muscles?: string;
    equipment?: string;
    movement_pattern?: string;
    description?: string;
    confidence?: number;
  };
}

async function loadThumbForAi(
  driveFileId: string,
  driveMd5: string | null
): Promise<{ mime: string; b64: string } | undefined> {
  const cacheKey = (driveMd5 || driveFileId).replace(/[^a-zA-Z0-9_-]/g, '_');
  const cachedPath = path.join(THUMB_CACHE_DIR, `${cacheKey}.jpg`);
  if (fs.existsSync(cachedPath)) {
    const buf = fs.readFileSync(cachedPath);
    if (buf.length > 0 && buf.length < 4 * 1024 * 1024) {
      return { mime: 'image/jpeg', b64: buf.toString('base64') };
    }
  }

  try {
    if (getDriveAuthMode() === 'service_account') {
      const link = await getDriveFileThumbnailLink(driveFileId);
      if (link) {
        const hiResLink = link.replace(/=s\d+$/, '=s480');
        const res = await fetchDriveThumbnail(hiResLink);
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          const mime = res.headers.get('content-type') || 'image/jpeg';
          if (mime.startsWith('image/') && buf.length > 0 && buf.length < 4 * 1024 * 1024) {
            return { mime, b64: buf.toString('base64') };
          }
        }
      }
    }

    const publicThumbRes = await fetch(
      `https://drive.google.com/thumbnail?id=${encodeURIComponent(driveFileId)}&sz=w480`
    );
    if (publicThumbRes.ok) {
      const buf = Buffer.from(await publicThumbRes.arrayBuffer());
      const mime = publicThumbRes.headers.get('content-type') || 'image/jpeg';
      if (mime.startsWith('image/') && buf.length > 0 && buf.length < 4 * 1024 * 1024) {
        return { mime, b64: buf.toString('base64') };
      }
    }
  } catch {
    // Proceed without thumbnail
  }
  return undefined;
}

export async function processIdentificationBatch(
  db: Database.Database,
  options: { sourceId?: string; batchSize?: number } = {}
) {
  const limit = Math.min(Math.max(Number(options.batchSize) || 10, 1), 10);
  let query = `
    SELECT id, name, original_filename, media_type, drive_file_id, drive_md5, drive_path, category
    FROM exercises
    WHERE availability != 'removido'
      AND validation_status != 'Validado'
      AND identification_status IN ('Aguardando identificação', 'Erro de processamento')
  `;
  const params: unknown[] = [];
  if (options.sourceId && options.sourceId !== 'all') {
    query += ' AND source_id = ?';
    params.push(options.sourceId);
  }
  query += ' LIMIT ?';
  params.push(limit);

  const items = db.prepare(query).all(...params) as Array<{
    id: string;
    name: string;
    original_filename: string | null;
    media_type: string | null;
    drive_file_id: string;
    drive_md5: string | null;
    drive_path: string | null;
    category: string;
  }>;

  if (items.length === 0) {
    return { processed: 0, identified: 0, lowConfidence: 0, errors: 0, quotaExceeded: false };
  }

  let identified = 0;
  let lowConfidence = 0;
  let errors = 0;
  let quotaExceeded = false;

  // Max 2 concurrent Gemini requests per batch to respect free-tier limits
  const concurrency = 2;
  let idx = 0;

  const worker = async () => {
    while (idx < items.length && !quotaExceeded) {
      const current = items[idx++];
      try {
        const sourceFileName = current.original_filename || current.name;
        const useImage =
          current.media_type !== 'pdf' && needsImage(sourceFileName, config.classifyWithImage);
        const thumb = useImage ? await loadThumbForAi(current.drive_file_id, current.drive_md5) : undefined;
        const suggestedCategory = suggestCategoryFromPath(current.drive_path);
        const result = await classifyExercise(sourceFileName, current.drive_path || '', thumb, suggestedCategory);
        const confidence = Math.min(Math.max(Number(result.confidence ?? 0), 0), 1);
        const status =
          confidence < 0.6 ? 'Identificado pela IA (baixa confiança)' : 'Identificado pela IA';

        db.prepare(
          `INSERT INTO exercise_analysis (id, exercise_id, model, identified_name, confidence, analysis_result)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          current.id,
          getModelName(),
          result.name || current.name,
          confidence,
          JSON.stringify(result)
        );

        db.prepare(
          `UPDATE exercises SET
             name = COALESCE(?, name),
             slug = ?,
             category = COALESCE(?, category),
             primary_muscle = COALESCE(?, primary_muscle),
             secondary_muscles = COALESCE(?, secondary_muscles),
             equipment = COALESCE(?, equipment),
             movement_pattern = COALESCE(?, movement_pattern),
             description = COALESCE(?, description),
             ai_confidence = ?,
             identification_status = ?,
             updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND validation_status != 'Validado'`
        ).run(
          result.name || current.name,
          makeSlug(result.name || current.name),
          result.category || suggestedCategory || 'Não classificado',
          result.primary_muscle || 'Não identificado',
          result.secondary_muscles || '',
          result.equipment || 'Não identificado',
          result.movement_pattern || '',
          result.description || '',
          confidence,
          status,
          current.id
        );

        if (confidence < 0.6) lowConfidence++;
        else identified++;
      } catch (err) {
        if (isQuotaError(err)) {
          quotaExceeded = true;
          // Keep item in 'Aguardando identificação' so it resumes cleanly later
          setAppMeta(
            db,
            'gemini_last_quota_error',
            'Cota do Gemini atingida. Os itens restantes permanecem em Aguardando identificação.'
          );
          break;
        }
        errors++;
        db.prepare(`UPDATE exercises SET identification_status = 'Erro de processamento' WHERE id = ?`).run(
          current.id
        );
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));

  if (!quotaExceeded && (identified > 0 || lowConfidence > 0)) {
    setAppMeta(db, 'gemini_last_quota_error', null);
  }

  return {
    processed: identified + lowConfidence + errors,
    identified,
    lowConfidence,
    errors,
    quotaExceeded,
    message: quotaExceeded
      ? 'Cota do Gemini atingida. Os itens restantes permanecem em Aguardando identificação para retomar depois.'
      : undefined,
  };
}

export function selectSmartSearchCandidates(db: Database.Database, query: string): Array<Record<string, unknown>> {
  const keywords = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[%_]/g, ''))
    .filter((w) => w.length >= 2)
    .slice(0, 8);

  const selectCols =
    'id, name, category, primary_muscle, secondary_muscles, equipment, movement_pattern, description';

  if (keywords.length > 0) {
    const clauses: string[] = [];
    const params: string[] = [];
    for (const kw of keywords) {
      const term = `%${kw}%`;
      clauses.push(
        '(LOWER(name) LIKE ? OR LOWER(category) LIKE ? OR LOWER(primary_muscle) LIKE ? OR LOWER(COALESCE(secondary_muscles, \'\')) LIKE ? OR LOWER(equipment) LIKE ? OR LOWER(COALESCE(movement_pattern, \'\')) LIKE ? OR LOWER(COALESCE(description, \'\')) LIKE ? OR LOWER(COALESCE(drive_path, \'\')) LIKE ?)'
      );
      params.push(term, term, term, term, term, term, term, term);
    }

    const filtered = db
      .prepare(
        `SELECT ${selectCols}
         FROM exercises
         WHERE availability != 'removido' AND (${clauses.join(' OR ')})
         ORDER BY updated_at DESC
         LIMIT 100`
      )
      .all(...params) as Array<Record<string, unknown>>;

    if (filtered.length > 0) {
      return filtered;
    }
  }

  return db
    .prepare(
      `SELECT ${selectCols}
       FROM exercises
       WHERE availability != 'removido'
       ORDER BY updated_at DESC
       LIMIT 100`
    )
    .all() as Array<Record<string, unknown>>;
}

export async function smartSearchExercises(
  db: Database.Database,
  query: string,
  aiOverride?: { models: { generateContent: (args: unknown) => Promise<{ text?: string }> } }
) {
  const trimmedQuery = query.trim().slice(0, 300);
  if (!trimmedQuery) {
    return {
      matchingIds: [] as string[],
      explanation: 'Informe um termo para busca inteligente.',
      quotaExceeded: false,
    };
  }

  const candidates = selectSmartSearchCandidates(db, trimmedQuery);

  if (candidates.length === 0) {
    return {
      matchingIds: [] as string[],
      explanation: 'Nenhum exercício catalogado no momento.',
      quotaExceeded: false,
    };
  }

  try {
    const ai = aiOverride ?? getAiClient();
    const response = await withRetry(() =>
      ai.models.generateContent({
        model: getModelName(),
        contents: `Com base na consulta: "${trimmedQuery}", selecione dentre a lista de exercícios os IDs que correspondem à intenção de treino (músculo, equipamento, movimento ou padrão). Retorne JSON com matchingIds e explanation em português do Brasil. Lista: ${JSON.stringify(candidates)}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              matchingIds: { type: Type.ARRAY, items: { type: Type.STRING } },
              explanation: { type: Type.STRING },
            },
            required: ['matchingIds', 'explanation'],
          },
        },
      })
    );

    setAppMeta(db, 'gemini_last_quota_error', null);
    const parsed = JSON.parse(response.text ?? '{"matchingIds":[],"explanation":""}') as {
      matchingIds: string[];
      explanation: string;
    };
    return { ...parsed, quotaExceeded: false };
  } catch (err) {
    if (isQuotaError(err)) {
      const msg = 'Cota do Gemini atingida. Use a busca normal enquanto a cota é restabelecida.';
      setAppMeta(db, 'gemini_last_quota_error', msg);
      return {
        matchingIds: [] as string[],
        explanation: msg,
        quotaExceeded: true,
      };
    }
    throw err;
  }
}
