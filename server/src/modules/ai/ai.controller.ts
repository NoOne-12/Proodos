import { NextFunction, Request, Response } from 'express';
import { generateRoadmapDraft, improveRoadmapDraft } from './ai.service';
import { generateRoadmapInputSchema, improveRoadmapInputSchema } from './ai.validator';

export const generateRoadmap = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const input = generateRoadmapInputSchema.parse(req.body);
    const draft = await generateRoadmapDraft(input);

    res.status(200).json({
      success: true,
      data: draft,
    });
  } catch (error) {
    next(error);
  }
};

export const improveRoadmap = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const input = improveRoadmapInputSchema.parse(req.body);
    const draft = await improveRoadmapDraft(input);

    res.status(200).json({
      success: true,
      data: draft,
    });
  } catch (error) {
    next(error);
  }
};
