// The battlefield canvas and its 2D context.
import { $ } from './state.mjs';

export const canvas = $('world');
export const ctx = canvas.getContext('2d');
