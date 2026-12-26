import type { Embedder } from '@careerpilot/services';
import { env, pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';

const MODEL = 'Xenova/multilingual-e5-small';

/** Runs the model on this machine: texts of vacancies are not sent anywhere. */
export function createEmbedder(cacheDir: string | undefined): Embedder {
  if (cacheDir) env.cacheDir = cacheDir;
  let loading: Promise<FeatureExtractionPipeline> | null = null;
  return {
    async embed(texts) {
      loading ??= pipeline('feature-extraction', MODEL, { dtype: 'q8' });
      try {
        const extract = await loading;
        return (await extract(texts, { pooling: 'mean', normalize: true })).tolist() as number[][];
      } catch (error) {
        /* The first start may have no network; the next task tries the download again. */
        loading = null;
        throw error;
      }
    },
  };
}
