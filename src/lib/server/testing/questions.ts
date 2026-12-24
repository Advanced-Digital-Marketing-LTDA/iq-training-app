import * as questions from '../questions/index.js';
import { captureLogs } from './log-capture.js';

/** Leaves out the debug line for each question, since these tests draw thousands. */
const { logger } = captureLogs('web', { LOG_LEVEL: 'warn' });

export const practiceQuestion = (type: string, level: number, seed: number) => questions.practiceQuestion(logger, type, level, seed);
export const checkQuestion = (type: string, level: number, seed: number) => questions.checkQuestion(logger, type, level, seed);
