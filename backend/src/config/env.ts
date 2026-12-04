import dotenv from 'dotenv';

dotenv.config({ quiet: true });

const parsedPort = Number(process.env.PORT ?? 5000);

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

export const env = {
  port: Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 5000,
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
  googleGenerativeAiApiKey:
    process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ?? '',
  geminiModel: process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL,
} as const;
