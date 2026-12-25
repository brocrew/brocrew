/**
 * How many rows past a refused turn's words are read to decide how it is carried on: of a longer
 * turn its last ones, for it did something; a give refused after more is not carried on. History
 * trimming leaves that stretch whole, so a sweep never changes the answer.
 */
export const THE_ROWS_A_REFUSED_TURN_IS_READ_IN = 400
