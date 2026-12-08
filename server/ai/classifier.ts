import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import { GoogleGenAI, Type } from '@google/genai';
import { THUMB_CACHE_DIR } from '../db';
import { getDriveFileThumbnailLink, driveToken } from '../drive/client';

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
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY não configurada no servidor.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function getModelName(): string {
  return process.env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen';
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
        await new Promise((r) => setTimeout(r, attempt * 1200));
      }
    }
  }
  throw lastErr;
}

export async function classifyExercise(
  fileName: string,
  folderPath: string,
  thumb?: { mime: string; b64: string }
) {
  const ai = getAiClient();
  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
    {
      text:
        `Identifique o exercício físico demonstrado. ` +
        `Nome do arquivo: "${fileName}". Pasta: "${folderPath || 'Raiz'}". ` +
        `Escolha a categoria exatamente dentre: ${CATEGORIES_LIST.join(', ')}. ` +
        `Diferencie músculo principal (agonista) de secundários. ` +
        `Responda em português do Brasil. Se não houver evidência suficiente para identificar com segurança, retorne confidence abaixo de 0.6 e não invente dados biomecânicos.`,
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

async function loadThumbForAi(driveFileId: string, driveMd5: string | null): Promise<{ mime: string; b64: string } | undefined> {
  const cacheKey = (driveMd5 || driveFileId).replace(/[^a-zA-Z0-9_-]/g, '_');
  const cachedPath = path.join(THUMB_CACHE_DIR, `${cacheKey}.jpg`);
  if (fs.existsSync(cachedPath)) {
    const buf = fs.readFileSync(cachedPath);
    if (buf.length > 0 && buf.length < 4 * 1024 * 1024) {
      return { mime: 'image/jpeg', b64: buf.toString('base64') };
    }
  }

  try {
    const link = await getDriveFileThumbnailLink(driveFileId);
    if (link) {
      const token = await driveToken().catch(() => null);
      const res = await fetch(link, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined);
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        const mime = res.headers.get('content-type') || 'image/jpeg';
        if (mime.startsWith('image/') && buf.length > 0 && buf.length < 4 * 1024 * 1024) {
          return { mime, b64: buf.toString('base64') };
        }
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
    SELECT id, name, drive_file_id, drive_md5, drive_path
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
    drive_file_id: string;
    drive_md5: string | null;
    drive_path: string | null;
  }>;

  if (items.length === 0) {
    return { processed: 0, identified: 0, lowConfidence: 0, errors: 0 };
  }

  let identified = 0;
  let lowConfidence = 0;
  let errors = 0;

  // Max 3 concurrent Gemini requests per batch
  const concurrency = 3;
  let idx = 0;

  const worker = async () => {
    while (idx < items.length) {
      const current = items[idx++];
      try {
        const thumb = await loadThumbForAi(current.drive_file_id, current.drive_md5);
        const result = await classifyExercise(current.name, current.drive_path || '', thumb);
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
          result.category || 'Não classificado',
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
      } catch {
        errors++;
        db.prepare(`UPDATE exercises SET identification_status = 'Erro de processamento' WHERE id = ?`).run(
          current.id
        );
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));

  return { processed: items.length, identified, lowConfidence, errors };
}

export async function smartSearchExercises(db: Database.Database, query: string) {
  const allExercises = db
    .prepare(
      `SELECT id, name, category, primary_muscle, secondary_muscles, equipment, movement_pattern, description
       FROM exercises
       WHERE availability != 'removido'
       LIMIT 300`
    )
    .all();

  if (allExercises.length === 0) {
    return {
      matchingIds: [] as string[],
      explanation: 'Nenhum exercício catalogado no momento.',
    };
  }

  const ai = getAiClient();
  const response = await withRetry(() =>
    ai.models.generateContent({
      model: getModelName(),
      contents: `Com base na consulta: "${query}", selecione dentre a lista de exercícios os IDs que correspondem à intenção de treino (músculo, equipamento, movimento ou padrão). Retorne JSON com matchingIds e explanation em português do Brasil. Lista: ${JSON.stringify(allExercises)}`,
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

  return JSON.parse(response.text ?? '{"matchingIds":[],"explanation":""}') as {
    matchingIds: string[];
    explanation: string;
  };
}
