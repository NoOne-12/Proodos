import { AIRoadmapDraft, AIRoadmapGenerationInput, AIRoadmapImproveInput } from './ai.types';
import { createAIProvider } from './providers/provider.factory';
import { RoadmapGeneratorService } from './services/roadmap-generator';

export async function generateRoadmapDraft(
  input: AIRoadmapGenerationInput
): Promise<AIRoadmapDraft> {
  const provider = createAIProvider();
  const generator = new RoadmapGeneratorService(provider);
  return generator.generate(input);
}

export async function improveRoadmapDraft(
  input: AIRoadmapImproveInput
): Promise<AIRoadmapDraft> {
  const provider = createAIProvider();
  const generator = new RoadmapGeneratorService(provider);
  return generator.improve(input);
}
