import checkers from './checkers.js';
import chess from './chess.js';
import snakes from './snakes.js';
import battleship from './battleship.js';
import hangman from './hangman.js';
import iceflow from './iceflow.js';
import pigbattle from './pigbattle.js';

export const GAMES = [checkers, chess, snakes, battleship, hangman, iceflow, pigbattle];

export function getGame(id) {
  return GAMES.find((g) => g.id === id) || null;
}
